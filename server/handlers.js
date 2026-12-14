import { GameError } from './rooms.js';
import { RATE } from './config.js';

/**
 * Контекст = сè што handlers-ите го делат.
 *  - manager: логиката за соби
 *  - io: нешто со io.to(код).emit(настан, податоци) (Socket.IO или лажен за тестови)
 *  - active: која врска (socket) моментално го претставува кој играч
 */
export function createContext({ manager, io, now = Date.now, timers = null }) {
  return { manager, io, now, timers, active: new Map() };
}

/** Ги праќа сите во собата новата состојба. */
export function broadcastRoom(ctx, code) {
  const room = ctx.manager.getRoom(code);
  if (room) ctx.io.to(code).emit('room:update', ctx.manager.publicView(room));
}

const keyOf = (code, playerId) => `${code}:${playerId}`;

function bind(ctx, socket, room, player) {
  const key = keyOf(room.code, player.id);
  const previous = ctx.active.get(key);
  if (previous && previous !== socket) {
    // Истиот играч се приклучил од нова врска: старата ја откачуваме, за да
    // нејзиното подоцнежно "disconnect" да не го означи играчот како исклучен.
    previous.data.session = null;
    previous.leave(room.code);
    previous.emit('session:replaced');
  }
  ctx.active.set(key, socket);
  socket.data.session = { code: room.code, playerId: player.id };
  socket.join(room.code);
}

function unbind(ctx, socket) {
  const s = socket.data.session;
  if (!s) return;
  const key = keyOf(s.code, s.playerId);
  if (ctx.active.get(key) === socket) ctx.active.delete(key);
  socket.leave(s.code);
  socket.data.session = null;
}

function requireSession(socket) {
  const s = socket.data.session;
  if (!s) throw new GameError('NOT_IN_ROOM');
  return s;
}

function requireNoSession(socket) {
  if (socket.data.session) throw new GameError('ALREADY_IN_ROOM');
}

/** Ги закачува сите настани на една врска (socket). */
export function attachSocket(socket, ctx) {
  const { manager } = ctx;
  socket.data.session = null;

  // Кофа со жетони: најмногу `capacity` настани наеднаш, па `refillPerSec` во секунда.
  const bucket = { tokens: RATE.capacity, last: ctx.now() };
  function allow() {
    const t = ctx.now();
    bucket.tokens = Math.min(
      RATE.capacity,
      bucket.tokens + ((t - bucket.last) / 1000) * RATE.refillPerSec,
    );
    bucket.last = t;
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  }

  // Заедничка обвивка: ограничување, проверка на влезот, грешки, одговор (ack).
  function on(event, fn) {
    socket.on(event, (payload, ack) => {
      if (typeof payload === 'function') {
        ack = payload;
        payload = undefined;
      }
      const reply = typeof ack === 'function' ? ack : () => {};
      if (!allow()) return reply({ ok: false, error: 'RATE_LIMITED' });
      try {
        // Настан без податоци доаѓа како undefined, а по мрежа (JSON) како null.
        // И двете значат „празен влез“. Сè друго што не е обичен објект се одбива.
        const input = payload === undefined || payload === null ? {} : payload;
        if (typeof input !== 'object' || Array.isArray(input)) {
          throw new GameError('BAD_INPUT');
        }
        reply({ ok: true, ...fn(input) });
      } catch (err) {
        if (err instanceof GameError) return reply({ ok: false, error: err.code });
        console.error('Неочекувана грешка во', event, err);
        reply({ ok: false, error: 'SERVER_ERROR' });
      }
    });
  }

  on('room:create', ({ name, avatar, isPublic }) => {
    requireNoSession(socket);
    const { room, player, token } = manager.createRoom({ name, avatar, isPublic });
    bind(ctx, socket, room, player);
    broadcastRoom(ctx, room.code);
    return { token, you: player.id, room: manager.publicView(room), chat: manager.chatFor(room) };
  });

  on('room:join', ({ code, name, avatar }) => {
    requireNoSession(socket);
    const { room, player, token } = manager.joinRoom({ code, name, avatar });
    bind(ctx, socket, room, player);
    broadcastRoom(ctx, room.code);
    return { token, you: player.id, room: manager.publicView(room), chat: manager.chatFor(room) };
  });

  on('room:rejoin', ({ code, token }) => {
    requireNoSession(socket);
    const { room, player } = manager.rejoin({ code, token });
    bind(ctx, socket, room, player);
    broadcastRoom(ctx, room.code);
    // `mine` = личните одговори во рундата што тече (само овој играч ги добива)
    return { you: player.id, room: manager.publicView(room), mine: manager.mineFor(room, player.id), chat: manager.chatFor(room) };
  });

  on('room:leave', () => {
    const { code, playerId } = requireSession(socket);
    unbind(ctx, socket);
    manager.leave(code, playerId);
    ctx.timers?.sync(code); // ако играта завршила или собата е избришана
    broadcastRoom(ctx, code); // ако собата е избришана, нема кого да известиме
    return {};
  });

  on('room:settings', (patch) => {
    const { code, playerId } = requireSession(socket);
    const room = manager.updateSettings(code, playerId, patch);
    broadcastRoom(ctx, code);
    return { room: manager.publicView(room) };
  });

  // ---------- Чет ----------
  // { text } → сите во собата добиваат `chat:message`
  on('chat:send', ({ text }) => {
    const { code, playerId } = requireSession(socket);
    const msg = manager.sendChat(code, playerId, text);
    ctx.io.to(code).emit('chat:message', msg);
    return {};
  });

  on('rooms:list', () => ({ rooms: manager.listPublic() }));

  // ---------- Игра (Фаза 2) ----------
  // После секое дејство: тајмерот се усогласува со новиот рок, а ако се
  // променила состојбата што ја гледаат сите, ја праќаме на сите во собата.

  function afterGame(code, changed) {
    ctx.timers?.sync(code);
    if (changed) broadcastRoom(ctx, code);
  }

  on('game:start', () => {
    const { code, playerId } = requireSession(socket);
    const { changed } = manager.startGame(code, playerId);
    afterGame(code, changed);
    return {};
  });

  // { answers: {categoryId: text}, final?: boolean }
  on('game:answers', ({ answers, final }) => {
    const { code, playerId } = requireSession(socket);
    const { changed } = manager.submitAnswers(code, playerId, { answers, final });
    afterGame(code, changed);
    return {};
  });

  // { answers?: {categoryId: text} } — последните одговори на тој што стиска STOP
  on('game:stop', ({ answers }) => {
    const { code, playerId } = requireSession(socket);
    const { changed } = manager.stopRound(code, playerId, { answers });
    afterGame(code, changed);
    return {};
  });

  on('game:next', () => {
    const { code, playerId } = requireSession(socket);
    const { changed } = manager.nextRound(code, playerId);
    afterGame(code, changed);
    return {};
  });

  on('game:lobby', () => {
    const { code, playerId } = requireSession(socket);
    const { changed } = manager.backToLobby(code, playerId);
    afterGame(code, changed);
    return {};
  });

  socket.on('disconnect', () => {
    const s = socket.data.session;
    if (!s) return;
    const key = keyOf(s.code, s.playerId);
    if (ctx.active.get(key) !== socket) return;
    ctx.active.delete(key);
    socket.data.session = null;
    manager.setConnected(s.code, s.playerId, false);
    broadcastRoom(ctx, s.code);
  });
}

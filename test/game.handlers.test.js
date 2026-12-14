import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager } from '../server/rooms.js';
import { stubValidate } from './helpers/stub-validator.js';
import { createContext, attachSocket, broadcastRoom } from '../server/handlers.js';
import { createTimers } from '../server/timers.js';
import { DEFAULT_TIMING } from '../server/config.js';
import { FakeIO, FakeSocket, fakeScheduler } from './helpers/fake-net.js';

const { countdownMs, graceMs, advanceMs } = DEFAULT_TIMING;

function setup() {
  let t = 5_000_000;
  const clock = () => t;
  clock.advance = (ms) => (t += ms);
  const io = new FakeIO();
  const manager = new RoomManager({ now: clock, validator: stubValidate });
  const sched = fakeScheduler();
  let ctx;
  const timers = createTimers({
    manager,
    onChange: (code) => broadcastRoom(ctx, code),
    setTimer: sched.setTimer,
    clearTimer: sched.clearTimer,
  });
  ctx = createContext({ manager, io, now: clock, timers });
  const connect = () => {
    const s = new FakeSocket(io);
    attachSocket(s, ctx);
    return s;
  };

  // Host + (n-1) гости, англиска азбука, 5 рунди
  const sockets = [connect(), connect(), connect()];
  const created = sockets[0].call('room:create', { name: 'Ана', isPublic: true });
  const code = created.room.code;
  const joined = [created, ...sockets.slice(1).map((s, i) => s.call('room:join', { code, name: `Г${i + 1}` }))];
  sockets[0].call('room:settings', { rounds: 5, roundSeconds: 40, letterSet: 'en' });
  return { clock, io, manager, sched, timers, sockets, joined, code, connect, ids: joined.map((j) => j.you) };
}

const view = (sock) => sock.lastUpdate().game;

test('game:start: само Host; сите ја добиваат истата буква и истите рокови', () => {
  const s = setup();
  const [host, g1, g2] = s.sockets;
  assert.equal(g1.call('game:start').error, 'NOT_HOST');
  assert.equal(host.call('game:start').ok, true);
  const letters = s.sockets.map((x) => view(x).letter);
  assert.equal(new Set(letters).size, 1);
  assert.equal(view(g2).phase, 'round');
  assert.equal(view(host).endsAt, view(g1).endsAt);
  assert.equal(host.call('game:start').error, 'GAME_STARTED');
});

test('game:start со еден играч е одбиен', () => {
  const io = new FakeIO();
  const ctx = createContext({ manager: new RoomManager({ validator: stubValidate }), io });
  const s = new FakeSocket(io);
  attachSocket(s, ctx);
  s.call('room:create', { name: 'Сам' });
  assert.equal(s.call('game:start').error, 'NOT_ENOUGH_PLAYERS');
});

test('грешки: надвор од соба и невалиден влез', () => {
  const s = setup();
  const [host] = s.sockets;
  const stranger = new FakeSocket(s.io);
  attachSocket(stranger, createContext({ manager: s.manager, io: s.io }));
  for (const ev of ['game:start', 'game:answers', 'game:stop', 'game:next', 'game:lobby']) {
    assert.equal(stranger.call(ev, { answers: {} }).error, 'NOT_IN_ROOM', ev);
  }
  host.call('game:start');
  s.clock.advance(countdownMs);
  assert.equal(host.call('game:answers', { answers: 'x' }).error, 'BAD_INPUT');
  assert.equal(host.call('game:answers', {}).error, 'BAD_INPUT'); // нема answers
  assert.equal(host.call('game:answers', { answers: { nema: 'x' } }).error, 'BAD_INPUT');
  assert.equal(host.call('game:answers', { answers: {}, final: 1 }).error, 'BAD_INPUT');
});

test('одбројување: одговор пред почеток враќа ROUND_NOT_STARTED', () => {
  const s = setup();
  s.sockets[0].call('game:start');
  assert.equal(s.sockets[0].call('game:answers', { answers: { country: 'x' } }).error, 'ROUND_NOT_STARTED');
  assert.equal(s.sockets[1].call('game:stop', {}).error, 'ROUND_NOT_STARTED');
});

test('приватност преку мрежа: туѓите одговори не стигнуваат пред крајот на рундата', () => {
  const s = setup();
  const [host, g1, g2] = s.sockets;
  host.call('game:start');
  s.clock.advance(countdownMs);
  const SECRET = 'TAJNAZEMJA123';
  assert.equal(g1.call('game:answers', { answers: { country: SECRET, city: SECRET + 'G' } }).ok, true);
  g1.call('game:stop', { answers: { river: SECRET + 'R' } }); // заклучено, сè уште не бодувано

  for (const sock of [host, g2]) {
    assert.ok(!JSON.stringify(sock.received).includes(SECRET), 'истекол туѓ одговор!');
  }
  // по бодување, сите ги гледаат
  host.call('game:answers', { answers: {}, final: true });
  assert.equal(view(host).phase, 'round'); // уште се чека g2
  g2.call('game:answers', { answers: {}, final: true });
  assert.equal(view(host).phase, 'results'); // g1 е веќе final (стисна STOP)
  assert.equal(g1.call('game:answers', { answers: {}, final: true }).error, 'NOT_PLAYING');
  assert.ok(JSON.stringify(host.lastUpdate()).includes(SECRET));
});

test('статус „завршил“ се пренесува до другите само кога се променува', () => {
  const s = setup();
  const [host, g1] = s.sockets;
  host.call('game:start');
  s.clock.advance(countdownMs);
  const before = host.updates().length;
  g1.call('game:answers', { answers: { country: 'a' } }); // уште „пишува“
  g1.call('game:answers', { answers: { city: 'b' } });
  assert.equal(host.updates().length, before); // нема спам од известувања

  const all = { name: 'a', country: 'a', city: 'a', river: 'a', mountain: 'a', animal: 'a', plant: 'a' };
  g1.call('game:answers', { answers: all });
  assert.equal(host.updates().length, before + 1);
  const st = view(host).players.find((p) => p.id === s.ids[1]).status;
  assert.equal(st, 'done');
});

test('STOP → заклучено → финални снимки → резултати со бодови (целосен тек)', () => {
  const s = setup();
  const [host, g1, g2] = s.sockets;
  host.call('game:start');
  s.clock.advance(countdownMs);
  const L = view(host).letter;
  host.call('game:answers', { answers: { country: `${L}a` } });
  g1.call('game:answers', { answers: { country: `${L}b` } });

  assert.equal(g2.call('game:stop', {}).ok, true); // кој било може, без да пополни
  for (const sock of s.sockets) assert.equal(view(sock).locked, true);
  assert.equal(host.call('game:stop', {}).error, 'ROUND_LOCKED');
  assert.equal(host.call('game:answers', { answers: { country: 'x' } }).error, 'ROUND_LOCKED');

  assert.equal(host.call('game:answers', { answers: {}, final: true }).ok, true);
  assert.equal(view(host).phase, 'round'); // чека уште еден
  assert.equal(g1.call('game:answers', { answers: {}, final: true }).ok, true);
  assert.equal(view(host).phase, 'results');
  // country: A и B различни → 10 + 10
  assert.deepEqual(
    view(host).standings.map((x) => x.score).sort((a, b) => b - a),
    [10, 10, 0],
  );
});

test('крај на време преку тајмер, без STOP: заклучување, па резултати', () => {
  const s = setup();
  const [host] = s.sockets;
  host.call('game:start');
  assert.equal(s.sched.list().length, 1);
  s.clock.advance(countdownMs + 40_000);
  s.sched.fire();
  assert.equal(view(host).locked, true);
  assert.equal(view(host).endReason, 'time');
  s.clock.advance(graceMs);
  s.sched.fire();
  assert.equal(view(host).phase, 'results');
  assert.equal(view(host).nextAt, s.clock() + advanceMs);
});

test('„Следна буква“: Host; автоматски по 45 сек преку тајмер', () => {
  const s = setup();
  const [host, g1] = s.sockets;
  host.call('game:start');
  s.clock.advance(countdownMs);
  host.call('game:stop', {});
  s.clock.advance(graceMs);
  s.sched.fire();
  assert.equal(g1.call('game:next').error, 'NOT_HOST');
  assert.equal(host.call('game:next').ok, true);
  assert.equal(view(g1).index, 1);

  // втората рунда: никој не стиска; автоматски
  s.clock.advance(countdownMs);
  host.call('game:stop', {});
  s.clock.advance(graceMs);
  s.sched.fire();
  assert.equal(view(host).phase, 'results');
  s.clock.advance(advanceMs);
  s.sched.fire();
  assert.equal(view(host).index, 2);
});

test('reconnect во рунда: rejoin ги враќа личните одговори и истиот рок', () => {
  const s = setup();
  const [host, g1] = s.sockets;
  host.call('game:start');
  s.clock.advance(countdownMs);
  g1.call('game:answers', { answers: { country: 'Македонија', city: 'Скопје' } });
  const endsAt = view(g1).endsAt;

  g1.disconnect();
  assert.equal(view(host).players.find((p) => p.id === s.ids[1]).status, 'offline');

  // туѓ одговор, напишан додека g1 е исклучен
  host.call('game:answers', { answers: { country: 'HOSTTAJNA' } });

  const g1b = s.connect(); // нова врска од истиот играч
  const back = g1b.call('room:rejoin', { code: s.code, token: s.joined[1].token });
  assert.equal(back.ok, true);
  assert.deepEqual(back.mine.answers, { country: 'Македонија', city: 'Скопје' });
  assert.equal(back.room.game.endsAt, endsAt); // истиот рок
  assert.equal(back.room.game.phase, 'round');
  assert.ok(!JSON.stringify(back).includes('HOSTTAJNA'), 'при rejoin истекол туѓ одговор');
  assert.equal(view(host).players.find((p) => p.id === s.ids[1]).status, 'writing'); // повторно поврзан

  // и може да продолжи: STOP од вратениот играч работи
  assert.equal(g1b.call('game:stop', {}).ok, true);
  assert.equal(view(host).locked, true);
});

test('rejoin по резултати: бодовите не се менуваат, mine е null', () => {
  const s = setup();
  const [host, g1] = s.sockets;
  host.call('game:start');
  s.clock.advance(countdownMs);
  const L = view(host).letter;
  g1.call('game:answers', { answers: { country: `${L}z` } });
  host.call('game:stop', {});
  g1.call('game:answers', { answers: {}, final: true });
  s.sockets[2].call('game:answers', { answers: {}, final: true });
  assert.equal(view(host).phase, 'results');
  const scoresBefore = JSON.stringify(view(host).standings);

  for (let i = 0; i < 3; i++) {
    g1.disconnect();
    const again = s.connect();
    const back = again.call('room:rejoin', { code: s.code, token: s.joined[1].token });
    assert.equal(back.mine, null);
    assert.equal(JSON.stringify(back.room.game.standings), scoresBefore);
    s.sockets[1] = again;
    g1.call = again.call.bind(again);
  }
  assert.equal(JSON.stringify(view(host).standings), scoresBefore);
});

test('game:lobby: Host враќа во лоби; другите не можат', () => {
  const s = setup();
  const [host, g1] = s.sockets;
  host.call('game:start');
  assert.equal(g1.call('game:lobby').error, 'NOT_HOST');
  assert.equal(host.call('game:lobby').ok, true);
  assert.equal(view(host), null);
  assert.equal(s.manager.getRoom(s.code).status, 'lobby');
  assert.equal(s.sched.list().length, 0); // тајмерот е изгasen
});

test('излегување во игра: ако остане 1, играта завршува и тајмерот се гаси', () => {
  const s = setup();
  const [host, g1, g2] = s.sockets;
  host.call('game:start');
  g2.call('room:leave');
  assert.equal(view(host).phase, 'round');
  g1.call('room:leave');
  assert.equal(view(host).phase, 'finished');
  assert.equal(s.sched.list().length, 0);
});

test('брзо пишување (дебаунс 300ms ≈ 3/сек) не го активира ограничувањето на брзина', () => {
  const s = setup();
  const [host, g1] = s.sockets;
  host.call('game:start');
  s.clock.advance(countdownMs);
  for (let i = 0; i < 25; i++) {
    s.clock.advance(300);
    assert.equal(g1.call('game:answers', { answers: { country: 'a'.repeat(i + 1) } }).ok, true);
  }
});

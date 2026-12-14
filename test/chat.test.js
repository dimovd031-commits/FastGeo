import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager, GameError } from '../server/rooms.js';
import { createContext, attachSocket } from '../server/handlers.js';
import { openStore } from '../server/db.js';
import { CHAT, cleanChatText } from '../server/chat.js';
import { FakeIO, FakeSocket } from './helpers/fake-net.js';

function setup(opts = {}) {
  let t = 1_000_000;
  const clock = () => t;
  clock.advance = (ms) => (t += ms);
  const io = new FakeIO();
  const manager = new RoomManager({ now: clock, ...opts });
  const ctx = createContext({ manager, io, now: clock });
  const connect = () => {
    const s = new FakeSocket(io);
    attachSocket(s, ctx);
    return s;
  };
  return { io, manager, ctx, connect, clock };
}
const msgs = (s) => s.received.filter(([e]) => e === 'chat:message').map(([, m]) => m);
const err = (fn, code) => assert.throws(fn, (e) => e instanceof GameError && e.code === code);

test('чет: порака стигнува до сите во собата (и до испраќачот)', () => {
  const { connect } = setup();
  const a = connect();
  const b = connect();
  const created = a.call('room:create', { name: 'Ана' });
  b.call('room:join', { code: created.room.code, name: 'Борис' });
  assert.deepEqual(a.call('chat:send', { text: 'Здраво!' }), { ok: true });
  for (const s of [a, b]) {
    assert.equal(msgs(s).length, 1);
    assert.equal(msgs(s)[0].text, 'Здраво!');
    assert.equal(msgs(s)[0].name, 'Ана');
    assert.equal(msgs(s)[0].playerId, created.you);
  }
});

test('чет: мора да си во соба; празна, предолга и невалидна порака се одбиваат', () => {
  const { connect, clock } = setup();
  const out = connect();
  assert.equal(out.call('chat:send', { text: 'x' }).error, 'NOT_IN_ROOM');
  const a = connect();
  a.call('room:create', { name: 'Ана' });
  assert.equal(a.call('chat:send', { text: '   ' }).error, 'BAD_INPUT');
  clock.advance(1000);
  assert.equal(a.call('chat:send', { text: 'a'.repeat(CHAT.MAX_LEN + 1) }).error, 'CHAT_TOO_LONG');
  assert.equal(a.call('chat:send', { text: 123 }).error, 'BAD_INPUT');
  assert.equal(a.call('chat:send', {}).error, 'BAD_INPUT');
  assert.equal(a.call('chat:send', { text: 'a'.repeat(CHAT.MAX_LEN) }).ok, true);
});

test('чет: ограничување на брзина по играч', () => {
  const { connect, clock } = setup();
  const a = connect();
  a.call('room:create', { name: 'Ана' });
  assert.equal(a.call('chat:send', { text: 'едно' }).ok, true);
  assert.equal(a.call('chat:send', { text: 'две' }).error, 'CHAT_TOO_FAST');
  clock.advance(CHAT.MIN_GAP_MS + 1);
  assert.equal(a.call('chat:send', { text: 'две' }).ok, true);
});

test('чет: HTML/контролни знаци останува текст (клиентот користи textContent), невидливи знаци се чистат', () => {
  assert.equal(cleanChatText('<b>x</b>'), '<b>x</b>');
  assert.equal(cleanChatText('a\u0000b‮c  d'), 'abc d');
  assert.equal(cleanChatText('​​'), '');
  assert.equal(cleanChatText(null), null);
});

test('чет: пораки од друга соба не доаѓаат (одвоени соби)', () => {
  const { connect, clock } = setup();
  const a = connect();
  const b = connect();
  a.call('room:create', { name: 'Ана' });
  b.call('room:create', { name: 'Борис' });
  clock.advance(1000);
  a.call('chat:send', { text: 'само за нас' });
  assert.equal(msgs(a).length, 1);
  assert.equal(msgs(b).length, 0);
});

test('чет: историја при повторно приклучување и при влез; чува само последни KEEP', () => {
  const { connect, clock } = setup();
  const a = connect();
  const created = a.call('room:create', { name: 'Ана' });
  for (let i = 0; i < CHAT.KEEP + 5; i++) {
    clock.advance(CHAT.MIN_GAP_MS + 1);
    a.call('chat:send', { text: `порака ${i}` });
  }
  const a2 = connect();
  const back = a2.call('room:rejoin', { code: created.room.code, token: created.token });
  // првата врска сè уште е активна, па втората ја заменува (нормално)
  assert.equal(back.ok, true);
  assert.equal(back.chat.length, CHAT.KEEP);
  assert.equal(back.chat.at(-1).text, `порака ${CHAT.KEEP + 4}`);
  assert.equal(back.chat[0].text, 'порака 5');
  const b = connect();
  const joined = b.call('room:join', { code: created.room.code, name: 'Борис' });
  assert.equal(joined.chat.length, CHAT.KEEP);
});

test('чет: не се меша во room:update (туѓи одговори/состојба) и не пушта токени', () => {
  const { connect } = setup();
  const a = connect();
  a.call('room:create', { name: 'Ана' });
  a.call('chat:send', { text: 'тест' });
  const upd = a.lastUpdate();
  assert.ok(!('chat' in upd));
  assert.ok(!JSON.stringify(a.received).includes('tokenHash'));
});

test('чет: преживува рестарт на серверот (зачувано во базата)', () => {
  const store = openStore(':memory:');
  const t1 = setup({ store });
  const a = t1.connect();
  const created = a.call('room:create', { name: 'Ана' });
  a.call('chat:send', { text: 'ќе останам' });
  const m2 = new RoomManager({ store });
  m2.restore(store.loadAll());
  const room = m2.getRoom(created.room.code);
  assert.equal(m2.chatFor(room).at(-1).text, 'ќе останам');
  store.close();
});

test('чет: работи и за време на игра (не ја менува играта)', () => {
  const { connect, manager, clock } = setup();
  const a = connect();
  const b = connect();
  const created = a.call('room:create', { name: 'Ана' });
  b.call('room:join', { code: created.room.code, name: 'Борис' });
  a.call('game:start');
  clock.advance(5000);
  const before = JSON.stringify(manager.publicView(manager.getRoom(created.room.code)).game);
  assert.equal(b.call('chat:send', { text: 'среќно!' }).ok, true);
  assert.equal(JSON.stringify(manager.publicView(manager.getRoom(created.room.code)).game), before);
  assert.equal(msgs(a).at(-1).text, 'среќно!');
});

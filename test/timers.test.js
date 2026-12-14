import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager } from '../server/rooms.js';
import { createTimers } from '../server/timers.js';
import { DEFAULT_TIMING } from '../server/config.js';
import { fakeScheduler } from './helpers/fake-net.js';

const { countdownMs, graceMs, advanceMs } = DEFAULT_TIMING;

function setup() {
  let t = 1_000_000;
  const clock = () => t;
  clock.advance = (ms) => (t += ms);
  const m = new RoomManager({ now: clock });
  const a = m.createRoom({ name: 'A' });
  const b = m.joinRoom({ code: a.room.code, name: 'B' });
  m.updateSettings(a.room.code, a.player.id, { roundSeconds: 30, rounds: 5, letterSet: 'en' });
  const sched = fakeScheduler();
  const changes = [];
  const timers = createTimers({
    manager: m,
    onChange: (code) => changes.push(code),
    setTimer: sched.setTimer,
    clearTimer: sched.clearTimer,
  });
  return { m, clock, sched, timers, changes, code: a.room.code, host: a.player.id, guest: b.player.id, room: a.room };
}

test('нема игра = нема тајмер', () => {
  const s = setup();
  s.timers.sync(s.code);
  assert.equal(s.sched.list().length, 0);
  s.timers.syncAll();
  assert.equal(s.sched.list().length, 0);
});

test('sync: тајмер точно до следниот рок (крај на рундата)', () => {
  const s = setup();
  s.m.startGame(s.code, s.host);
  s.timers.sync(s.code);
  const [h] = s.sched.list();
  assert.equal(s.sched.list().length, 1);
  assert.equal(h.delay, countdownMs + 30_000);
});

test('повторен sync го заменува стариот тајмер (никогаш два за иста соба)', () => {
  const s = setup();
  s.m.startGame(s.code, s.host);
  s.timers.sync(s.code);
  s.timers.sync(s.code);
  s.timers.sync(s.code);
  assert.equal(s.sched.list().length, 1);
  assert.equal(s.timers.pending(), 1);
});

test('тајмерот заклучува рунда, известува, и го поставува следниот рок (бодување)', () => {
  const s = setup();
  s.m.startGame(s.code, s.host);
  s.timers.sync(s.code);

  s.clock.advance(countdownMs + 30_000);
  assert.equal(s.sched.fire(), 1);
  assert.deepEqual(s.changes, [s.code]);
  assert.equal(s.room.game.round.endReason, 'time');
  assert.equal(s.sched.list().length, 1);
  assert.equal(s.sched.list()[0].delay, graceMs);

  s.clock.advance(graceMs);
  s.sched.fire();
  assert.equal(s.room.game.phase, 'results');
  assert.equal(s.changes.length, 2);
  assert.equal(s.sched.list()[0].delay, advanceMs);

  s.clock.advance(advanceMs);
  s.sched.fire();
  assert.equal(s.room.game.index, 1);
  assert.equal(s.room.game.phase, 'round');
  assert.equal(s.changes.length, 3);
});

test('ако тајмерот се јави малку порано, не се менува ништо и пак се закажува', () => {
  const s = setup();
  s.m.startGame(s.code, s.host);
  s.timers.sync(s.code);
  s.clock.advance(countdownMs + 30_000 - 5); // 5ms рано
  s.sched.fire();
  assert.deepEqual(s.changes, []);
  assert.equal(s.room.game.round.lockedAt, null);
  assert.equal(s.sched.list().length, 1);
  assert.equal(s.sched.list()[0].delay, 5);
});

test('играта завршува = нема повеќе тајмери', () => {
  const s = setup();
  s.m.startGame(s.code, s.host);
  s.m.leave(s.code, s.guest); // остануваат 1 → крај
  s.timers.sync(s.code);
  assert.equal(s.sched.list().length, 0);
});

test('стоп на рундата (рачно) → sync поставува рок за бодување, не за крај на време', () => {
  const s = setup();
  s.m.startGame(s.code, s.host);
  s.clock.advance(countdownMs);
  s.m.stopRound(s.code, s.host, {});
  s.timers.sync(s.code);
  assert.equal(s.sched.list().length, 1);
  assert.equal(s.sched.list()[0].delay, graceMs);
});

test('syncAll: по рестарт ги закажува сите соби со игра', () => {
  const s = setup();
  const b = s.m.createRoom({ name: 'X' });
  const c = s.m.joinRoom({ code: b.room.code, name: 'Y' });
  void c;
  s.m.startGame(s.code, s.host);
  s.m.startGame(b.room.code, b.player.id);
  s.timers.syncAll();
  assert.equal(s.sched.list().length, 2);
});

test('stop() ги гаси сите тајмери', () => {
  const s = setup();
  s.m.startGame(s.code, s.host);
  s.timers.sync(s.code);
  s.timers.stop();
  assert.equal(s.sched.list().length, 0);
  assert.equal(s.timers.pending(), 0);
});

test('избришана соба: тајмерот не крши и не закажува повторно', () => {
  const s = setup();
  s.m.startGame(s.code, s.host);
  s.timers.sync(s.code);
  s.m.rooms.delete(s.code);
  s.clock.advance(countdownMs + 30_000);
  assert.doesNotThrow(() => s.sched.fire());
  assert.equal(s.sched.list().length, 0);
});

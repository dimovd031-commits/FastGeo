import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager, GameError } from '../server/rooms.js';
import { stubValidate } from './helpers/stub-validator.js';
import { openStore } from '../server/db.js';
import { DEFAULT_TIMING, GAME } from '../server/config.js';
import { lettersFor } from '../server/letters.js';

const { countdownMs, graceMs, advanceMs } = DEFAULT_TIMING;

function makeClock(start = 1_000_000) {
  let t = start;
  const clock = () => t;
  clock.advance = (ms) => (t += ms);
  clock.set = (v) => (t = v);
  return clock;
}

function expectError(fn, code) {
  assert.throws(fn, (e) => e instanceof GameError && e.code === code, `очекувана грешка ${code}`);
}

/** Соба со n играчи (првиот е Host), англиска азбука, 5 рунди. */
function setup(n = 3, { store = null, rounds = 5, roundSeconds = 60 } = {}) {
  const clock = makeClock();
  const m = new RoomManager({ now: clock, store, validator: stubValidate });
  const host = m.createRoom({ name: 'A' });
  const code = host.room.code;
  const players = [host];
  for (let i = 1; i < n; i++) players.push(m.joinRoom({ code, name: String.fromCharCode(65 + i) }));
  m.updateSettings(code, host.player.id, { rounds, roundSeconds, letterSet: 'en' });
  const ids = players.map((p) => p.player.id);
  return { m, clock, code, room: host.room, players, ids, hostId: ids[0] };
}

const letterOf = (room) => room.game.round.letter;
const round = (room) => room.game.round;
const scores = (room) => room.players.map((p) => p.score);

/** Почнува играта и ја чека да завршит одбројувањето. */
function startAndBegin(ctx) {
  ctx.m.startGame(ctx.code, ctx.hostId);
  ctx.clock.advance(countdownMs);
}

test('start: само Host, мора да има 2 поврзани, не двапати', () => {
  const s = setup(3);
  expectError(() => s.m.startGame(s.code, s.ids[1]), 'NOT_HOST');
  expectError(() => s.m.startGame(s.code, 'nepoznat'), 'NOT_IN_ROOM');

  // еден поврзан играч не е доволно
  s.m.setConnected(s.code, s.ids[1], false);
  s.m.setConnected(s.code, s.ids[2], false);
  expectError(() => s.m.startGame(s.code, s.hostId), 'NOT_ENOUGH_PLAYERS');
  s.m.setConnected(s.code, s.ids[1], true);

  const res = s.m.startGame(s.code, s.hostId);
  assert.equal(res.changed, true);
  assert.equal(s.room.status, 'playing');
  assert.equal(s.room.game.phase, 'round');
  expectError(() => s.m.startGame(s.code, s.hostId), 'GAME_STARTED');
});

test('start: сам играч (2 минимум) и бодовите почнуваат од 0', () => {
  const solo = new RoomManager({ validator: stubValidate });
  const a = solo.createRoom({ name: 'Solo' });
  expectError(() => solo.startGame(a.room.code, a.player.id), 'NOT_ENOUGH_PLAYERS');

  const s = setup(2);
  s.room.players[1].score = 99; // остаток од нешто
  s.m.startGame(s.code, s.hostId);
  assert.deepEqual(scores(s.room), [0, 0]);
});

test('букви: толку колку рунди, различни, од избраната азбука', () => {
  for (const level of ['easy', 'all']) {
    const s = setup(2, { rounds: 10 });
    s.m.updateSettings(s.code, s.hostId, { letterLevel: level });
    s.m.startGame(s.code, s.hostId);
    const letters = s.room.game.letters;
    assert.equal(letters.length, 10);
    assert.equal(new Set(letters).size, 10);
    for (const l of letters) assert.ok(lettersFor('en', level).includes(l));
  }
});

test('поставки за букви: валидирање и стандардни вредности', () => {
  const s = setup(2);
  const fresh = new RoomManager().createRoom({ name: 'X' }).room;
  assert.equal(fresh.settings.letterSet, 'mk');
  assert.equal(fresh.settings.letterLevel, 'easy');

  s.m.updateSettings(s.code, s.hostId, { letterSet: 'sr-latn', letterLevel: 'all' });
  assert.equal(s.room.settings.letterSet, 'sr-latn');
  assert.equal(s.room.settings.letterLevel, 'all');
  for (const bad of ['xx', '', null, 5, '__proto__', 'toString']) {
    expectError(() => s.m.updateSettings(s.code, s.hostId, { letterSet: bad }), 'BAD_INPUT');
  }
  for (const bad of ['hard', '', null, 1]) {
    expectError(() => s.m.updateSettings(s.code, s.hostId, { letterLevel: bad }), 'BAD_INPUT');
  }
  expectError(() => s.m.updateSettings(s.code, s.ids[1], { letterSet: 'mk' }), 'NOT_HOST');
  // сè или ништо
  expectError(() => s.m.updateSettings(s.code, s.hostId, { letterSet: 'mk', letterLevel: 'bad' }), 'BAD_INPUT');
  assert.equal(s.room.settings.letterSet, 'sr-latn');
});

test('соби зачувани пред Фаза 2 (без поставки за букви) се дополнуваат при restore', () => {
  const store = openStore(':memory:');
  const s = setup(2, { store });
  const raw = store.loadAll()[0];
  delete raw.settings.letterSet;
  delete raw.settings.letterLevel;
  const m2 = new RoomManager({ store, validator: stubValidate });
  m2.restore([raw]);
  const room = m2.getRoom(s.code);
  assert.equal(room.settings.letterSet, 'mk');
  assert.equal(room.settings.letterLevel, 'easy');
  store.close();
});

test('одбројување: одговор и STOP пред почеток се одбиваат; потоа се прима', () => {
  const s = setup(2);
  s.m.startGame(s.code, s.hostId);
  expectError(() => s.m.submitAnswers(s.code, s.hostId, { answers: { country: 'x' } }), 'ROUND_NOT_STARTED');
  expectError(() => s.m.stopRound(s.code, s.hostId, {}), 'ROUND_NOT_STARTED');
  s.clock.advance(countdownMs - 1);
  expectError(() => s.m.stopRound(s.code, s.hostId, {}), 'ROUND_NOT_STARTED');
  s.clock.advance(1);
  s.m.submitAnswers(s.code, s.hostId, { answers: { country: 'x' } });
  assert.equal(s.m.mineFor(s.room, s.hostId).answers.country, 'x');
});

test('не е во игра: одговор/STOP/next враќаат NOT_PLAYING / NOT_IN_RESULTS', () => {
  const s = setup(2);
  expectError(() => s.m.submitAnswers(s.code, s.hostId, { answers: {} }), 'NOT_PLAYING');
  expectError(() => s.m.stopRound(s.code, s.hostId, {}), 'NOT_PLAYING');
  expectError(() => s.m.nextRound(s.code, s.hostId), 'NOT_IN_RESULTS');
  expectError(() => s.m.backToLobby(s.code, s.hostId), 'NOT_PLAYING');
});

test('валидација на одговори: сè или ништо, непозната категорија, тип, должина, чистење', () => {
  const s = setup(2);
  startAndBegin(s);
  const submit = (answers, pid = s.hostId) => s.m.submitAnswers(s.code, pid, { answers });
  expectError(() => submit({ country: 'x', bogus: 'y' }), 'BAD_INPUT');
  assert.deepEqual(s.m.mineFor(s.room, s.hostId).answers, {}); // ништо не е зачувано
  expectError(() => submit({ country: 5 }), 'BAD_INPUT');
  expectError(() => submit({ country: null }), 'BAD_INPUT');
  expectError(() => submit('tekst'), 'BAD_INPUT');
  expectError(() => submit(null), 'BAD_INPUT');
  expectError(() => submit([1]), 'BAD_INPUT');
  expectError(() => submit({ __proto__x: 'a' }), 'BAD_INPUT');
  expectError(() => s.m.submitAnswers(s.code, s.hostId, { answers: {}, final: 'da' }), 'BAD_INPUT');

  submit({ country: 'x'.repeat(100), city: '  Нови ‮  Сад \n' });
  const mine = s.m.mineFor(s.room, s.hostId).answers;
  assert.equal(mine.country.length, GAME.ANSWER_MAX);
  assert.equal(mine.city, 'Нови Сад');
});

test('нацрти: се спојуваат, последното важи; празно го брише полето', () => {
  const s = setup(2);
  startAndBegin(s);
  s.m.submitAnswers(s.code, s.hostId, { answers: { country: 'a', city: 'b' } });
  s.m.submitAnswers(s.code, s.hostId, { answers: { country: 'c' } });
  assert.deepEqual(s.m.mineFor(s.room, s.hostId).answers, { country: 'c', city: 'b' });
  s.m.submitAnswers(s.code, s.hostId, { answers: { city: '' } });
  assert.equal(s.m.mineFor(s.room, s.hostId).answers.city, '');
});

test('приватност: туѓи одговори не се во јавниот приказ за време на рунда', () => {
  const s = setup(3);
  startAndBegin(s);
  s.m.submitAnswers(s.code, s.ids[1], { answers: { country: 'TAJNAZEMJA', city: 'TAJNOGRAD' } });
  const view = JSON.stringify(s.m.publicView(s.room));
  assert.ok(!view.includes('TAJNAZEMJA'));
  assert.ok(!view.includes('TAJNOGRAD'));
  // личниот приказ го има само сопственикот
  assert.equal(s.m.mineFor(s.room, s.ids[1]).answers.country, 'TAJNAZEMJA');
  assert.deepEqual(s.m.mineFor(s.room, s.ids[2]).answers, {});
  // и по STOP, додека чека финални снимки (заклучено, не бодувано), сè уште не се откриваат
  s.m.stopRound(s.code, s.ids[0], {});
  assert.ok(!JSON.stringify(s.m.publicView(s.room)).includes('TAJNAZEMJA'));
});

test('статус: пишува → завршил (сите полиња) → исклучен', () => {
  const s = setup(2);
  startAndBegin(s);
  const status = (id) => s.m.publicView(s.room).game.players.find((p) => p.id === id).status;
  assert.equal(status(s.ids[1]), 'writing');
  const partial = s.m.submitAnswers(s.code, s.ids[1], { answers: { country: 'x' } });
  assert.equal(partial.changed, false); // статусот не се променил, не треба известување
  assert.equal(status(s.ids[1]), 'writing');

  const all = Object.fromEntries(s.room.settings.categories.map((c) => [c.id, 'x']));
  const full = s.m.submitAnswers(s.code, s.ids[1], { answers: all });
  assert.equal(full.changed, true);
  assert.equal(status(s.ids[1]), 'done');

  s.m.setConnected(s.code, s.ids[1], false);
  assert.equal(status(s.ids[1]), 'offline');
});

test('STOP: кој било играч, без да ги пополнил полињата; ги заклучува сите', () => {
  const s = setup(3);
  startAndBegin(s);
  const res = s.m.stopRound(s.code, s.ids[2], {}); // третиот, празен
  assert.equal(res.changed, true);
  const g = s.m.publicView(s.room).game;
  assert.equal(g.locked, true);
  assert.equal(g.stoppedBy, s.ids[2]);
  assert.equal(g.endReason, 'stop');
  assert.equal(g.phase, 'round'); // уште не е бодувано
  // нацрт по заклучување се одбива
  expectError(() => s.m.submitAnswers(s.code, s.ids[0], { answers: { country: 'x' } }), 'ROUND_LOCKED');
  // и не-финален снимок
  expectError(
    () => s.m.submitAnswers(s.code, s.ids[0], { answers: { country: 'x' }, final: false }),
    'ROUND_LOCKED',
  );
});

test('STOP: вториот STOP е одбиен и не менува ништо', () => {
  const s = setup(3);
  startAndBegin(s);
  s.m.stopRound(s.code, s.ids[0], {});
  expectError(() => s.m.stopRound(s.code, s.ids[1], {}), 'ROUND_LOCKED');
  assert.equal(round(s.room).stoppedBy, s.ids[0]);
});

test('STOP со одговори: последните одговори на тој што стиска влегуваат', () => {
  const s = setup(2);
  startAndBegin(s);
  const L = letterOf(s.room);
  s.m.stopRound(s.code, s.ids[0], { answers: { country: `${L}ex` } });
  assert.equal(round(s.room).answers[s.ids[0]].country, `${L}ex`);
  assert.equal(round(s.room).finals[s.ids[0]], true);
});

test('STOP со невалидни одговори не заклучува рунда', () => {
  const s = setup(2);
  startAndBegin(s);
  expectError(() => s.m.stopRound(s.code, s.ids[0], { answers: { bogus: 'x' } }), 'BAD_INPUT');
  assert.equal(round(s.room).lockedAt, null);
});

test('финален снимок: само еднаш по играч, само во рок, само по заклучување', () => {
  const s = setup(3);
  startAndBegin(s);
  s.m.stopRound(s.code, s.ids[0], {});
  s.clock.advance(graceMs - 1);
  s.m.submitAnswers(s.code, s.ids[1], { answers: { country: 'prv' }, final: true });
  expectError(
    () => s.m.submitAnswers(s.code, s.ids[1], { answers: { country: 'vtor' }, final: true }),
    'ROUND_LOCKED',
  );
  assert.equal(round(s.room).answers[s.ids[1]].country, 'prv'); // првиот остана
  s.clock.advance(2); // надвор од рокот: рундата веќе е бодувана, доцниот снимок се одбива
  expectError(
    () => s.m.submitAnswers(s.code, s.ids[2], { answers: { country: 'docna' }, final: true }),
    'NOT_PLAYING',
  );
  assert.equal(s.room.game.phase, 'results');
  assert.equal(round(s.room).answers[s.ids[2]], undefined); // доцниот одговор не влегол
});

test('финален снимок: точно на крајот на рокот веќе е доцна', () => {
  const s = setup(2);
  startAndBegin(s);
  s.m.stopRound(s.code, s.ids[0], {});
  s.clock.advance(graceMs); // точно lockedAt + graceMs
  expectError(
    () => s.m.submitAnswers(s.code, s.ids[1], { answers: { country: 'docna' }, final: true }),
    'NOT_PLAYING',
  );
});

test('рундата се бодува по рокот дури и ако некој не испрати финален снимок (останува неговиот нацрт)', () => {
  const s = setup(3);
  startAndBegin(s);
  const L = letterOf(s.room);
  s.m.submitAnswers(s.code, s.ids[2], { answers: { country: `${L}draft` } });
  s.m.stopRound(s.code, s.ids[0], {});
  s.m.submitAnswers(s.code, s.ids[1], { answers: {}, final: true });
  assert.equal(s.room.game.phase, 'round'); // чека уште еден
  s.clock.advance(graceMs);
  s.m.tick(s.code);
  assert.equal(s.room.game.phase, 'results');
  const res = s.m.publicView(s.room).game.result;
  assert.equal(res.players[s.ids[2]].cells.country.text, `${L}draft`);
  assert.equal(res.players[s.ids[2]].cells.country.points, 20); // единствен
});

test('рано бодување: кога сите ПОВРЗАНИ испратиле финален снимок', () => {
  const s = setup(3);
  startAndBegin(s);
  s.m.setConnected(s.code, s.ids[2], false); // исклучен, не се чека
  s.m.stopRound(s.code, s.ids[0], {});
  assert.equal(s.room.game.phase, 'round');
  s.m.submitAnswers(s.code, s.ids[1], { answers: {}, final: true });
  assert.equal(s.room.game.phase, 'results'); // без да поминат 2 секунди
});

test('бодување: 20 / 10 / 5 низ целиот тек (35, 15, 20)', () => {
  const s = setup(3);
  startAndBegin(s);
  const L = letterOf(s.room);
  const wrong = L === 'Z' ? 'A' : 'Z';
  const [A, B, C] = s.ids;
  s.m.submitAnswers(s.code, A, { answers: { country: `${L}a`, city: `${L}ity`, name: `${L}x` } });
  s.m.submitAnswers(s.code, B, {
    answers: { country: `${L.toLowerCase()}A`, city: `${wrong}x`, name: `${L}y` },
  });
  s.m.submitAnswers(s.code, C, { answers: { country: `${L}b`, name: `${L}z` } });
  s.m.stopRound(s.code, B, {});
  s.m.submitAnswers(s.code, A, { answers: {}, final: true });
  s.m.submitAnswers(s.code, C, { answers: {}, final: true });

  assert.equal(s.room.game.phase, 'results');
  assert.deepEqual(scores(s.room), [35, 15, 20]);
  const view = s.m.publicView(s.room).game;
  assert.deepEqual(
    view.standings.map((x) => [x.id, x.rank]),
    [[A, 1], [C, 2], [B, 3]],
  );
  // сега одговорите се јавни за сите
  assert.equal(view.result.players[A].cells.city.text, `${L}ity`);
  assert.equal(view.result.players[A].cells.city.status, 'valid');
  assert.equal(view.result.players[B].cells.city.status, 'wrong_letter');
});

test('исти бодови = исто место (рангирање со изедначување)', () => {
  const s = setup(3);
  startAndBegin(s);
  s.m.stopRound(s.code, s.ids[0], {}); // сите празни → 0, 0, 0
  s.clock.advance(graceMs);
  s.m.tick(s.code);
  const ranks = s.m.publicView(s.room).game.standings.map((x) => x.rank);
  assert.deepEqual(ranks, [1, 1, 1]);
});

test('бодови се доделуваат САМО ЕДНАШ (повторен tick/STOP/finalize не додава)', () => {
  const s = setup(2);
  startAndBegin(s);
  const L = letterOf(s.room);
  s.m.submitAnswers(s.code, s.ids[0], { answers: { country: `${L}a` } });
  s.m.stopRound(s.code, s.ids[1], {});
  s.m.submitAnswers(s.code, s.ids[0], { answers: {}, final: true });
  assert.deepEqual(scores(s.room), [20, 0]);
  for (let i = 0; i < 5; i++) {
    s.m.tick(s.code);
    s.clock.advance(1000);
  }
  assert.deepEqual(scores(s.room), [20, 0]);
  expectError(() => s.m.stopRound(s.code, s.ids[1], {}), 'NOT_PLAYING');
  expectError(() => s.m.submitAnswers(s.code, s.ids[0], { answers: {}, final: true }), 'NOT_PLAYING');
  assert.deepEqual(scores(s.room), [20, 0]);
});

test('крај на времето: рундата се заклучува сама, STOP во истиот момент губи', () => {
  const s = setup(2, { roundSeconds: 30 });
  s.m.startGame(s.code, s.hostId);
  s.clock.advance(countdownMs + 30_000); // точно endsAt
  expectError(() => s.m.stopRound(s.code, s.ids[0], {}), 'ROUND_LOCKED');
  const g = s.m.publicView(s.room).game;
  assert.equal(g.locked, true);
  assert.equal(g.endReason, 'time');
  assert.equal(g.stoppedBy, null);
});

test('крај на времето: tick заклучува, па бодува по рокот', () => {
  const s = setup(2, { roundSeconds: 30 });
  s.m.startGame(s.code, s.hostId);
  assert.equal(s.m.nextDeadline(s.code), round(s.room).endsAt);
  s.clock.advance(countdownMs + 30_000);
  assert.equal(s.m.tick(s.code).changed, true);
  assert.equal(s.room.game.round.endReason, 'time');
  assert.equal(s.room.game.phase, 'round');
  assert.equal(s.m.nextDeadline(s.code), round(s.room).endsAt + graceMs);
  s.clock.advance(graceMs);
  s.m.tick(s.code);
  assert.equal(s.room.game.phase, 'results');
  assert.equal(s.m.nextDeadline(s.code), s.clock() + advanceMs);
});

test('финален снимок по истек на време (во рок) се прима', () => {
  const s = setup(2, { roundSeconds: 30 });
  s.m.startGame(s.code, s.hostId);
  s.clock.advance(countdownMs + 30_000);
  s.m.tick(s.code);
  const L = letterOf(s.room);
  s.clock.advance(500);
  s.m.submitAnswers(s.code, s.ids[0], { answers: { country: `${L}z` }, final: true });
  assert.equal(round(s.room).answers[s.ids[0]].country, `${L}z`);
});

test('tick без нов рок не прави ништо', () => {
  const s = setup(2);
  s.m.startGame(s.code, s.hostId);
  assert.equal(s.m.tick(s.code).changed, false);
  assert.equal(s.m.tick('NEMA00').changed, false);
});

test('задоцнет tick (серверот спиел): бодува, но НЕ ги прескокнува рундите', () => {
  const s = setup(2);
  startAndBegin(s);
  s.clock.advance(60 * 60_000); // еден час
  s.m.tick(s.code);
  assert.equal(s.room.game.phase, 'results');
  assert.equal(s.room.game.index, 0);
  assert.equal(s.m.nextDeadline(s.code), s.clock() + advanceMs); // нов рок од сега
});

test('следна буква: само Host, само од резултати; нова буква, нови одговори', () => {
  const s = setup(3);
  startAndBegin(s);
  const first = letterOf(s.room);
  expectError(() => s.m.nextRound(s.code, s.hostId), 'NOT_IN_RESULTS'); // уште се игра
  s.m.stopRound(s.code, s.ids[0], {});
  s.clock.advance(graceMs);
  s.m.tick(s.code);

  expectError(() => s.m.nextRound(s.code, s.ids[1]), 'NOT_HOST');
  s.m.nextRound(s.code, s.hostId);
  assert.equal(s.room.game.index, 1);
  assert.equal(s.room.game.phase, 'round');
  assert.notEqual(letterOf(s.room), first);
  assert.deepEqual(round(s.room).answers, {});
  assert.equal(s.room.game.round.lockedAt, null);
  // двоен „Следна буква“ не прескокнува рунда
  expectError(() => s.m.nextRound(s.code, s.hostId), 'NOT_IN_RESULTS');
  assert.equal(s.room.game.index, 1);
});

test('автоматско продолжување по 45 секунди ако Host не стисне', () => {
  const s = setup(2);
  startAndBegin(s);
  s.m.stopRound(s.code, s.ids[0], {});
  s.clock.advance(graceMs);
  s.m.tick(s.code);
  assert.equal(s.m.publicView(s.room).game.nextAt, s.clock() + advanceMs);

  s.clock.advance(advanceMs - 1);
  s.m.tick(s.code);
  assert.equal(s.room.game.phase, 'results'); // уште не
  s.clock.advance(1);
  s.m.tick(s.code);
  assert.equal(s.room.game.phase, 'round');
  assert.equal(s.room.game.index, 1);
});

test('цела игра: сите рунди, различни букви, бодови се собираат, крај = finished', () => {
  const s = setup(3, { rounds: 5 });
  const seen = [];
  let expected = [0, 0, 0];
  s.m.startGame(s.code, s.hostId);
  for (let i = 0; i < 5; i++) {
    s.clock.advance(countdownMs);
    const L = letterOf(s.room);
    seen.push(L);
    assert.equal(s.room.game.index, i);
    s.m.submitAnswers(s.code, s.ids[0], { answers: { country: `${L}a` } }); // секогаш единствен: 20
    s.m.stopRound(s.code, s.ids[1], {});
    s.m.submitAnswers(s.code, s.ids[0], { answers: {}, final: true });
    s.m.submitAnswers(s.code, s.ids[2], { answers: {}, final: true });
    expected = [expected[0] + 20, expected[1], expected[2]];
    assert.deepEqual(scores(s.room), expected);
    assert.equal(s.room.game.phase, 'results');
    assert.equal(s.m.publicView(s.room).game.isLastRound, i === 4);
    s.m.nextRound(s.code, s.hostId);
  }
  assert.equal(new Set(seen).size, 5);
  assert.equal(s.room.game.phase, 'finished');
  assert.equal(s.room.status, 'finished');
  assert.equal(s.room.game.history.length, 5);
  assert.equal(s.m.nextDeadline(s.code), null);
  assert.deepEqual(scores(s.room), [100, 0, 0]);
  const view = s.m.publicView(s.room).game;
  assert.equal(view.standings[0].id, s.ids[0]);
  assert.equal(view.standings[0].rank, 1);
  assert.ok(view.result); // последната рунда останува видлива
  expectError(() => s.m.nextRound(s.code, s.hostId), 'NOT_IN_RESULTS');
  expectError(() => s.m.startGame(s.code, s.hostId), 'GAME_STARTED');
});

test('по последната рунда и автоматското продолжување води до крај', () => {
  const s = setup(2, { rounds: 5 });
  s.m.startGame(s.code, s.hostId);
  for (let i = 0; i < 5; i++) {
    s.clock.advance(countdownMs);
    s.m.stopRound(s.code, s.ids[0], {});
    s.clock.advance(graceMs);
    s.m.tick(s.code);
    s.clock.advance(advanceMs);
    s.m.tick(s.code);
  }
  assert.equal(s.room.game.phase, 'finished');
});

test('назад во лоби: само Host, бодови 0, може нова игра, може приклучување', () => {
  const s = setup(2);
  startAndBegin(s);
  const L = letterOf(s.room);
  s.m.submitAnswers(s.code, s.ids[0], { answers: { country: `${L}a` } });
  s.m.stopRound(s.code, s.ids[1], {});
  s.clock.advance(graceMs);
  s.m.tick(s.code);
  assert.deepEqual(scores(s.room), [20, 0]);

  expectError(() => s.m.backToLobby(s.code, s.ids[1]), 'NOT_HOST');
  s.m.backToLobby(s.code, s.hostId);
  assert.equal(s.room.status, 'lobby');
  assert.equal(s.room.game, null);
  assert.deepEqual(scores(s.room), [0, 0]);
  assert.equal(s.m.publicView(s.room).game, null);
  s.m.joinRoom({ code: s.code, name: 'Нов' }); // повторно може да се влезе
  s.m.startGame(s.code, s.hostId);
  assert.equal(s.room.game.index, 0);
});

test('за време на игра: нов играч и промена на поставки се одбиваат', () => {
  const s = setup(2);
  s.m.startGame(s.code, s.hostId);
  expectError(() => s.m.joinRoom({ code: s.code, name: 'Доцна' }), 'GAME_STARTED');
  expectError(() => s.m.updateSettings(s.code, s.hostId, { rounds: 6 }), 'GAME_STARTED');
  expectError(() => s.m.updateSettings(s.code, s.hostId, { letterSet: 'mk' }), 'GAME_STARTED');
  assert.equal(s.m.listPublic().length, 0); // не се нуди во јавната листа
});

test('играч излегува за време на игра: ако останат 2+ играта продолжува, ако 1 завршува', () => {
  const s = setup(3);
  startAndBegin(s);
  s.m.leave(s.code, s.ids[2]);
  assert.equal(s.room.game.phase, 'round');
  assert.equal(s.room.players.length, 2);

  s.m.leave(s.code, s.ids[1]);
  assert.equal(s.room.game.phase, 'finished');
  assert.equal(s.room.status, 'finished');
  assert.equal(s.m.nextDeadline(s.code), null);
});

test('играч што излегол не влијае на бодување; неговите одговори не се бројат', () => {
  const s = setup(3);
  startAndBegin(s);
  const L = letterOf(s.room);
  s.m.submitAnswers(s.code, s.ids[2], { answers: { country: `${L}a` } });
  s.m.leave(s.code, s.ids[2]);
  s.m.submitAnswers(s.code, s.ids[0], { answers: { country: `${L}b` } });
  s.m.stopRound(s.code, s.ids[1], {});
  s.m.submitAnswers(s.code, s.ids[0], { answers: {}, final: true });
  assert.equal(s.room.game.phase, 'results');
  assert.equal(s.room.players.find((p) => p.id === s.ids[0]).score, 20); // единствен
});

test('играч што не е во собата не може да праќа одговори/STOP', () => {
  const s = setup(2);
  startAndBegin(s);
  expectError(() => s.m.submitAnswers(s.code, 'tuѓ', { answers: {} }), 'NOT_IN_ROOM');
  expectError(() => s.m.stopRound(s.code, 'tuѓ', {}), 'NOT_IN_ROOM');
  expectError(() => s.m.nextRound(s.code, 'tuѓ'), 'NOT_IN_ROOM');
  expectError(() => s.m.startGame('ZZZZZ', s.hostId), 'ROOM_NOT_FOUND');
});

test('reconnect: нацртите и бодовите остануваат, нема дупли бодови', () => {
  const s = setup(3);
  startAndBegin(s);
  const L = letterOf(s.room);
  const [A, B, C] = s.ids;
  s.m.submitAnswers(s.code, B, { answers: { country: `${L}mine` } });
  s.m.setConnected(s.code, B, false);

  // B се враќа со токен во средина на рунда
  const back = s.m.rejoin({ code: s.code, token: s.players[1].token });
  assert.equal(back.player.id, B);
  assert.deepEqual(s.m.mineFor(s.room, B).answers, { country: `${L}mine` });
  const g = s.m.publicView(s.room).game;
  assert.equal(g.endsAt, round(s.room).endsAt); // истиот рок, не се ресетира

  s.m.stopRound(s.code, A, {});
  s.m.submitAnswers(s.code, B, { answers: {}, final: true });
  s.m.submitAnswers(s.code, C, { answers: {}, final: true });
  assert.deepEqual(scores(s.room), [0, 20, 0]);

  // повеќекратно reconnect по бодување не менува бодови
  for (let i = 0; i < 3; i++) {
    s.m.setConnected(s.code, B, false);
    s.m.rejoin({ code: s.code, token: s.players[1].token });
    s.m.tick(s.code);
  }
  assert.deepEqual(scores(s.room), [0, 20, 0]);
  assert.equal(s.m.mineFor(s.room, B), null); // во резултати нема „мои одговори“
});

test('reconnect по заклучување: финален снимок се прима од враќач во рок и само еднаш', () => {
  const s = setup(2);
  startAndBegin(s);
  const L = letterOf(s.room);
  s.m.submitAnswers(s.code, s.ids[1], { answers: { country: `${L}x` } });
  s.m.stopRound(s.code, s.ids[0], {}); // B е поврзан, па се чека неговиот снимок
  assert.equal(s.room.game.phase, 'round');
  s.m.setConnected(s.code, s.ids[1], false); // кратко прекинување
  s.clock.advance(500);
  s.m.rejoin({ code: s.code, token: s.players[1].token });
  assert.equal(s.m.mineFor(s.room, s.ids[1]).final, false);
  s.m.submitAnswers(s.code, s.ids[1], { answers: { country: `${L}y` }, final: true });
  assert.equal(s.room.game.phase, 'results'); // сите поврзани се готови
  assert.equal(s.m.publicView(s.room).game.result.players[s.ids[1]].cells.country.text, `${L}y`);
  // втор снимок: веќе е бодувано
  expectError(
    () => s.m.submitAnswers(s.code, s.ids[1], { answers: { country: 'z' }, final: true }),
    'NOT_PLAYING',
  );
});

test('играч исклучен ПРЕД STOP не се чека: рундата веднаш се бодува со неговиот нацрт', () => {
  const s = setup(2);
  startAndBegin(s);
  const L = letterOf(s.room);
  s.m.submitAnswers(s.code, s.ids[1], { answers: { country: `${L}draft` } });
  s.m.setConnected(s.code, s.ids[1], false);
  s.m.stopRound(s.code, s.ids[0], {});
  assert.equal(s.room.game.phase, 'results');
  assert.equal(s.room.players[1].score, 20);
});

test('исклучен играч не го блокира бодувањето и неговиот нацрт се брои', () => {
  const s = setup(3);
  startAndBegin(s);
  const L = letterOf(s.room);
  s.m.submitAnswers(s.code, s.ids[2], { answers: { country: `${L}z` } });
  s.m.setConnected(s.code, s.ids[2], false);
  s.m.stopRound(s.code, s.ids[0], {});
  s.m.submitAnswers(s.code, s.ids[1], { answers: {}, final: true });
  assert.equal(s.room.game.phase, 'results');
  assert.equal(s.room.players[2].score, 20);
});

test('зачувување: игра во тек преживува рестарт (одговори, рокови, токени)', () => {
  const store = openStore(':memory:');
  const s = setup(3, { store });
  startAndBegin(s);
  const L = letterOf(s.room);
  s.m.submitAnswers(s.code, s.ids[1], { answers: { country: `${L}keep` } });
  const endsAt = round(s.room).endsAt;
  const letters = [...s.room.game.letters];

  const m2 = new RoomManager({ now: s.clock, store, validator: stubValidate });
  m2.restore(store.loadAll());
  const room2 = m2.getRoom(s.code);
  assert.equal(room2.game.round.endsAt, endsAt);
  assert.deepEqual(room2.game.letters, letters);
  assert.equal(m2.nextDeadline(s.code), endsAt);

  const back = m2.rejoin({ code: s.code, token: s.players[1].token });
  assert.deepEqual(m2.mineFor(room2, back.player.id).answers, { country: `${L}keep` });

  // и продолжува: крајот на времето по рестарт
  s.clock.advance(60_000);
  m2.tick(s.code);
  assert.equal(room2.game.round.endReason, 'time');
  s.clock.advance(graceMs);
  m2.tick(s.code);
  assert.equal(room2.game.phase, 'results');
  assert.equal(room2.players[1].score, 20);
  store.close();
});

test('зачувување: резултати и бодови преживуваат рестарт; повторно tick не удвојува', () => {
  const store = openStore(':memory:');
  const s = setup(2, { store });
  startAndBegin(s);
  const L = letterOf(s.room);
  s.m.submitAnswers(s.code, s.ids[0], { answers: { country: `${L}a` } });
  s.m.stopRound(s.code, s.ids[1], {});
  s.m.submitAnswers(s.code, s.ids[0], { answers: {}, final: true });
  assert.deepEqual(scores(s.room), [20, 0]);

  const m2 = new RoomManager({ now: s.clock, store, validator: stubValidate });
  m2.restore(store.loadAll());
  m2.tick(s.code);
  m2.tick(s.code);
  assert.deepEqual(m2.getRoom(s.code).players.map((p) => p.score), [20, 0]);
  assert.equal(m2.getRoom(s.code).game.history.length, 1);
  store.close();
});

test('приказ: нема tokenHash и нема туѓи одговори во ниеден приказ', () => {
  const s = setup(3);
  startAndBegin(s);
  s.m.submitAnswers(s.code, s.ids[0], { answers: { country: 'POVERLIVO' } });
  const json = JSON.stringify(s.m.publicView(s.room));
  assert.ok(!json.includes('tokenHash'));
  assert.ok(!json.includes('POVERLIVO'));
  assert.ok(!json.includes(s.players[0].token));
});

test('ЛОБИ функции од Фаза 1 не се променети: јавна листа ја исклучува собата во игра', () => {
  const s = setup(2);
  s.m.updateSettings(s.code, s.hostId, { isPublic: true });
  assert.equal(s.m.listPublic().length, 1);
  s.m.startGame(s.code, s.hostId);
  assert.equal(s.m.listPublic().length, 0);
});

test('sweep: играч исклучен во игра НЕ се отстранува (може да се врати)', () => {
  const s = setup(3);
  startAndBegin(s);
  s.m.setConnected(s.code, s.ids[2], false);
  s.clock.advance(5 * 60_000);
  s.m.sweep();
  assert.equal(s.room.players.length, 3);
});

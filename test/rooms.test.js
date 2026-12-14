import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager, GameError } from '../server/rooms.js';
import { openStore } from '../server/db.js';
import { LIMITS } from '../server/config.js';

function makeClock(start = 1_000_000) {
  let t = start;
  const clock = () => t;
  clock.advance = (ms) => (t += ms);
  return clock;
}

function expectError(fn, code) {
  assert.throws(fn, (e) => e instanceof GameError && e.code === code, `очекувана грешка ${code}`);
}

test('createRoom: создава соба со Host и стандардни поставки', () => {
  const m = new RoomManager();
  const { room, player, token } = m.createRoom({ name: 'Dimitar' });
  assert.equal(room.code.length, LIMITS.CODE_LENGTH);
  assert.match(room.code, /^[A-HJ-NP-Z2-9]+$/);
  assert.equal(room.hostId, player.id);
  assert.equal(room.status, 'lobby');
  assert.equal(room.isPublic, false);
  assert.deepEqual(
    room.settings.categories.map((c) => c.id),
    ['name', 'country', 'city', 'river', 'mountain', 'animal', 'plant'],
  ); // Фаза 3: точно 7, по овој редослед, без „Предмет“
  assert.equal(room.settings.rounds, 8);
  assert.equal(room.settings.roundSeconds, 60);
  assert.ok(token.length >= 20);
});

test('токенот никогаш не се чува ниту се праќа како обичен текст', () => {
  const m = new RoomManager();
  const { room, token } = m.createRoom({ name: 'A' });
  const view = JSON.stringify(m.publicView(room));
  assert.ok(!view.includes('tokenHash'));
  assert.ok(!view.includes(token));
  assert.ok(!JSON.stringify(room).includes(token));
});

test('исто име: Dimitar, Dimitar#2, Dimitar#3', () => {
  const m = new RoomManager();
  const { room } = m.createRoom({ name: 'Dimitar' });
  m.joinRoom({ code: room.code, name: 'Dimitar' });
  m.joinRoom({ code: room.code, name: 'dimitar' }); // големи/мали букви се исто име
  assert.deepEqual(
    room.players.map((p) => p.name),
    ['Dimitar', 'Dimitar#2', 'dimitar#3'],
  );
});

test('име: чистење, празно име станува Player, се скратува на 16', () => {
  const m = new RoomManager();
  const { room } = m.createRoom({ name: '   ' });
  assert.equal(room.players[0].name, 'Player');
  const a = m.joinRoom({ code: room.code, name: '  Ана ‮  \n Петрова  ' });
  assert.equal(a.player.name, 'Ана Петрова');
  const b = m.joinRoom({ code: room.code, name: 'x'.repeat(50) });
  assert.equal(b.player.name.length, LIMITS.NAME_MAX);
  const c = m.joinRoom({ code: room.code, name: 12345 });
  assert.equal(c.player.name, 'Player#2');
});

test('исто име при максимална должина не ја надминува должината', () => {
  const m = new RoomManager();
  const long = 'x'.repeat(16);
  const { room } = m.createRoom({ name: long });
  const second = m.joinRoom({ code: room.code, name: long });
  assert.ok(second.player.name.length <= LIMITS.NAME_MAX);
  assert.ok(second.player.name.endsWith('#2'));
});

test('аватар: невалидно се заменува со стандардно', () => {
  const m = new RoomManager();
  const { player } = m.createRoom({ name: 'A', avatar: { color: 'red', face: '<script>', accessory: 5 } });
  assert.match(player.avatar.color, /^#[0-9a-f]{6}$/);
  assert.equal(player.avatar.face, 'smile');
  assert.equal(player.avatar.accessory, 'none');
  const ok = m.createRoom({ name: 'B', avatar: { color: '#3b82f6', face: 'cat', accessory: 'crown' } });
  assert.deepEqual(ok.player.avatar, { color: '#3b82f6', face: 'cat', accessory: 'crown' });
});

test('joinRoom: код без разлика на големи/мали букви, непостоечка соба', () => {
  const m = new RoomManager();
  const { room } = m.createRoom({ name: 'A' });
  const j = m.joinRoom({ code: ` ${room.code.toLowerCase()} `, name: 'B' });
  assert.equal(j.room.code, room.code);
  expectError(() => m.joinRoom({ code: 'ZZZZZ', name: 'B' }), 'ROOM_NOT_FOUND');
  expectError(() => m.joinRoom({ code: 123, name: 'B' }), 'ROOM_NOT_FOUND');
});

test('максимум 8 играчи', () => {
  const m = new RoomManager();
  const { room } = m.createRoom({ name: 'P1' });
  for (let i = 2; i <= 8; i++) m.joinRoom({ code: room.code, name: `P${i}` });
  assert.equal(room.players.length, 8);
  expectError(() => m.joinRoom({ code: room.code, name: 'P9' }), 'ROOM_FULL');
});

test('не може да се влезе во соба каде играта е започната', () => {
  const m = new RoomManager();
  const { room } = m.createRoom({ name: 'A' });
  room.status = 'playing';
  expectError(() => m.joinRoom({ code: room.code, name: 'B' }), 'GAME_STARTED');
});

test('rejoin: правилен токен враќа истиот играч со зачувани бодови', () => {
  const m = new RoomManager();
  const { room } = m.createRoom({ name: 'Host' });
  const b = m.joinRoom({ code: room.code, name: 'B' });
  b.player.score = 35;
  m.setConnected(room.code, b.player.id, false);
  assert.equal(b.player.connected, false);

  const again = m.rejoin({ code: room.code, token: b.token });
  assert.equal(again.player.id, b.player.id);
  assert.equal(again.player.score, 35);
  assert.equal(again.player.connected, true);
  assert.equal(room.players.length, 2); // не се создава нов играч
});

test('rejoin: погрешен токен, токен од друг играч, непостоечка соба', () => {
  const m = new RoomManager();
  const a = m.createRoom({ name: 'A' });
  const other = m.createRoom({ name: 'Other' });
  expectError(() => m.rejoin({ code: a.room.code, token: 'pogresen' }), 'BAD_TOKEN');
  expectError(() => m.rejoin({ code: a.room.code, token: '' }), 'BAD_TOKEN');
  expectError(() => m.rejoin({ code: a.room.code, token: null }), 'BAD_TOKEN');
  expectError(() => m.rejoin({ code: a.room.code, token: other.token }), 'BAD_TOKEN');
  expectError(() => m.rejoin({ code: 'ZZZZZ', token: a.token }), 'ROOM_NOT_FOUND');
});

test('leave: Host излегува, нов Host е следниот поврзан; празна соба се брише', () => {
  const m = new RoomManager();
  const a = m.createRoom({ name: 'A' });
  const b = m.joinRoom({ code: a.room.code, name: 'B' });
  const c = m.joinRoom({ code: a.room.code, name: 'C' });
  m.setConnected(a.room.code, b.player.id, false);

  m.leave(a.room.code, a.player.id);
  assert.equal(a.room.hostId, c.player.id); // B е исклучен, па C

  m.leave(a.room.code, b.player.id);
  const last = m.leave(a.room.code, c.player.id);
  assert.equal(last, null);
  assert.equal(m.getRoom(a.room.code), null);
});

test('поставки: само Host, само валидни, сè или ништо', () => {
  const m = new RoomManager();
  const a = m.createRoom({ name: 'A' });
  const b = m.joinRoom({ code: a.room.code, name: 'B' });
  const code = a.room.code;

  expectError(() => m.updateSettings(code, b.player.id, { rounds: 6 }), 'NOT_HOST');

  m.updateSettings(code, a.player.id, { rounds: 5, roundSeconds: 90, isPublic: true });
  assert.equal(a.room.settings.rounds, 5);
  assert.equal(a.room.settings.roundSeconds, 90);
  assert.equal(a.room.isPublic, true);

  for (const bad of [4, 11, 7.5, '7', null]) {
    expectError(() => m.updateSettings(code, a.player.id, { rounds: bad }), 'BAD_INPUT');
  }
  expectError(() => m.updateSettings(code, a.player.id, { roundSeconds: 5 }), 'BAD_INPUT');
  expectError(() => m.updateSettings(code, a.player.id, { roundSeconds: 301 }), 'BAD_INPUT');
  expectError(() => m.updateSettings(code, a.player.id, { isPublic: 'da' }), 'BAD_INPUT');
  expectError(() => m.updateSettings(code, a.player.id, { hostId: 'x' }), 'BAD_INPUT');

  // сè или ништо: валиден rounds + невалиден roundSeconds = ништо не се менува
  expectError(() => m.updateSettings(code, a.player.id, { rounds: 9, roundSeconds: 1 }), 'BAD_INPUT');
  assert.equal(a.room.settings.rounds, 5);

  a.room.status = 'playing';
  expectError(() => m.updateSettings(code, a.player.id, { rounds: 6 }), 'GAME_STARTED');
});

test('категории: отстранување, сопствени, дупликати, граници', () => {
  const m = new RoomManager();
  const a = m.createRoom({ name: 'A' });
  const code = a.room.code;
  const host = a.player.id;

  m.updateSettings(code, host, {
    categories: [{ id: 'country' }, { id: 'city' }, { label: '  Јадење  ' }],
  });
  const cats = a.room.settings.categories;
  assert.equal(cats.length, 3);
  assert.deepEqual(cats[0], { id: 'country' });
  assert.equal(cats[2].label, 'Јадење');
  assert.match(cats[2].id, /^c_[0-9a-f]{8}$/);

  // постоечка сопствена категорија се задржува со истиот id
  const keptId = cats[2].id;
  m.updateSettings(code, host, { categories: [{ id: 'river' }, { id: keptId }] });
  assert.equal(a.room.settings.categories[1].id, keptId);
  assert.equal(a.room.settings.categories[1].label, 'Јадење');

  expectError(() => m.updateSettings(code, host, { categories: [] }), 'BAD_INPUT');
  expectError(() => m.updateSettings(code, host, { categories: 'x' }), 'BAD_INPUT');
  expectError(() => m.updateSettings(code, host, { categories: [{ id: 'city' }, { id: 'city' }] }), 'BAD_INPUT');
  expectError(() => m.updateSettings(code, host, { categories: [{ label: 'X' }, { label: 'x' }] }), 'BAD_INPUT');
  expectError(() => m.updateSettings(code, host, { categories: [{ label: '   ' }] }), 'BAD_INPUT');
  expectError(() => m.updateSettings(code, host, { categories: [null] }), 'BAD_INPUT');
  const tooMany = Array.from({ length: 13 }, (_, i) => ({ label: `K${i}` }));
  expectError(() => m.updateSettings(code, host, { categories: tooMany }), 'BAD_INPUT');

  m.updateSettings(code, host, { categories: [{ label: 'y'.repeat(80) }] });
  assert.equal(a.room.settings.categories[0].label.length, LIMITS.CATEGORY_LABEL_MAX);
});

test('листа на јавни соби: само јавни, лоби, со место и поврзан играч', () => {
  const m = new RoomManager();
  const priv = m.createRoom({ name: 'Priv', isPublic: false });
  const pub = m.createRoom({ name: 'Pub', isPublic: true });
  const full = m.createRoom({ name: 'Full', isPublic: true });
  for (let i = 2; i <= 8; i++) m.joinRoom({ code: full.room.code, name: `P${i}` });
  const started = m.createRoom({ name: 'Started', isPublic: true });
  started.room.status = 'playing';
  const empty = m.createRoom({ name: 'Gone', isPublic: true });
  m.setConnected(empty.room.code, empty.player.id, false);

  const list = m.listPublic();
  assert.equal(list.length, 1);
  assert.equal(list[0].code, pub.room.code);
  assert.equal(list[0].hostName, 'Pub');
  assert.equal(list[0].playerCount, 1);
  assert.ok(!JSON.stringify(list).includes('tokenHash'));
  assert.ok(!list.some((r) => r.code === priv.room.code));
});

test('sweep: исклучен играч се отстранува по 60 сек, Host се префрла', () => {
  const clock = makeClock();
  const m = new RoomManager({ now: clock });
  const a = m.createRoom({ name: 'A' });
  const b = m.joinRoom({ code: a.room.code, name: 'B' });

  m.setConnected(a.room.code, a.player.id, false);
  clock.advance(LIMITS.PLAYER_GRACE_MS - 1000);
  assert.deepEqual(m.sweep(), { changed: [], removed: [] }); // сè уште во рок
  assert.equal(a.room.players.length, 2);

  clock.advance(2000);
  const res = m.sweep();
  assert.deepEqual(res.changed, [a.room.code]);
  assert.deepEqual(a.room.players.map((p) => p.id), [b.player.id]);
  assert.equal(a.room.hostId, b.player.id);
});

test('sweep: играч што се враќа навреме не се брише', () => {
  const clock = makeClock();
  const m = new RoomManager({ now: clock });
  const a = m.createRoom({ name: 'A' });
  m.joinRoom({ code: a.room.code, name: 'B' });
  m.setConnected(a.room.code, a.player.id, false);
  clock.advance(30_000);
  m.rejoin({ code: a.room.code, token: a.token });
  clock.advance(120_000);
  assert.deepEqual(m.sweep(), { changed: [], removed: [] });
  assert.equal(a.room.players.length, 2);
});

test('sweep: соба каде сите се исклучени се брише', () => {
  const clock = makeClock();
  const m = new RoomManager({ now: clock });
  const a = m.createRoom({ name: 'A' });
  m.setConnected(a.room.code, a.player.id, false);
  clock.advance(LIMITS.PLAYER_GRACE_MS + 1000);
  const res = m.sweep();
  assert.deepEqual(res.removed, [a.room.code]);
  assert.equal(m.getRoom(a.room.code), null);
});

test('зачувување: соба и токени преживуваат рестарт на серверот', () => {
  const store = openStore(':memory:');
  const m1 = new RoomManager({ store });
  const a = m1.createRoom({ name: 'A', isPublic: true });
  const b = m1.joinRoom({ code: a.room.code, name: 'B' });
  m1.updateSettings(a.room.code, a.player.id, { rounds: 6, categories: [{ id: 'city' }, { label: 'Храна' }] });
  b.player.score = 20;
  m1.setConnected(a.room.code, b.player.id, true); // повикува зачувување

  // "рестарт": нов менаџер, исто складиште
  const m2 = new RoomManager({ store });
  m2.restore(store.loadAll());
  const room = m2.getRoom(a.room.code);
  assert.ok(room);
  assert.equal(room.settings.rounds, 6);
  assert.equal(room.settings.categories[1].label, 'Храна');
  assert.ok(room.players.every((p) => p.connected === false)); // никој не е поврзан по рестарт

  const back = m2.rejoin({ code: a.room.code, token: b.token });
  assert.equal(back.player.id, b.player.id);
  assert.equal(back.player.score, 20);
  expectError(() => m2.rejoin({ code: a.room.code, token: 'pogresen' }), 'BAD_TOKEN');
  store.close();
});

test('зачувување: избришана соба се брише и од складиштето', () => {
  const store = openStore(':memory:');
  const m = new RoomManager({ store });
  const a = m.createRoom({ name: 'A' });
  assert.equal(store.loadAll().length, 1);
  m.leave(a.room.code, a.player.id);
  assert.equal(store.loadAll().length, 0);
  store.close();
});

test('кодовите на собите се уникатни', () => {
  const m = new RoomManager();
  const codes = new Set();
  for (let i = 0; i < 500; i++) codes.add(m.createRoom({ name: 'x' }).room.code);
  assert.equal(codes.size, 500);
});

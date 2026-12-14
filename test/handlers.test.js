import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager } from '../server/rooms.js';
import { createContext, attachSocket } from '../server/handlers.js';
import { RATE } from '../server/config.js';

// ---- Лажна мрежа: ги има истите функции како Socket.IO, но сè е во меморија ----

class FakeIO {
  constructor() {
    this.members = new Map(); // код на соба -> Set од врски
  }
  to(code) {
    return {
      emit: (event, payload) => {
        for (const s of this.members.get(code) ?? []) s.received.push([event, payload]);
      },
    };
  }
}

class FakeSocket {
  constructor(io) {
    this.io = io;
    this.data = {};
    this.handlers = new Map();
    this.received = [];
  }
  on(event, fn) {
    this.handlers.set(event, fn);
  }
  join(code) {
    if (!this.io.members.has(code)) this.io.members.set(code, new Set());
    this.io.members.get(code).add(this);
  }
  leave(code) {
    this.io.members.get(code)?.delete(this);
  }
  emit(event, payload) {
    this.received.push([event, payload]);
  }
  /** Праќа настан и го враќа одговорот (ack). */
  call(event, payload) {
    // Како вистинска мрежа: податоците минуваат низ JSON, па undefined станува null.
    const wire = JSON.parse(JSON.stringify([payload === undefined ? null : payload]))[0];
    let result;
    this.handlers.get(event)(wire, (r) => (result = r));
    return result;
  }
  /** Настан без втор аргумент: клиентот праќа само ack. */
  callBare(event) {
    let result;
    this.handlers.get(event)((r) => (result = r));
    return result;
  }
  disconnect() {
    this.handlers.get('disconnect')?.();
    for (const set of this.io.members.values()) set.delete(this);
  }
  lastUpdate() {
    const u = this.received.filter(([e]) => e === 'room:update');
    return u.length ? u[u.length - 1][1] : null;
  }
}

function setup() {
  const io = new FakeIO();
  const manager = new RoomManager();
  const ctx = createContext({ manager, io });
  const connect = () => {
    const s = new FakeSocket(io);
    attachSocket(s, ctx);
    return s;
  };
  return { io, manager, ctx, connect };
}

test('create + join: двајца играчи се гледаат во реално време', () => {
  const { connect } = setup();
  const a = connect();
  const b = connect();

  const created = a.call('room:create', { name: 'Ана', isPublic: true });
  assert.equal(created.ok, true);
  assert.ok(created.token);
  assert.equal(created.room.players.length, 1);
  assert.equal(created.room.hostId, created.you);

  const joined = b.call('room:join', { code: created.room.code, name: 'Борис' });
  assert.equal(joined.ok, true);
  assert.equal(joined.room.players.length, 2);

  // Ана (која не праќала ништо) ја доби новата состојба
  assert.equal(a.lastUpdate().players.length, 2);
  assert.equal(b.lastUpdate().players.length, 2);
});

test('ниту една порака до клиентот не содржи токени', () => {
  const { connect } = setup();
  const a = connect();
  const b = connect();
  const created = a.call('room:create', { name: 'A' });
  const joined = b.call('room:join', { code: created.room.code, name: 'B' });
  for (const s of [a, b]) {
    const text = JSON.stringify(s.received);
    assert.ok(!text.includes('tokenHash'));
    assert.ok(!text.includes(created.token));
    assert.ok(!text.includes(joined.token));
  }
  // токенот го добива само сопственикот во својот одговор
  assert.ok(!JSON.stringify(created.room).includes(joined.token));
});

test('грешки: непостоечка соба, непотполн влез, повторно креирање', () => {
  const { connect } = setup();
  const a = connect();
  assert.deepEqual(a.call('room:join', { code: 'ZZZZZ', name: 'A' }), { ok: false, error: 'ROOM_NOT_FOUND' });
  assert.equal(a.call('room:join', null).error, 'ROOM_NOT_FOUND'); // празен влез, нема код
  assert.equal(a.call('room:join', [1, 2]).error, 'BAD_INPUT');
  assert.equal(a.call('room:join', 'tekst').error, 'BAD_INPUT');
  assert.equal(a.call('room:join', 42).error, 'BAD_INPUT');
  assert.equal(a.call('room:create', { name: 'A', isPublic: 'yes' }).error, 'BAD_INPUT');
  assert.equal(a.call('room:settings', { rounds: 6 }).error, 'NOT_IN_ROOM');
  assert.equal(a.call('room:leave').error, 'NOT_IN_ROOM');

  assert.equal(a.call('room:create', { name: 'A' }).ok, true);
  assert.equal(a.call('room:create', { name: 'A' }).error, 'ALREADY_IN_ROOM');
});

test('само Host може да менува поставки и сите ја гледаат промената', () => {
  const { connect } = setup();
  const host = connect();
  const guest = connect();
  const { room } = host.call('room:create', { name: 'H' });
  guest.call('room:join', { code: room.code, name: 'G' });

  assert.equal(guest.call('room:settings', { rounds: 6 }).error, 'NOT_HOST');
  const res = host.call('room:settings', { rounds: 6, roundSeconds: 45 });
  assert.equal(res.ok, true);
  assert.equal(guest.lastUpdate().settings.rounds, 6);
  assert.equal(guest.lastUpdate().settings.roundSeconds, 45);
  assert.equal(host.call('room:settings', { rounds: 99 }).error, 'BAD_INPUT');
});

test('повторно приклучување: нова врска со токен го враќа истиот играч', () => {
  const { connect, manager } = setup();
  const a = connect();
  const b = connect();
  const created = a.call('room:create', { name: 'A' });
  const joined = b.call('room:join', { code: created.room.code, name: 'B' });
  manager.getRoom(created.room.code).players.find((p) => p.id === joined.you).score = 30;

  // B го губи интернетот
  b.disconnect();
  const afterDrop = a.lastUpdate().players.find((p) => p.id === joined.you);
  assert.equal(afterDrop.connected, false);
  assert.equal(afterDrop.score, 30);

  // B се враќа од нова врска
  const b2 = connect();
  const back = b2.call('room:rejoin', { code: created.room.code, token: joined.token });
  assert.equal(back.ok, true);
  assert.equal(back.you, joined.you);
  assert.equal(back.room.players.length, 2); // нема дупликат
  assert.equal(back.room.players.find((p) => p.id === joined.you).score, 30); // бодовите останале
  assert.equal(a.lastUpdate().players.find((p) => p.id === joined.you).connected, true);
});

test('повторно приклучување: погрешен токен е одбиен', () => {
  const { connect } = setup();
  const a = connect();
  const created = a.call('room:create', { name: 'A' });
  const thief = connect();
  assert.equal(thief.call('room:rejoin', { code: created.room.code, token: 'pogresen' }).error, 'BAD_TOKEN');
  assert.equal(thief.call('room:rejoin', { code: created.room.code }).error, 'BAD_TOKEN');
});

test('истиот играч на два таба: новата врска ја заменува старата без "исклучен" трепкање', () => {
  const { connect } = setup();
  const tab1 = connect();
  const created = tab1.call('room:create', { name: 'A' });
  const tab2 = connect();
  const back = tab2.call('room:rejoin', { code: created.room.code, token: created.token });
  assert.equal(back.ok, true);
  assert.ok(tab1.received.some(([e]) => e === 'session:replaced'));

  // старата врска се затвора: играчот мора да остане поврзан преку новата
  tab1.disconnect();
  assert.equal(tab2.lastUpdate().players[0].connected, true);

  // старата врска повеќе нема права
  assert.equal(tab1.call('room:settings', { rounds: 6 }).error, 'NOT_IN_ROOM');
});

test('исклучување: играчот се означува како исклучен', () => {
  const { connect } = setup();
  const a = connect();
  const b = connect();
  const created = a.call('room:create', { name: 'A' });
  b.call('room:join', { code: created.room.code, name: 'B' });
  b.disconnect();
  const view = a.lastUpdate();
  assert.equal(view.players.find((p) => p.name === 'B').connected, false);
  assert.equal(view.players.length, 2); // останува во собата (рок за враќање)
});

test('излегување: Host излегува, другиот станува Host; последниот ја брише собата', () => {
  const { connect, manager } = setup();
  const a = connect();
  const b = connect();
  const created = a.call('room:create', { name: 'A' });
  const joined = b.call('room:join', { code: created.room.code, name: 'B' });

  assert.equal(a.call('room:leave').ok, true);
  assert.equal(b.lastUpdate().hostId, joined.you);
  assert.equal(b.lastUpdate().players.length, 1);

  assert.equal(b.call('room:leave').ok, true);
  assert.equal(manager.getRoom(created.room.code), null);
});

test('листа на јавни соби преку rooms:list', () => {
  const { connect } = setup();
  const a = connect();
  const b = connect();
  const viewer = connect();
  a.call('room:create', { name: 'Јавна', isPublic: true });
  b.call('room:create', { name: 'Приватна', isPublic: false });
  const res = viewer.call('rooms:list');
  assert.equal(res.ok, true);
  assert.equal(res.rooms.length, 1);
  assert.equal(res.rooms[0].hostName, 'Јавна');
});

test('настани без податоци работат и како undefined/null по мрежа и како само ack', () => {
  const { connect } = setup();
  const a = connect();
  a.call('room:create', { name: 'Јавна', isPublic: true });
  const viewer = connect();
  // регресија: rooms:list праќан со emitWithAck(event, undefined) стигнува како null
  for (const res of [viewer.call('rooms:list'), viewer.call('rooms:list', null), viewer.callBare('rooms:list')]) {
    assert.equal(res.ok, true);
    assert.equal(res.rooms.length, 1);
  }
  assert.equal(a.call('room:leave').ok, true); // и room:leave без податоци
});

test('ограничување на брзина: премногу настани наеднаш се одбиваат, па повторно поминуваат', () => {
  const io = new FakeIO();
  let t = 1_000_000;
  const ctx = createContext({ manager: new RoomManager(), io, now: () => t });
  const s = new FakeSocket(io);
  attachSocket(s, ctx);

  let limited = 0;
  for (let i = 0; i < RATE.capacity + 10; i++) {
    if (s.call('rooms:list').error === 'RATE_LIMITED') limited++;
  }
  assert.equal(limited, 10);

  t += 1000; // по 1 секунда се враќаат жетони
  assert.equal(s.call('rooms:list').ok, true);
});

test('ack не е задолжителен (клиент што не бара одговор не го урива серверот)', () => {
  const { connect } = setup();
  const a = connect();
  assert.doesNotThrow(() => a.handlers.get('room:create')({ name: 'A' }));
  assert.doesNotThrow(() => a.handlers.get('room:join')(undefined));
});

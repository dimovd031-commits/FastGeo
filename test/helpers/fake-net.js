// Лажна мрежа за тестови: ги има истите функции како Socket.IO, но сè е во меморија.
// Податоците минуваат низ JSON (undefined станува null), како вистинска мрежа.

export class FakeIO {
  constructor() {
    this.members = new Map(); // код на соба -> Set од врски
  }
  to(code) {
    return {
      emit: (event, payload) => {
        for (const s of this.members.get(code) ?? []) {
          // и пораките до клиентот минуваат низ JSON (клиентот не добива исти објекти)
          s.received.push([event, JSON.parse(JSON.stringify(payload))]);
        }
      },
    };
  }
}

export class FakeSocket {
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
  call(event, payload) {
    const wire = JSON.parse(JSON.stringify([payload === undefined ? null : payload]))[0];
    let result;
    this.handlers.get(event)(wire, (r) => (result = r));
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
  updates() {
    return this.received.filter(([e]) => e === 'room:update').map(([, v]) => v);
  }
}

/** Лажен setTimeout: тајмерите се извршуваат рачно со fire(). */
export function fakeScheduler() {
  const pending = new Map();
  let id = 0;
  return {
    setTimer(fn, delay) {
      const h = { id: ++id, fn, delay, unref() {} };
      pending.set(h.id, h);
      return h;
    },
    clearTimer(h) {
      pending.delete(h.id);
    },
    /** Ги извршува сите тајмери што моментално чекаат (нови се додаваат за подоцна). */
    fire() {
      const now = [...pending.values()];
      for (const h of now) {
        pending.delete(h.id);
        h.fn();
      }
      return now.length;
    },
    list: () => [...pending.values()],
  };
}

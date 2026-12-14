/**
 * Тајмери по соба. Секоја соба има најмногу еден следен рок (room.game.deadline).
 * Овој модул само „буди“ серверот во тој момент; правилата се во game.js.
 *
 *   sync(code)   прочитај го следниот рок на собата и постави тајмер за него
 *   syncAll()    истото за сите соби (по рестарт на серверот)
 *   stop()       ги гаси сите тајмери
 *
 * `setTimer`/`clearTimer` може да се заменат во тестови.
 */
const MAX_DELAY = 2 ** 31 - 1; // најголемо што setTimeout го поднесува

export function createTimers({
  manager,
  onChange,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  const handles = new Map();

  function clear(code) {
    const h = handles.get(code);
    if (h !== undefined) clearTimer(h);
    handles.delete(code);
  }

  function sync(code) {
    clear(code);
    const at = manager.nextDeadline(code);
    if (at === null) return;
    const delay = Math.min(Math.max(at - manager.now(), 0), MAX_DELAY);
    const handle = setTimer(() => {
      handles.delete(code);
      const { changed } = manager.tick(code);
      if (changed) onChange(code);
      sync(code); // следниот рок (ако го има)
    }, delay);
    handle?.unref?.();
    handles.set(code, handle);
  }

  return {
    sync,
    syncAll() {
      for (const code of manager.rooms.keys()) sync(code);
    },
    stop() {
      for (const code of [...handles.keys()]) clear(code);
    },
    pending: () => handles.size,
  };
}

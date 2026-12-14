import { POINTS } from './config.js';
import { defaultValidator } from './validate.js';

/**
 * Чисто бодување на една рунда (без мрежа, без часовник).
 * Фаза 3: секој одговор го проверува `validate` (види validate.js).
 *
 * Статус на секое поле:
 *  - 'valid'        потврдено во речникот → бодови
 *  - 'unverified'   не може сигурно да се провери → „Непроверено“, 0 бодови
 *  - 'invalid'      не е збор (цифри/симболи) → 0 бодови
 *  - 'wrong_letter' не почнува со буквата → 0 бодови
 *  - 'empty'        празно → 0 бодови
 *
 * Бодови (само за 'valid'; правилата од Фаза 2 се исти):
 *  - единствен играч со точен одговор во категоријата → 20 (solo)
 *  - ист точен одговор кај повеќе играчи → 5 (shared)
 *  - различен точен одговор → 10 (unique)
 * „Ист“ значи ист запис во речникот (Вардар = Vardar = Axios).
 *
 * @returns {{players: Record<string, {total: number, cells: Record<string, object>}>}}
 */
export function scoreRound({ playerIds, categoryIds, answers, letter, alphabet, validate = defaultValidator() }) {
  const players = {};
  for (const id of playerIds) players[id] = { total: 0, cells: {} };

  for (const cat of categoryIds) {
    const candidates = []; // играчи со потврден (valid) одговор
    for (const pid of playerIds) {
      const raw = answers?.[pid]?.[cat];
      const text = typeof raw === 'string' ? raw : '';
      const res = validate({ category: cat, text, letter, alphabet });
      const cell = { text, status: res.status, points: 0, kind: 'none' };
      if (res.reason) cell.reason = res.reason;
      players[pid].cells[cat] = cell;
      if (res.status === 'valid') candidates.push({ pid, key: res.entryId });
    }

    if (candidates.length === 1) {
      const cell = players[candidates[0].pid].cells[cat];
      cell.points = POINTS.solo;
      cell.kind = 'solo';
    } else {
      const sizes = new Map();
      for (const c of candidates) sizes.set(c.key, (sizes.get(c.key) ?? 0) + 1);
      for (const c of candidates) {
        const cell = players[c.pid].cells[cat];
        const shared = sizes.get(c.key) > 1;
        cell.points = shared ? POINTS.shared : POINTS.unique;
        cell.kind = shared ? 'shared' : 'unique';
      }
    }
  }

  for (const pid of playerIds) {
    players[pid].total = Object.values(players[pid].cells).reduce((s, c) => s + c.points, 0);
  }
  return { players };
}

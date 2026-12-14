import { ALPHABETS } from './letters.js';
import { matchesLetter } from './normalize.js';
import { loadDictionary } from './dictionary.js';

/**
 * Проверка на еден одговор (Фаза 3), на серверот.
 *
 * Статуси:
 *  - 'empty'        празно
 *  - 'invalid'      не е збор (цифри, симболи, без букви) → 0 бодови
 *  - 'wrong_letter' не почнува со тековната буква → 0 бодови
 *  - 'valid'        најден во речникот на категоријата → бодови
 *  - 'unverified'   нема доказ (нема речник за категоријата или зборот не е во него)
 *                   → „Непроверено“, 0 бодови: НЕ се смета за точен
 */
const WORD_RE = /^[\p{L}][\p{L}\p{M} '’.\-]*$/u;

export function structurallyValid(text) {
  return WORD_RE.test(text) && /\p{L}/u.test(text);
}

export function createValidator(dictionary) {
  return function validate({ category, text, letter, alphabet }) {
    const t = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
    if (!t) return { status: 'empty' };
    const bare = t.replace(/^[^\p{L}\p{N}]+/u, ''); // водечки наводници/цртички се трпат
    if (!structurallyValid(bare)) return { status: 'invalid', reason: 'format' };
    const fold = ALPHABETS[alphabet]?.fold ?? false;
    if (!matchesLetter(t, letter, { fold })) return { status: 'wrong_letter' };
    if (!dictionary?.has(category)) return { status: 'unverified', reason: 'no_dictionary' };
    const entry = dictionary.lookup(category, bare);
    if (!entry) return { status: 'unverified', reason: 'not_found' };
    return { status: 'valid', entryId: entry.id };
  };
}

let shared = null;
/** Стандарден валидатор со вграден речник (се гради еднаш). */
export function defaultValidator() {
  shared ??= createValidator(loadDictionary());
  return shared;
}

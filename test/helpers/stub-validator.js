import { ALPHABETS } from '../../server/letters.js';
import { answerKey, matchesLetter } from '../../server/normalize.js';

/**
 * Тест-валидатор за тестовите на тек на играта и бодување (Фаза 2 правила):
 * секој непразен одговор на точната буква е „valid“, групиран по answerKey.
 * Вистинската проверка со речник се тестира посебно (validate.test.js, dictionary.test.js).
 */
export function stubValidate({ text, letter, alphabet }) {
  const t = typeof text === 'string' ? text.trim() : '';
  if (!t) return { status: 'empty' };
  const key = answerKey(t);
  const fold = ALPHABETS[alphabet]?.fold ?? false;
  if (key === '' || !matchesLetter(t, letter, { fold })) return { status: 'wrong_letter' };
  return { status: 'valid', entryId: key };
}

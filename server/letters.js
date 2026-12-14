import { randomInt } from 'node:crypto';

// Азбуки за буквите во играта. „easy“ = полесни букви, „hard“ = потешки.
// Host избира азбука (letterSet) и ниво (letterLevel: 'easy' или 'all').
// Секоја буква е ЕДЕН знак; диграфите (Lj, Nj, Dž) се само во кирилица.
export const ALPHABETS = {
  mk: {
    easy: 'А Б В Г Д Е Ж З И Ј К Л М Н О П Р С Т У Ф Х Ц Ч Ш'.split(' '),
    hard: 'Ѓ Ѕ Љ Њ Ќ Џ'.split(' '),
    fold: false,
  },
  'sr-cyrl': {
    easy: 'А Б В Г Д Е Ж З И Ј К Л М Н О П Р С Т У Ф Х Ц Ч Ш'.split(' '),
    hard: 'Ђ Ћ Љ Њ Џ'.split(' '),
    fold: false,
  },
  'sr-latn': {
    easy: 'A B C Č D E F G H I J K L M N O P R S Š T U V Z Ž'.split(' '),
    hard: 'Ć Đ'.split(' '),
    fold: false,
  },
  en: {
    easy: 'A B C D E F G H I J K L M N O P R S T U V Z'.split(' '),
    hard: 'Q W X Y'.split(' '),
    fold: true, // во англиски Á, Å... се сметаат за A
  },
};

export const LETTER_LEVELS = ['easy', 'all'];

export const isAlphabet = (id) => typeof id === 'string' && Object.hasOwn(ALPHABETS, id);
export const isLevel = (lv) => LETTER_LEVELS.includes(lv);

export function lettersFor(alphabetId, level) {
  const a = ALPHABETS[alphabetId];
  if (!a) throw new Error(`unknown alphabet: ${alphabetId}`);
  return level === 'all' ? [...a.easy, ...a.hard] : [...a.easy];
}

/**
 * Избира `count` РАЗЛИЧНИ букви по случаен редослед (Fisher-Yates).
 * `rnd(n)` враќа цел број од 0 до n-1 (во тестови може да се замени).
 */
export function pickLetters(alphabetId, level, count, rnd = randomInt) {
  const pool = lettersFor(alphabetId, level);
  if (!Number.isInteger(count) || count < 1 || count > pool.length) {
    throw new Error('not enough letters');
  }
  for (let i = pool.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

// Основна нормализација (Фаза 2). Фаза 3 ја надградува со речник.
// Кирилица ↔ латиница: „Вардар“ и „Vardar“ се исти; „Нови Сад“ и „Novi Sad“ се исти.

// Кирилица → латиница (задржани дијакритици; диграфи за Ѓ Ѕ Љ Њ Ќ Џ)
const CYR = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', ѓ: 'gj', е: 'e', ж: 'ž', з: 'z',
  ѕ: 'dz', и: 'i', ј: 'j', к: 'k', л: 'l', љ: 'lj', м: 'm', н: 'n', њ: 'nj',
  о: 'o', п: 'p', р: 'r', с: 's', т: 't', ќ: 'kj', у: 'u', ф: 'f', х: 'h',
  ц: 'c', ч: 'č', џ: 'dž', ш: 'š', ђ: 'đ', ћ: 'ć',
};
// Кирилични букви што во латиница се пишуваат со две букви
const DIGRAPH_CYR = new Set(['ѓ', 'ѕ', 'љ', 'њ', 'ќ', 'џ']);

function toLatin(str) {
  let out = '';
  for (const ch of str.normalize('NFC').toLowerCase()) out += CYR[ch] ?? ch;
  return out;
}

function foldDiacritics(str) {
  return str
    .replace(/đ/g, 'dj')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .normalize('NFC');
}

/** Отстранува водечки знаци што не се букви/цифри (наводници, цртички, заграда). */
function stripLead(text) {
  return String(text).replace(/^[^\p{L}\p{N}]+/u, '');
}

/**
 * Клуч за споредба на одговори: ист клуч = ист одговор.
 * Игнорира големи/мали букви, празнини, интерпункција и дијакритици,
 * и кирилицата ја претвора во латиница.
 */
export function answerKey(text) {
  if (typeof text !== 'string') return '';
  return foldDiacritics(toLatin(text)).replace(/[^\p{L}\p{N}]/gu, '');
}

/**
 * Дали одговорот започнува со зададената буква?
 * - Дијакритиците се важни (Č ≠ C), освен ако `fold` е true (англиски).
 * - Кирилица и латиница се прифаќаат за иста буква (Ж = Ž).
 * - Кирилична Љ/Њ/Џ/Ѓ/Ќ/Ѕ е посебна буква: „Љубљана“ НЕ е на Л.
 * Ограничување: напишано латинично „Ljubljana“ не може да се разликува
 * од Л + j, па се прифаќа и за Л и за Љ (го решава речникот во Фаза 3).
 */
export function matchesLetter(text, letter, { fold = false } = {}) {
  if (typeof text !== 'string' || typeof letter !== 'string') return false;
  const t = stripLead(text).normalize('NFC').toLowerCase();
  if (!t) return false;
  const norm = (s) => (fold ? foldDiacritics(s) : s);
  const want = norm(toLatin(letter));
  const first = [...t][0];
  if (DIGRAPH_CYR.has(first)) return norm(CYR[first]) === want;
  return norm(toLatin(t)).startsWith(want);
}

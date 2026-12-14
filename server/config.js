// Сите ограничувања и стандардни вредности на едно место.
// Ако сакаш да смениш нешто (на пример максимум играчи), менуваш само тука.

export const LIMITS = {
  MIN_PLAYERS: 2,
  MAX_PLAYERS: 8,
  NAME_MAX: 16, // максимална должина на корисничко име
  CATEGORY_LABEL_MAX: 30, // должина на сопствена категорија
  CATEGORIES_MIN: 1,
  CATEGORIES_MAX: 12,
  ROUNDS_MIN: 5,
  ROUNDS_MAX: 10,
  ROUND_SECONDS_MIN: 20,
  ROUND_SECONDS_MAX: 300,
  CODE_LENGTH: 5,
  // Колку долго чекаме исклучен играч во лоби пред да го отстраниме
  PLAYER_GRACE_MS: 60_000,
  // Колку долго остануваат соби без ниту еден поврзан играч
  ROOM_IDLE_MS: 10 * 60_000,
};

export const DEFAULTS = {
  rounds: 8,
  roundSeconds: 60,
  letterSet: 'mk', // азбука од која се извлекуваат буквите (види letters.js)
  letterLevel: 'easy', // 'easy' = без тешките букви, 'all' = сите
};

// Време во играта (во милисекунди). Серверот е единствениот часовник.
export const DEFAULT_TIMING = {
  countdownMs: 3000, // одбројување пред секоја рунда
  graceMs: 2000, // рок по STOP/крај на време во кој се прима финален снимок на полињата
  advanceMs: 45_000, // автоматско продолжување на следна рунда ако Host не стисне
};

export const GAME = {
  ANSWER_MAX: 40, // максимална должина на еден одговор
};

// Бодови (од спецификацијата)
export const POINTS = {
  solo: 20, // само еден играч има точен одговор, другите немаат
  unique: 10, // различен точен одговор
  shared: 5, // ист точен одговор кај повеќе играчи
};

// Стандардни категории. Тука се само "id"-а: текстот (Име, Држава...) го
// преведува клиентот според јазикот на интерфејсот.
export const DEFAULT_CATEGORY_IDS = [
  'name',
  'country',
  'city',
  'river',
  'mountain',
  'animal',
  'plant',
];

// 32 знаци без лесно збунувачки (нема 0/O, 1/I). 32 е степен на 2, па
// изборот на знак од случаен бајт е рамномерен.
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// Заштита од преполавање со настани: "кофа со жетони" по врска.
export const RATE = {
  capacity: 30,
  refillPerSec: 10,
};

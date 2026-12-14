import { randomInt } from 'node:crypto';

// Дозволените делови за аватар. Клиентот ги црта како SVG; серверот само
// проверува дека избраното е од овие листи (никогаш не верува на клиентот).
export const AVATAR_COLORS = [
  '#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#06b6d4',
  '#3b82f6', '#6366f1', '#a855f7', '#ec4899', '#78716c', '#0f172a',
];
export const AVATAR_FACES = [
  'smile', 'grin', 'cool', 'wink', 'surprised', 'sleepy', 'star', 'cat',
];
export const AVATAR_ACCESSORIES = [
  'none', 'glasses', 'hat', 'crown', 'headphones', 'bow', 'mustache', 'flower',
];

/**
 * Прима што и да испрати клиентот и враќа секогаш валиден аватар.
 * Непознато или недостасувачко поле се заменува со стандардно.
 */
export function normalizeAvatar(input) {
  const a = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  return {
    color: AVATAR_COLORS.includes(a.color)
      ? a.color
      : AVATAR_COLORS[randomInt(AVATAR_COLORS.length)],
    face: AVATAR_FACES.includes(a.face) ? a.face : 'smile',
    accessory: AVATAR_ACCESSORIES.includes(a.accessory) ? a.accessory : 'none',
  };
}

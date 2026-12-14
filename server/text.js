/** Чисти текст од корисник: без контролни/невидливи знаци, без двојни празнини. */
export function cleanText(raw, max) {
  if (typeof raw !== 'string') return '';
  const s = raw
    .replace(/[\p{Cc}\p{Cf}]/gu, '') // контролни + невидливи (вклучително и bidi трикови)
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(s).slice(0, max).join('');
}

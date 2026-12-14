import { cleanText } from './text.js';

// Чет во соба (минимален): последни пораки се чуваат во собата, се праќаат на сите во неа.
export const CHAT = {
  MAX_LEN: 200, // знаци по порака
  KEEP: 50, // колку последни пораки се чуваат
  MIN_GAP_MS: 600, // најмало време меѓу две пораки од ист играч
};

/** Чист текст на порака или '' ако е празна. Не го скратува: долга порака се одбива. */
export function cleanChatText(raw) {
  if (typeof raw !== 'string' || raw.length > CHAT.MAX_LEN * 4) return null;
  const t = cleanText(raw, CHAT.MAX_LEN + 1);
  if (!t) return '';
  return Array.from(t).length > CHAT.MAX_LEN ? null : t;
}

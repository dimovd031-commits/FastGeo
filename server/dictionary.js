import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { answerKey } from './normalize.js';

// Локални речници (Фаза 3). Секој ред: Главно име|алијас|алијас ...
// Редови што почнуваат со # се коментари. Споредбата е по answerKey
// (големи/мали букви, празнини, дијакритици, кирилица↔латиница).
const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');

/** Која категорија од кој фајл се проверува. Другите (по избор на Host) немаат речник. */
export const CATEGORY_FILES = {
  name: 'names.txt',
  country: 'countries.txt',
  city: 'cities.txt',
  river: 'rivers.txt',
  mountain: 'mountains.txt',
  animal: 'animals.txt',
  plant: 'plants.txt',
};

/** Чиста функција: текст од датотека → записи. */
export function parseDictionaryText(text, category = 'x') {
  const entries = [];
  const lines = String(text).replace(/^﻿/, '').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const names = [...new Set(line.split('|').map((s) => s.trim()).filter(Boolean))];
    if (names.length) entries.push({ id: `${category}:${entries.length}`, primary: names[0], names });
  }
  return entries;
}

/**
 * Речник во меморија.
 * @param {Record<string, string>} sources категорија → текст на датотека
 */
export function buildDictionary(sources) {
  const maps = new Map(); // категорија → Map(клуч → запис)
  const conflicts = []; // ист клуч кај два различни записа (првиот победува)
  const counts = {};
  for (const [category, text] of Object.entries(sources)) {
    const map = new Map();
    const entries = parseDictionaryText(text, category);
    for (const entry of entries) {
      for (const name of entry.names) {
        const key = answerKey(name);
        if (!key) continue;
        const prev = map.get(key);
        if (prev && prev !== entry) conflicts.push({ category, name, key, first: prev.primary, second: entry.primary });
        else map.set(key, entry);
      }
    }
    maps.set(category, map);
    counts[category] = entries.length;
  }
  return {
    has: (category) => maps.has(category),
    /** @returns {{id: string, primary: string}|null} */
    lookup(category, text) {
      const map = maps.get(category);
      if (!map) return null;
      const key = answerKey(text);
      return key ? (map.get(key) ?? null) : null;
    },
    categories: () => [...maps.keys()],
    counts: () => ({ ...counts }),
    conflicts: () => [...conflicts],
    /** Колку записи имаат име што почнува со функцијата-предикат (за статистика). */
    entries: (category) => {
      const set = new Set(maps.get(category)?.values() ?? []);
      return [...set];
    },
  };
}

/** Го вчитува речникот од server/data. Недостасувачка датотека = категоријата нема речник. */
export function loadDictionary(dir = DATA_DIR) {
  const sources = {};
  for (const [category, file] of Object.entries(CATEGORY_FILES)) {
    const p = path.join(dir, file);
    if (existsSync(p)) sources[category] = readFileSync(p, 'utf8');
    // по избор: увезени податоци (GeoNames), се додаваат по рачните
    const extra = path.join(dir, file.replace('.txt', '.imported.txt'));
    if (sources[category] !== undefined && existsSync(extra)) sources[category] += '\n' + readFileSync(extra, 'utf8');
  }
  return buildDictionary(sources);
}

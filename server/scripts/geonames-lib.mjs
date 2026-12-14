// Чиста логика за претворање на GeoNames-датотека (TSV) во ред формат на речникот.
// GeoNames колони: 0 id, 1 name, 2 asciiname, 3 alternatenames, 6 feature class,
// 7 feature code, 14 population. Лиценца на податоците: CC BY 4.0 (www.geonames.org).

export const PRESETS = {
  // категорија → { class, codes (null = сите), minPopulation }
  city: { class: 'P', codes: null, minPopulation: 15000, file: 'cities.imported.txt' },
  river: { class: 'H', codes: ['STM'], minPopulation: 0, file: 'rivers.imported.txt' },
  mountain: { class: 'T', codes: ['MT', 'MTS', 'PK', 'MTU'], minPopulation: 0, file: 'mountains.imported.txt' },
};

export function geonamesToLines(text, preset) {
  const out = new Map(); // клуч (мали букви) → ред
  for (const line of String(text).split(/\r?\n/)) {
    if (!line) continue;
    const c = line.split('\t');
    if (c.length < 15) continue;
    if (c[6] !== preset.class) continue;
    if (preset.codes && !preset.codes.includes(c[7])) continue;
    if (Number(c[14] || 0) < preset.minPopulation) continue;
    const names = [c[1], c[2], ...String(c[3] || '').split(',').filter((n) => /^[\p{L} '.\-]+$/u.test(n) && n.length <= 40)];
    const clean = [...new Set(names.map((n) => n.trim()).filter((n) => n && /^[\p{L}][\p{L}\p{M} '’.\-]*$/u.test(n)))];
    if (!clean.length) continue;
    const key = clean[0].toLowerCase();
    if (!out.has(key)) out.set(key, clean.slice(0, 12).join('|'));
  }
  return [...out.values()].sort((a, b) => a.localeCompare(b));
}

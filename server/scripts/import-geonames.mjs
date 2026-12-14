// Користење: node scripts/import-geonames.mjs <city|river|mountain> <патека до GeoNames .txt>
// Пример:    node scripts/import-geonames.mjs city cities15000.txt
// Го пишува server/data/<категорија>.imported.txt (се вчитува автоматски покрај рачниот речник).
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { geonamesToLines, PRESETS } from './geonames-lib.mjs';

const [category, file] = process.argv.slice(2);
const preset = PRESETS[category];
if (!preset || !file) {
  console.error('Користење: node scripts/import-geonames.mjs <city|river|mountain> <датотека.txt>');
  process.exit(1);
}
const lines = geonamesToLines(readFileSync(file, 'utf8'), preset);
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server', 'data', preset.file);
const header = '# Увезено од GeoNames (https://www.geonames.org/), лиценца CC BY 4.0. Data from GeoNames, licensed under CC BY 4.0.\n';
writeFileSync(out, header + lines.join('\n') + '\n', 'utf8');
console.log(`Запишани ${lines.length} записи во ${out}`);

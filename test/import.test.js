import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { geonamesToLines, PRESETS } from '../scripts/geonames-lib.mjs';
import { buildDictionary } from '../server/dictionary.js';

const sample = readFileSync(new URL('./fixtures/geonames-sample.txt', import.meta.url), 'utf8');

test('увоз: градови над прагот на население, со алијаси', () => {
  const lines = geonamesToLines(sample, PRESETS.city);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^Skopje\|/);
  assert.ok(lines[0].includes('Скопје'));
});

test('увоз: реки (STM) одделно од градови', () => {
  const lines = geonamesToLines(sample, PRESETS.river);
  assert.equal(lines.length, 1);
  assert.ok(lines[0].includes('Axios'));
});

test('увоз: излезот се вчитува како речник и потврдува', () => {
  const d = buildDictionary({ city: geonamesToLines(sample, PRESETS.city).join('\n') });
  assert.ok(d.lookup('city', 'Скопје'));
  assert.equal(d.lookup('city', 'Village'), null); // под прагот, не е увезен
});

test('увоз: неважечки/кратки редови се игнорираат', () => {
  assert.deepEqual(geonamesToLines('abc\n\n1\t2', PRESETS.city), []);
});

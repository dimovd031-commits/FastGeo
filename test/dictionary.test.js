import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadDictionary, buildDictionary, parseDictionaryText, CATEGORY_FILES } from '../server/dictionary.js';
import { matchesLetter } from '../server/normalize.js';
import { ALPHABETS } from '../server/letters.js';

const dict = loadDictionary();
const SEVEN = ['name', 'country', 'city', 'river', 'mountain', 'animal', 'plant'];

test('речник: постои за секоја од 7 категории и има доволно записи', () => {
  assert.deepEqual(Object.keys(CATEGORY_FILES), SEVEN);
  const min = { name: 250, country: 190, city: 200, river: 100, mountain: 80, animal: 200, plant: 190 };
  for (const c of SEVEN) {
    assert.ok(dict.has(c), `нема речник за ${c}`);
    assert.ok(dict.counts()[c] >= min[c], `${c}: само ${dict.counts()[c]} записи`);
  }
});

test('речник: нема конфликти (ист клуч кај два различни записа)', () => {
  assert.deepEqual(dict.conflicts(), []);
});

test('речник: секоја полесна буква од македонската азбука има барем по еден запис, освен познатите празнини', () => {
  const gaps = { country: ['Ж'] }; // нема држава на Ж
  for (const c of SEVEN) {
    for (const L of ALPHABETS.mk.easy) {
      if (gaps[c]?.includes(L)) continue;
      const n = dict.entries(c).filter((e) => e.names.some((x) => matchesLetter(x, L))).length;
      assert.ok(n >= 1, `${c}: нема запис на буквата ${L}`);
    }
  }
});

test('парсер: коментари, празни редови, алијаси, BOM и CRLF', () => {
  const e = parseDictionaryText('﻿# коментар\r\nВардар|Vardar|Axios\r\n\r\n  Сава  \r\n');
  assert.equal(e.length, 2);
  assert.deepEqual(e[0].names, ['Вардар', 'Vardar', 'Axios']);
  assert.equal(e[1].primary, 'Сава');
});

test('речник: кирилица, латиница, големи/мали, празнини и дијакритици се исто', () => {
  const a = dict.lookup('river', 'Вардар');
  assert.ok(a);
  for (const t of ['vardar', 'VARDAR', '  Вардар  ', 'в а р д а р', 'Axios']) {
    assert.equal(dict.lookup('river', t)?.id, a.id, t);
  }
  assert.equal(dict.lookup('city', 'Cacak'), null); // не е во речникот
  assert.equal(dict.lookup('city', 'Nis')?.id, dict.lookup('city', 'Ниш')?.id);
});

test('речник: непозната категорија и непознат збор → null (никогаш „најден“)', () => {
  assert.equal(dict.lookup('object', 'Маса'), null);
  assert.equal(dict.has('object'), false);
  assert.equal(dict.lookup('country', 'Ксилофон'), null);
  assert.equal(dict.lookup('country', ''), null);
  assert.equal(dict.lookup('country', '!!!'), null);
});

test('речник: категориите не се мешаат (град не е држава)', () => {
  assert.ok(dict.lookup('country', 'Македонија'));
  assert.equal(dict.lookup('city', 'Македонија'), null);
  assert.equal(dict.lookup('animal', 'Скопје'), null);
});

test('buildDictionary: конфликт се пријавува, првиот запис победува', () => {
  const d = buildDictionary({ animal: 'Гриф|Vulture\nЛешинар|Vulture' });
  assert.equal(d.conflicts().length, 1);
  assert.equal(d.lookup('animal', 'vulture').primary, 'Гриф');
});

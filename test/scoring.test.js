import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreRound } from '../server/scoring.js';
import { stubValidate } from './helpers/stub-validator.js';

const base = { categoryIds: ['country'], letter: 'С', alphabet: 'mk' };
const score = (answers, playerIds = Object.keys(answers), extra = {}) =>
  scoreRound({ ...base, playerIds, answers, validate: stubValidate, ...extra });
const cell = (r, p, c = 'country') => r.players[p].cells[c];

test('различни одговори: 10 бодови секој', () => {
  const r = score({ a: { country: 'Србија' }, b: { country: 'Словенија' } });
  assert.equal(cell(r, 'a').points, 10);
  assert.equal(cell(r, 'b').points, 10);
  assert.equal(cell(r, 'a').kind, 'unique');
});

test('ист одговор: 5 бодови, без разлика на писмо/големи букви/празнини', () => {
  const r = score({
    a: { country: 'Србија' },
    b: { country: 'SRBIJA' },
    c: { country: ' србија ' },
  });
  for (const p of ['a', 'b', 'c']) {
    assert.equal(cell(r, p).points, 5);
    assert.equal(cell(r, p).kind, 'shared');
  }
});

test('само еден играч има одговор, другите немаат: 20 бодови', () => {
  const r = score({ a: { country: 'Србија' }, b: { country: '' }, c: {} });
  assert.equal(cell(r, 'a').points, 20);
  assert.equal(cell(r, 'a').kind, 'solo');
  assert.equal(cell(r, 'b').points, 0);
  assert.equal(cell(r, 'c').points, 0);
});

test('единствен точен, другите имаат погрешна буква: 20 (погрешната не се брои)', () => {
  const r = score({ a: { country: 'Србија' }, b: { country: 'Македонија' } });
  assert.equal(cell(r, 'a').points, 20);
  assert.equal(cell(r, 'b').points, 0);
  assert.equal(cell(r, 'b').status, 'wrong_letter');
});

test('двајца исти + еден различен: 5, 5, 10', () => {
  const r = score({ a: { country: 'Србија' }, b: { country: 'србија' }, c: { country: 'Словенија' } });
  assert.deepEqual([cell(r, 'a').points, cell(r, 'b').points, cell(r, 'c').points], [5, 5, 10]);
});

test('празно, само празнини и погрешна буква: 0 бодови и точен статус', () => {
  const r = score({ a: { country: '' }, b: { country: '   ' }, c: { country: 'Грција' }, d: {} });
  assert.equal(cell(r, 'a').status, 'empty');
  assert.equal(cell(r, 'b').status, 'empty');
  assert.equal(cell(r, 'c').status, 'wrong_letter');
  assert.equal(cell(r, 'd').status, 'empty');
  for (const p of ['a', 'b', 'c', 'd']) assert.equal(cell(r, p).points, 0);
});

test('сите празни: никој нема бодови', () => {
  const r = score({ a: {}, b: {} });
  assert.equal(r.players.a.total, 0);
  assert.equal(r.players.b.total, 0);
});

test('само „valid“ носи бодови; „unverified“ и „invalid“ никогаш', () => {
  const v = ({ text }) =>
    text === 'ok' ? { status: 'valid', entryId: 1 } : text === 'x' ? { status: 'invalid' } : { status: 'unverified' };
  const r = score({ a: { country: 'ok' }, b: { country: 'nepoznato' }, c: { country: 'x' } }, ['a', 'b', 'c'], { validate: v });
  assert.equal(cell(r, 'a').points, 20); // единствен потврден
  assert.equal(cell(r, 'b').points, 0);
  assert.equal(cell(r, 'b').status, 'unverified');
  assert.equal(cell(r, 'c').points, 0);
  assert.equal(r.players.b.total, 0);
});

test('повеќе категории: збирот е по категорија независно', () => {
  const r = scoreRound({
    playerIds: ['a', 'b', 'c'],
    categoryIds: ['country', 'city', 'river'],
    letter: 'С',
    alphabet: 'mk',
    validate: stubValidate,
    answers: {
      a: { country: 'Србија', city: 'Скопје', river: 'Сава' },
      b: { country: 'Србија', city: 'Струга', river: '' },
      c: { country: 'Словенија', city: '', river: '' },
    },
  });
  // country: a,b исти (5,5), c (10) | city: a (10), b (10) | river: само a (20)
  assert.equal(r.players.a.total, 5 + 10 + 20);
  assert.equal(r.players.b.total, 5 + 10 + 0);
  assert.equal(r.players.c.total, 10);
});

test('играч што воопшто нема одговори (исклучен) учествува со 0 и не го менува бодувањето на другите', () => {
  const r = score({ a: { country: 'Србија' } }, ['a', 'b']);
  assert.equal(cell(r, 'a').points, 20);
  assert.equal(cell(r, 'b').points, 0);
  assert.equal(r.players.b.total, 0);
});

test('англиска азбука: дијакритиците не пречат', () => {
  const r = scoreRound({
    playerIds: ['a', 'b'],
    categoryIds: ['country'],
    letter: 'A',
    alphabet: 'en',
    validate: stubValidate,
    answers: { a: { country: 'Åland' }, b: { country: 'Austria' } },
  });
  assert.equal(r.players.a.cells.country.points, 10);
  assert.equal(r.players.b.cells.country.points, 10);
});

test('одговор од само интерпункција не е валиден (празен клуч)', () => {
  const r = score({ a: { country: '!!!' }, b: { country: 'Србија' } });
  assert.equal(cell(r, 'a').status, 'wrong_letter');
  assert.equal(cell(r, 'b').points, 20);
});

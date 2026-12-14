import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerKey, matchesLetter } from '../server/normalize.js';

test('answerKey: кирилица и латиница се ист одговор', () => {
  assert.equal(answerKey('Вардар'), answerKey('Vardar'));
  assert.equal(answerKey('Нови Сад'), answerKey('novi-sad'));
  assert.equal(answerKey('Нови Сад'), answerKey('  NOVI   SAD '));
  assert.equal(answerKey('Љубљана'), answerKey('Ljubljana'));
  assert.equal(answerKey('Ђорђе'), answerKey('Djordje'));
});

test('answerKey: дијакритици, големи/мали букви и интерпункција се игнорираат', () => {
  assert.equal(answerKey('Čačak'), answerKey('cacak'));
  assert.equal(answerKey('Šabac'), answerKey('SABAC'));
  assert.equal(answerKey("Côte d'Ivoire"), answerKey('cote divoire'));
  assert.equal(answerKey('Sveti-Nikole!'), answerKey('sveti nikole'));
});

test('answerKey: различни одговори имаат различен клуч; празно/невалидно = ""', () => {
  assert.notEqual(answerKey('Вардар'), answerKey('Брегалница'));
  assert.equal(answerKey(''), '');
  assert.equal(answerKey('   '), '');
  assert.equal(answerKey('!!!'), '');
  assert.equal(answerKey(null), '');
  assert.equal(answerKey(42), '');
});

test('matchesLetter: кирилица и латиница за иста буква', () => {
  assert.ok(matchesLetter('Вардар', 'В'));
  assert.ok(matchesLetter('вардар', 'В'));
  assert.ok(matchesLetter('Vardar', 'В'));
  assert.ok(!matchesLetter('Дунав', 'В'));
  assert.ok(matchesLetter('Жирафа', 'Ž'));
  assert.ok(matchesLetter('Žirafa', 'Ж'));
});

test('matchesLetter: дијакритиците се важни (Č ≠ C) освен кај англиски', () => {
  assert.ok(matchesLetter('Čačak', 'Č'));
  assert.ok(!matchesLetter('Cacak', 'Č'));
  assert.ok(!matchesLetter('Čačak', 'C'));
  assert.ok(matchesLetter('Álvaro', 'A', { fold: true }));
  assert.ok(!matchesLetter('Álvaro', 'A'));
});

test('matchesLetter: Љ/Њ/Џ/Ѓ/Ќ/Ѕ се посебни букви', () => {
  assert.ok(!matchesLetter('Љубљана', 'Л'));
  assert.ok(matchesLetter('Љубљана', 'Љ'));
  assert.ok(matchesLetter('Ljubljana', 'Љ'));
  assert.ok(matchesLetter('Џез', 'Џ'));
  assert.ok(!matchesLetter('Џез', 'Д'));
  assert.ok(!matchesLetter('Ѓурѓа', 'Г'));
  assert.ok(matchesLetter('Ѓурѓа', 'Ѓ'));
  assert.ok(!matchesLetter('Њујорк', 'Н'));
  assert.ok(matchesLetter('Њујорк', 'Њ'));
});

test('matchesLetter: водечки наводници/цртички се игнорираат; цифри и празно не се букви', () => {
  assert.ok(matchesLetter('"Нил"', 'Н'));
  assert.ok(matchesLetter('  -Нил', 'Н'));
  assert.ok(!matchesLetter('7up', 'U'));
  assert.ok(!matchesLetter('', 'А'));
  assert.ok(!matchesLetter('   ', 'А'));
  assert.ok(!matchesLetter('!!!', 'А'));
  assert.ok(!matchesLetter(null, 'А'));
  assert.ok(!matchesLetter('Нил', null));
});

test('matchesLetter: комбинирани знаци (s + ˇ) се третираат како š', () => {
  assert.ok(matchesLetter('šabac', 'Š'));
});

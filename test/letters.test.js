import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALPHABETS, lettersFor, pickLetters, isAlphabet, isLevel } from '../server/letters.js';

test('азбуки: нема дупликати, секоја буква е еден знак (освен ако не е диграф)', () => {
  for (const [id, a] of Object.entries(ALPHABETS)) {
    const all = [...a.easy, ...a.hard];
    assert.equal(new Set(all).size, all.length, `дупликати во ${id}`);
    for (const l of all) assert.equal([...l].length, 1, `${id}: ${l} не е еден знак`);
    assert.ok(a.easy.length >= 20, `${id} има премалку лесни букви`);
  }
});

test('лесно ниво ги исклучува тешките, „all“ ги вклучува', () => {
  const easy = lettersFor('mk', 'easy');
  const all = lettersFor('mk', 'all');
  for (const hard of ['Ѓ', 'Ѕ', 'Љ', 'Њ', 'Ќ', 'Џ']) {
    assert.ok(!easy.includes(hard));
    assert.ok(all.includes(hard));
  }
  assert.equal(all.length, easy.length + 6);
  assert.ok(!lettersFor('en', 'easy').includes('Q'));
  assert.ok(lettersFor('en', 'all').includes('Q'));
  assert.ok(lettersFor('sr-latn', 'easy').includes('Č'));
  assert.ok(!lettersFor('sr-latn', 'easy').includes('Đ'));
});

test('pickLetters: различни букви, од точното множество, точно колку што се бара', () => {
  for (const [set, level] of [['mk', 'easy'], ['mk', 'all'], ['sr-latn', 'easy'], ['en', 'all']]) {
    for (let i = 0; i < 50; i++) {
      const letters = pickLetters(set, level, 10);
      assert.equal(letters.length, 10);
      assert.equal(new Set(letters).size, 10);
      for (const l of letters) assert.ok(lettersFor(set, level).includes(l));
    }
  }
});

test('pickLetters: ги користи сите букви ако се бараат сите; грешка ако се бара премногу', () => {
  const pool = lettersFor('en', 'easy');
  assert.deepEqual([...pickLetters('en', 'easy', pool.length)].sort(), [...pool].sort());
  assert.throws(() => pickLetters('en', 'easy', pool.length + 1));
  assert.throws(() => pickLetters('en', 'easy', 0));
  assert.throws(() => pickLetters('xx', 'easy', 5));
});

test('pickLetters: случајноста е распределена (не секогаш истиот редослед)', () => {
  const firsts = new Set();
  for (let i = 0; i < 200; i++) firsts.add(pickLetters('mk', 'easy', 5)[0]);
  assert.ok(firsts.size > 10);
});

test('pickLetters: користи вметнат генератор (детерминистички во тестови)', () => {
  const a = pickLetters('en', 'easy', 5, () => 0);
  const b = pickLetters('en', 'easy', 5, () => 0);
  assert.deepEqual(a, b);
});

test('isAlphabet / isLevel', () => {
  assert.ok(isAlphabet('mk') && isAlphabet('en') && isAlphabet('sr-cyrl') && isAlphabet('sr-latn'));
  assert.ok(!isAlphabet('toString') && !isAlphabet('__proto__') && !isAlphabet(5) && !isAlphabet(null));
  assert.ok(isLevel('easy') && isLevel('all') && !isLevel('hard') && !isLevel(undefined));
});

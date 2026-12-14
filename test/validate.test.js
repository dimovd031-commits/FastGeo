import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createValidator, defaultValidator, structurallyValid } from '../server/validate.js';
import { loadDictionary } from '../server/dictionary.js';
import { scoreRound } from '../server/scoring.js';
import { RoomManager } from '../server/rooms.js';

const v = defaultValidator();
const check = (category, text, letter, alphabet = 'mk') => v({ category, text, letter, alphabet });

// По еден точен одговор за секоја од 7 категории (буква → одговор)
const VALID = [
  ['name', 'Марко', 'М'],
  ['country', 'Македонија', 'М'],
  ['city', 'Битола', 'Б'],
  ['river', 'Вардар', 'В'],
  ['mountain', 'Пелистер', 'П'],
  ['animal', 'Лисица', 'Л'],
  ['plant', 'Роза', 'Р'],
];

for (const [cat, word, L] of VALID) {
  test(`категорија ${cat}: „${word}“ е потврдено (valid)`, () => {
    assert.equal(check(cat, word, L).status, 'valid');
  });
  test(`категорија ${cat}: погрешна буква → wrong_letter`, () => {
    assert.equal(check(cat, word, L === 'Т' ? 'Ф' : 'Т').status, 'wrong_letter');
  });
  test(`категорија ${cat}: непознат збор на точна буква → unverified (не е потврден)`, () => {
    const r = check(cat, `${L}ксзкв`, L);
    assert.equal(r.status, 'unverified');
    assert.equal(r.reason, 'not_found');
  });
  test(`категорија ${cat}: латиница, мали букви и празнини се исто (${word})`, () => {
    const lat = word.toLowerCase();
    assert.equal(check(cat, `  ${lat.toUpperCase()} `, L).status, 'valid');
    const ref = check(cat, word, L);
    const sr = { name: 'Marko', country: 'Makedonija', city: 'Bitola', river: 'Vardar', mountain: 'Pelister', animal: 'Lisica', plant: 'Roza' }[cat];
    assert.deepEqual(check(cat, sr, L), ref);
  });
}

test('валидно/невалидно: празно, само празнини', () => {
  assert.equal(check('city', '', 'С').status, 'empty');
  assert.equal(check('city', '   ', 'С').status, 'empty');
  assert.equal(check('city', undefined, 'С').status, 'empty');
  assert.equal(check('city', 42, 'С').status, 'empty');
});

test('невалидни одговори (цифри, симболи, без букви) → invalid, никогаш потврдени', () => {
  for (const t of ['123', 'С123', 'С1', '!!!', '---', 'Скопје<script>', 'С@kopje', '😀', 'С_', 'Скопје; DROP']) {
    const r = check('city', t, 'С');
    assert.equal(r.status, 'invalid', t);
  }
});

test('водечки цртичка/наводник не пречат; завршен симбол е невалиден формат', () => {
  assert.equal(check('city', '-Скопје', 'С').status, 'valid');
  assert.equal(check('city', '„Скопје“', 'С').status, 'invalid');
});

test('повеќе празнини внатре: „Нови   Сад“ = „Нови Сад“', () => {
  assert.equal(check('city', 'Нови   Сад', 'Н').status, 'valid');
  assert.equal(check('city', 'NOVI SAD', 'Н').status, 'valid');
});

test('структура: апостроф и точка се дозволени (Cote d\'Ivoire, Св. Лоренс)', () => {
  assert.equal(structurallyValid("Cote d'Ivoire"), true);
  assert.equal(structurallyValid('Св. Лоренс'), true);
  assert.equal(structurallyValid('Ab1'), false);
});

test('кирилица/латиница: иста буква, различно писмо', () => {
  assert.equal(check('city', 'Ohrid', 'О').status, 'valid');
  assert.equal(check('city', 'Охрид', 'О').status, 'valid');
  assert.equal(check('city', 'Ljubljana', 'Љ').status, 'valid');
  assert.equal(check('city', 'Љубљана', 'Л').status, 'wrong_letter'); // Љ не е Л
  assert.equal(check('plant', 'Šafran', 'Ш', 'mk').status, 'valid');
  assert.equal(check('name', 'Đorđe', 'Ђ', 'sr-cyrl').status, 'valid');
  assert.equal(check('city', 'Beograd', 'B', 'sr-latn').status, 'valid');
});

test('англиска азбука: англиски називи се потврдени', () => {
  assert.equal(check('country', 'Germany', 'G', 'en').status, 'valid');
  assert.equal(check('animal', 'elephant', 'E', 'en').status, 'valid');
  assert.equal(check('plant', 'Walnut', 'W', 'en').status, 'valid');
  assert.equal(check('city', 'Zagreb', 'Z', 'en').status, 'valid');
  assert.equal(check('river', 'Thames', 'T', 'en').status, 'valid');
});

test('географски погрешни: град во категорија држава, река како планина → не потврдено', () => {
  assert.notEqual(check('country', 'Скопје', 'С').status, 'valid');
  assert.notEqual(check('mountain', 'Вардар', 'В').status, 'valid');
  assert.notEqual(check('animal', 'Сава', 'С').status, 'valid');
});

test('нелогични но познати зборови на друга категорија не се потврдуваат', () => {
  assert.equal(check('name', 'Скопје', 'С').status, 'unverified');
  assert.equal(check('plant', 'Слон', 'С').status, 'unverified');
});

test('категорија без речник (Host додал своја) → unverified/no_dictionary, никогаш valid', () => {
  const r = check('c_custom', 'Скопје', 'С');
  assert.equal(r.status, 'unverified');
  assert.equal(r.reason, 'no_dictionary');
  assert.equal(check('object', 'Стол', 'С').status, 'unverified'); // „Предмет“ нема речник
});

test('валидаторот користи инјектиран речник (не глобална состојба)', () => {
  const tiny = createValidator({ has: () => true, lookup: (c, t) => (t === 'х' ? { id: 'h' } : null) });
  assert.equal(tiny({ category: 'x', text: 'х', letter: 'Х', alphabet: 'mk' }).status, 'valid');
  assert.equal(tiny({ category: 'x', text: 'хх', letter: 'Х', alphabet: 'mk' }).status, 'unverified');
});

test('бодување со вистински речник: само потврдени носат бодови', () => {
  const r = scoreRound({
    playerIds: ['a', 'b', 'c'],
    categoryIds: ['city', 'river'],
    letter: 'С',
    alphabet: 'mk',
    validate: v,
    answers: {
      a: { city: 'Скопје', river: 'Сава' },
      b: { city: 'Скопје', river: 'Сксзв' }, // непозната река
      c: { city: 'Сксзв', river: '123' },
    },
  });
  assert.equal(r.players.a.cells.city.points, 5); // Скопје кај двајца
  assert.equal(r.players.b.cells.city.points, 5);
  assert.equal(r.players.a.cells.river.points, 20); // единствен потврден
  assert.equal(r.players.b.cells.river.status, 'unverified');
  assert.equal(r.players.b.cells.river.points, 0);
  assert.equal(r.players.c.cells.city.status, 'unverified');
  assert.equal(r.players.c.cells.river.status, 'invalid');
  assert.equal(r.players.c.total, 0);
});

test('бодување: Вардар = Vardar = Axios се ист одговор (5 бодови, не 10)', () => {
  const r = scoreRound({
    playerIds: ['a', 'b', 'c'],
    categoryIds: ['river'],
    letter: 'В',
    alphabet: 'mk',
    validate: v,
    answers: { a: { river: 'Вардар' }, b: { river: 'vardar' }, c: { river: 'Висла' } },
  });
  assert.equal(r.players.a.cells.river.points, 5);
  assert.equal(r.players.b.cells.river.points, 5);
  assert.equal(r.players.c.cells.river.points, 10);
});

test('цела игра преку RoomManager: неточни/непознати носат 0, точни бодови (вистински речник)', () => {
  let t = 1_000_000;
  const m = new RoomManager({ now: () => t, random: () => 0, validator: v });
  const { room, player } = m.createRoom({ name: 'A' });
  const b = m.joinRoom({ code: room.code, name: 'B' });
  m.updateSettings(room.code, player.id, { rounds: 5, letterSet: 'mk', letterLevel: 'easy' });
  m.startGame(room.code, player.id);
  t += 3000;
  const L = room.game.round.letter;
  const ok = { А: 'Албанија', Б: 'Белгија', В: 'Венецуела', Г: 'Грција', Д: 'Данска', Е: 'Египет', З: 'Замбија', И: 'Италија', Ј: 'Јапонија', К: 'Кина', Л: 'Литванија', М: 'Мексико', Н: 'Норвешка', О: 'Оман', П: 'Перу', Р: 'Русија', С: 'Србија', Т: 'Тајланд', У: 'Уганда', Ф: 'Финска', Х: 'Хрватска', Ч: 'Чад', Ш: 'Шпанија' }[L];
  assert.ok(ok, `нема тест-одговор за ${L}`);
  m.submitAnswers(room.code, player.id, { answers: { country: ok } });
  m.submitAnswers(room.code, b.player.id, { answers: { country: `${L}ксзкв` } });
  m.stopRound(room.code, player.id, {});
  t += 5000;
  m.tick(room.code);
  const res = room.game.history[0].result.players;
  assert.equal(res[player.id].cells.country.status, 'valid');
  assert.equal(res[b.player.id].cells.country.status, 'unverified');
  assert.equal(res[b.player.id].total, 0);
});

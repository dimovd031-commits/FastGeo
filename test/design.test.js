import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Статички проверки на новиот дизајн (server/public/index.html).
// Вистинското однесување (компјутер/телефон) се проверува рачно и со прелистувач.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server');
const html = readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
const handlers = readFileSync(path.join(root, 'handlers.js'), 'utf8');

test('дизајн: сина палета: светла страница + темно сина лента/картичка (како на референтната слика)', () => {
  assert.match(html, /color-scheme:\s*light/);
  assert.ok(!/prefers-color-scheme\s*:\s*dark/.test(html), 'има dark mode');
  assert.match(html, /--navy:\s*#0f2347/i);
  assert.match(html, /--bg:\s*#e9f0fb/i);
  // страницата (body) има светла позадина; темната боја е само на панели (.side, .lettercard, .chat-ботони)
  const lum = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  };
  assert.ok(lum('#e9f0fb') > 0.8);
  assert.match(html, /\.side\s*\{[^}]*background:\s*var\(--navy\)/);
  assert.match(html, /\.lettercard\s*\{[^}]*background:\s*var\(--navy\)/);
});

test('дизајн: нема аватари', () => {
  assert.ok(!/avatar|swatch|FACE_CHAR/i.test(html), 'во index.html се споменува аватар');
});

test('дизајн: ги има сите потребни делови (играчи, табела, STOP, буква, рунда, време)', () => {
  for (const id of ['players', 'stop', 'letter', 'timer', 'rtitle', 'hint', 'chat', 'chatlist', 'chatinput', 'chatsend']) {
    assert.ok(html.includes(`id: '${id}'`) || html.includes(`id="${id}"`), `недостасува #${id}`);
  }
  assert.match(html, /table\s+class|class:\s*'sheet/);
  for (const c of ['name', 'country', 'city', 'river', 'mountain', 'animal', 'plant']) assert.match(html, new RegExp(`${c}:\\s*'`));
  assert.match(html, /'STOP'/);
  assert.match(html, /Играчи/);
  assert.match(html, /Мал потсетник/);
  assert.match(html, /ТВОЈАТА БУКВА/);
  assert.match(html, /ПРЕОСТАНАТО ВРЕМЕ/);
  assert.match(html, /Излези од игра/);
});

test('дизајн: користи само настани што серверот ги има (Socket.IO не е променет)', () => {
  const serverEvents = new Set([...handlers.matchAll(/\bon\('([a-z:]+)'/g)].map((m) => m[1]));
  const emitted = new Set([...html.matchAll(/call\('([a-z:]+)'/g)].map((m) => m[1]));
  assert.ok(emitted.size >= 8, 'премалку настани: ' + [...emitted]);
  assert.ok(emitted.has('chat:send'), 'нема чет');
  for (const ev of emitted) assert.ok(serverEvents.has(ev), `серверот нема настан ${ev}`);
  // настаните од серверот што ги слуша страницата
  for (const ev of [...html.matchAll(/socket\.on\('([a-z:]+)'/g)].map((m) => m[1])) {
    assert.ok(['connect', 'disconnect', 'room:update', 'session:replaced', 'chat:message'].includes(ev), `непознат настан ${ev}`);
  }
});

test('дизајн: безбедност: кориснички текст не влегува како HTML', () => {
  const uses = [...html.matchAll(/innerHTML/g)].length;
  assert.equal(uses, 1, 'innerHTML се користи надвор од статичките икони');
  assert.ok(!/document\.write|outerHTML|insertAdjacentHTML|eval\(/.test(html));
});

test('дизајн: телефон: viewport и посебен распоред', () => {
  assert.match(html, /name="viewport"[^>]*width=device-width/);
  assert.match(html, /@media\s*\(max-width:\s*760px\)/);
  assert.match(html, /\.tablefoot\s*\{\s*position:\s*fixed;[^}]*bottom:\s*0/); // STOP долу на телефон
  assert.match(html, /#chat-fab/); // чет како фиока на мали екрани
});

// Тест на играта со ВИСТИНСКИ сервер и ВИСТИНСКИ мрежни врски (Socket.IO клиенти).
// Го стартува серверот на слободна порта со привремена база, со скратени времиња
// (одбројување 0.3с, рок по STOP 0.7с, автоматско продолжување 2.5с), и го гаси на крај.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { io as connectClient } from 'socket.io-client';

const FAST = { countdownMs: 300, graceMs: 700, advanceMs: 2500 };
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Тест-речник: за секоја буква од македонската азбука ги содржи зборовите што ги користат
// тестовите (L+a, L+b ...). Така бодувањето се тестира независно од покриеноста на вистинскиот речник.
// Вистинскиот речник се тестира во unit-тестовите (dictionary.test.js, validate.test.js).
function writeTestDictionary(dir) {
  mkdirSync(dir);
  const LET = [...'АБВГДЕЖЗИЈКЛМНОПРСТУФХЦЧШЃЅЉЊЌЏ'];
  const lines = (words) => LET.flatMap((L) => words.map((w) => L + w)).join('\n') + '\n';
  writeFileSync(path.join(dir, 'countries.txt'), lines(['a', 'b', 'mine', 'keep']));
  writeFileSync(path.join(dir, 'cities.txt'), lines(['ityTAJNA']));
  writeFileSync(path.join(dir, 'names.txt'), lines(['x', 'y', 'z']));
}

// ---- TRANSPORT-START (само овој дел зависи од вистинска мрежа)
const PORT = 3700 + Math.floor(Math.random() * 500);
const URL = `http://localhost:${PORT}`;
const tmp = mkdtempSync(path.join(tmpdir(), 'fastgeo-game-'));
const DB_PATH = path.join(tmp, 'game.sqlite');
let server;
const DICT_DIR = path.join(tmp, 'dict');
writeTestDictionary(DICT_DIR);

function startServer() {
  return new Promise((resolve, reject) => {
    server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
      cwd: root,
      env: { ...process.env, PORT: String(PORT), DB_PATH, FASTGEO_TIMING: JSON.stringify(FAST), FASTGEO_DICT_DIR: DICT_DIR },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    server.on('error', reject);
    server.stdout.on('data', (d) => d.toString().includes('работи') && resolve());
    setTimeout(() => reject(new Error('серверот не се стартуваше за 10 сек')), 10_000);
  });
}

async function stopServer() {
  if (!server || server.exitCode !== null) return;
  const done = new Promise((r) => server.once('exit', r));
  server.kill('SIGINT');
  await done;
}

function client() {
  const c = connectClient(URL, { transports: ['websocket'], reconnection: false });
  return new Promise((resolve, reject) => {
    c.on('connect', () => resolve(c));
    c.on('connect_error', reject);
  });
}

function cleanupTransport() {
  rmSync(tmp, { recursive: true, force: true });
}
// ---- TRANSPORT-END

const clients = [];

before(startServer);
after(async () => {
  clients.forEach((c) => c.close());
  await stopServer();
  cleanupTransport();
});

// ---------- помошни функции ----------

/** Нова врска што ја памти последната состојба на собата. */
async function connect() {
  const c = await client();
  c.view = null;
  c.updates = [];
  c.on('room:update', (v) => {
    c.view = v;
    c.updates.push(v);
  });
  c.chat = [];
  c.on('chat:message', (m) => c.chat.push(m));
  clients.push(c);
  return c;
}

const call = (c, event, payload) => c.emitWithAck(event, payload);
const game = (c) => c.view?.game ?? null;

async function until(fn, ms = 8000, label = 'услов') {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`истече времето чекајќи: ${label}`);
    await sleep(20);
  }
}

/** Соба со n играчи (првиот е Host), англиска азбука, 5 рунди, 20 секунди. */
async function lobby(n, settings = {}) {
  const players = [await connect()];
  const created = await call(players[0], 'room:create', { name: 'Ана', isPublic: false });
  assert.equal(created.ok, true);
  const code = created.room.code;
  const ids = [created.you];
  const tokens = [created.token];
  for (let i = 1; i < n; i++) {
    const c = await connect();
    const j = await call(c, 'room:join', { code, name: `Г${i}` });
    assert.equal(j.ok, true);
    players.push(c);
    ids.push(j.you);
    tokens.push(j.token);
  }
  const res = await call(players[0], 'room:settings', {
    rounds: 5, roundSeconds: 20, letterSet: 'en', ...settings,
  });
  assert.equal(res.ok, true, JSON.stringify(res));
  await until(() => players.every((p) => p.view?.players.length === n && p.view.settings.letterSet === 'en'), 4000, 'сите ја гледаат собата');
  return { players, code, ids, tokens };
}

/** Чека да заврши одбројувањето на тековната рунда. */
async function untilRoundStarted(c, index) {
  await until(() => game(c)?.phase === 'round' && game(c).index === index, 5000, `рунда ${index} почна`);
  await sleep(Math.max(0, game(c).startsAt - Date.now()) + 60);
}

// ---------- тестови ----------

test('/health одговара', async () => {
  const res = await fetch(`${URL}/health`);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).ok, true);
});

test('dev.html се служи од серверот', async () => {
  const res = await fetch(`${URL}/dev.html`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /FASTGEO/);
  // новиот дизајн се отвора на главната адреса
  const home = await fetch(`${URL}/`);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /FastGeo/);
});

test('цела игра со 3 играчи: буква, STOP, скриени одговори, бодување, 5 рунди', { timeout: 60_000 }, async () => {
  const { players, ids } = await lobby(3);
  const [A, B, C] = players;

  assert.equal((await call(B, 'game:start')).error, 'NOT_HOST');
  assert.equal((await call(A, 'game:start')).ok, true);

  const letters = [];
  for (let r = 0; r < 5; r++) {
    await untilRoundStarted(A, r);
    const L = game(A).letter;
    letters.push(L);
    assert.equal(game(B).letter, L);
    assert.equal(game(C).letter, L);

    const secret = `${L}ityTAJNA`;
    assert.equal((await call(A, 'game:answers', { answers: { country: `${L}a`, city: secret, name: `${L}x` } })).ok, true);
    assert.equal((await call(C, 'game:answers', { answers: { country: `${L}b`, name: `${L}z` } })).ok, true);
    await sleep(150);
    // за време на рундата туѓите одговори никогаш не стигнуваат до другите
    for (const other of [B, C]) assert.ok(!JSON.stringify(other.updates).includes(secret), 'истекол туѓ одговор!');

    // B стиска STOP со своите одговори: сите се заклучуваат
    assert.equal((await call(B, 'game:stop', { answers: { country: `${L.toLowerCase()}A`, name: `${L}y` } })).ok, true);
    await until(() => players.every((p) => game(p)?.locked), 3000, 'сите заклучени');
    assert.equal(game(A).stoppedBy, ids[1]);
    assert.equal((await call(A, 'game:answers', { answers: { country: 'docna' } })).error, 'ROUND_LOCKED');
    assert.equal((await call(C, 'game:stop', {})).error, 'ROUND_LOCKED');

    // финални снимки (ова го прави и dev.html автоматски)
    assert.equal((await call(A, 'game:answers', { answers: { country: `${L}a`, city: secret, name: `${L}x` }, final: true })).ok, true);
    assert.equal((await call(C, 'game:answers', { answers: { country: `${L}b`, name: `${L}z` }, final: true })).ok, true);
    await until(() => game(A)?.phase === 'results', 3000, 'резултати');

    // сега одговорите се јавни за сите, со бодови (country 5/5/10, city 20, name 10/10/10)
    const res = game(C).result.players;
    assert.equal(res[ids[0]].cells.city.text, secret);
    assert.equal(res[ids[0]].cells.city.status, 'valid'); // потврдено во речникот
    assert.deepEqual([res[ids[0]].total, res[ids[1]].total, res[ids[2]].total], [35, 15, 20]);
    const byId = Object.fromEntries(game(C).standings.map((s) => [s.id, s.score]));
    assert.deepEqual([byId[ids[0]], byId[ids[1]], byId[ids[2]]], [35 * (r + 1), 15 * (r + 1), 20 * (r + 1)]);

    assert.equal((await call(B, 'game:next')).error, 'NOT_HOST');
    assert.equal((await call(A, 'game:next')).ok, true);
  }
  await until(() => game(A)?.phase === 'finished', 3000, 'крај на играта');
  assert.equal(new Set(letters).size, 5, `буквите се повторуваат: ${letters}`);
  assert.deepEqual(game(B).standings.map((s) => [s.id, s.rank, s.score]), [
    [ids[0], 1, 175], [ids[2], 2, 100], [ids[1], 3, 75],
  ]);
});

test('правила: брзо STOP без пополнети полиња, нов играч и поставки се одбиваат во игра', async () => {
  const { players, code } = await lobby(2);
  const [A, B] = players;
  const solo = await connect();
  await call(solo, 'room:create', { name: 'Сам' });
  assert.equal((await call(solo, 'game:start')).error, 'NOT_ENOUGH_PLAYERS');

  assert.equal((await call(A, 'game:start')).ok, true);
  assert.equal((await call(A, 'game:answers', { answers: { country: 'x' } })).error, 'ROUND_NOT_STARTED');
  assert.equal((await call(B, 'game:stop', {})).error, 'ROUND_NOT_STARTED');
  await untilRoundStarted(A, 0);

  const late = await connect();
  assert.equal((await call(late, 'room:join', { code, name: 'Доцна' })).error, 'GAME_STARTED');
  assert.equal((await call(A, 'room:settings', { rounds: 6 })).error, 'GAME_STARTED');
  assert.equal((await call(A, 'game:answers', { answers: { bogus: 'x' } })).error, 'BAD_INPUT');

  // STOP веднаш, празни полиња: дозволено (нашето оригинално правило)
  assert.equal((await call(B, 'game:stop', {})).ok, true);
  await until(() => game(A)?.locked, 3000, 'заклучено');
  assert.equal((await call(A, 'game:answers', { answers: { country: 'x' } })).error, 'ROUND_LOCKED');
  assert.equal((await call(A, 'game:stop', {})).error, 'ROUND_LOCKED');
});

test('тајмер: рундата завршува сама кога истекува времето (без STOP), финален снимок по крајот се прима', { timeout: 60_000 }, async () => {
  const { players, ids } = await lobby(3);
  const [A, B, C] = players;
  await call(A, 'game:start');
  await untilRoundStarted(A, 0);
  const L = game(A).letter;
  await call(A, 'game:answers', { answers: { country: `${L}a` } });

  // никој не стиска STOP: чекаме 20 секунди
  await until(() => game(A)?.locked, 30_000, 'рундата се заклучи сама');
  assert.equal(game(A).endReason, 'time');
  assert.equal(game(A).stoppedBy, null);
  assert.equal((await call(B, 'game:answers', { answers: { country: `${L}b` }, final: true })).ok, true);
  // C не испратил финален снимок: се бодува по рокот (0.7с)
  await until(() => game(C)?.phase === 'results', 5000, 'бодување по рокот');
  const res = game(C).result.players;
  assert.equal(res[ids[0]].cells.country.points, 10);
  assert.equal(res[ids[1]].cells.country.points, 10);
  assert.equal(res[ids[2]].total, 0);
});

test('reconnect во средина на рунда: одговорите и рокот се зачувани, нема дупли бодови', { timeout: 30_000 }, async () => {
  const { players, ids, tokens, code } = await lobby(3);
  const [A, B, C] = players;
  await call(A, 'game:start');
  await untilRoundStarted(A, 0);
  const L = game(A).letter;
  const endsAt = game(A).endsAt;
  await call(B, 'game:answers', { answers: { country: `${L}mine` } });
  await sleep(450); // дебаунсот на клиентот е 300ms, па серверот го има

  B.close(); // „се губи интернетот“
  await until(() => game(A)?.players.find((p) => p.id === ids[1])?.status === 'offline', 3000, 'B е исклучен');

  const B2 = await connect();
  const back = await call(B2, 'room:rejoin', { code, token: tokens[1] });
  assert.equal(back.ok, true);
  assert.equal(back.you, ids[1]);
  assert.equal(back.mine.answers.country, `${L}mine`);
  assert.equal(back.room.game.endsAt, endsAt);
  assert.equal(back.room.players.length, 3); // нема дупликат
  await until(() => game(A)?.players.find((p) => p.id === ids[1])?.status !== 'offline', 3000, 'B се врати');

  await call(A, 'game:stop', {});
  await call(B2, 'game:answers', { answers: { country: `${L}mine` }, final: true });
  await call(C, 'game:answers', { answers: {}, final: true });
  await until(() => game(A)?.phase === 'results', 3000, 'резултати');
  const scoresNow = () => JSON.stringify(game(A).standings);
  const before = scoresNow();
  assert.equal(game(A).result.players[ids[1]].total, 20); // единствен одговор

  // повеќекратно reconnect по бодувањето не менува бодови
  for (let i = 0; i < 2; i++) {
    const again = await connect();
    const r = await call(again, 'room:rejoin', { code, token: tokens[1] });
    assert.equal(r.ok, true);
    assert.equal(r.mine, null);
    assert.equal(JSON.stringify(r.room.game.standings), before);
    await sleep(100);
  }
  assert.equal(scoresNow(), before);
});

test('невалиден токен при reconnect се одбива и не открива одговори', async () => {
  const { players, code } = await lobby(2);
  await call(players[0], 'game:start');
  const thief = await connect();
  const res = await call(thief, 'room:rejoin', { code, token: 'pogresen-token' });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'BAD_TOKEN');
  assert.equal(res.room, undefined);
});

test('автоматско продолжување на следна буква ако Host не стисне (2.5с во овој тест)', { timeout: 30_000 }, async () => {
  const { players } = await lobby(2);
  const [A, B] = players;
  await call(A, 'game:start');
  await untilRoundStarted(A, 0);
  await call(B, 'game:stop', {});
  await call(A, 'game:answers', { answers: {}, final: true });
  await until(() => game(A)?.phase === 'results', 3000, 'резултати');
  assert.ok(game(A).nextAt > Date.now() - 100);
  // никој не стиска „Следна буква“
  await until(() => game(A)?.phase === 'round' && game(A).index === 1, 6000, 'автоматска рунда 2');
});

test('чет: пораки стигнуваат до сите во собата, историја по reconnect, и не пречат на играта', { timeout: 30_000 }, async () => {
  const { players, code, tokens } = await lobby(3);
  const [A, B, C] = players;
  assert.equal((await call(A, 'chat:send', { text: 'Здраво на сите' })).ok, true);
  await until(() => players.every((p) => p.chat.length === 1), 3000, 'сите ја добија пораката');
  assert.equal(B.chat[0].text, 'Здраво на сите');
  assert.equal(B.chat[0].name, 'Ана');
  assert.equal((await call(A, 'chat:send', { text: 'пребрзо' })).error, 'CHAT_TOO_FAST');
  assert.equal((await call(B, 'chat:send', { text: '   ' })).error, 'BAD_INPUT');
  assert.equal((await call(B, 'chat:send', { text: 'x'.repeat(201) })).error, 'CHAT_TOO_LONG');
  // за време на игра
  assert.equal((await call(A, 'game:start')).ok, true);
  await untilRoundStarted(A, 0);
  assert.equal((await call(C, 'chat:send', { text: 'среќно' })).ok, true);
  await until(() => A.chat.length === 2, 3000, 'порака за време на рунда');
  // нова врска со токен на B добива историја
  const B2 = await connect();
  const back = await call(B2, 'room:rejoin', { code, token: tokens[1] });
  assert.equal(back.ok, true);
  assert.deepEqual(back.chat.map((m) => m.text), ['Здраво на сите', 'среќно']);
});

test('назад во лоби: само Host; бодовите се бришат; може нова игра', async () => {
  const { players } = await lobby(2);
  const [A, B] = players;
  await call(A, 'game:start');
  await untilRoundStarted(A, 0);
  const L = game(A).letter;
  await call(A, 'game:answers', { answers: { country: `${L}a` } });
  await call(B, 'game:stop', {});
  await call(A, 'game:answers', { answers: {}, final: true });
  await until(() => game(A)?.phase === 'results', 3000, 'резултати');
  assert.equal((await call(B, 'game:lobby')).error, 'NOT_HOST');
  assert.equal((await call(A, 'game:lobby')).ok, true);
  await until(() => A.view.game === null && B.view.game === null, 3000, 'лоби');
  assert.deepEqual(A.view.players.map((p) => p.score), [0, 0]);
  assert.equal((await call(A, 'game:start')).ok, true);
});

test('рестарт на серверот во средина на рунда: играта продолжува', { timeout: 60_000 }, async () => {
  const { players, ids, tokens, code } = await lobby(2);
  const [A, B] = players;
  await call(A, 'game:start');
  await untilRoundStarted(A, 0);
  const L = game(A).letter;
  const endsAt = game(A).endsAt;
  await call(B, 'game:answers', { answers: { country: `${L}keep` } });
  await sleep(200);

  clients.forEach((c) => c.close());
  await stopServer();
  await startServer();

  const A2 = await connect();
  const B2 = await connect();
  const ra = await call(A2, 'room:rejoin', { code, token: tokens[0] });
  const rb = await call(B2, 'room:rejoin', { code, token: tokens[1] });
  assert.equal(ra.ok, true);
  assert.equal(rb.ok, true);
  assert.equal(rb.mine.answers.country, `${L}keep`); // одговорот преживеал
  assert.equal(rb.room.game.endsAt, endsAt); // истиот рок
  assert.equal(rb.room.game.letter, L);

  await call(A2, 'game:stop', {});
  await call(B2, 'game:answers', { answers: {}, final: true });
  await until(() => game(A2)?.phase === 'results', 3000, 'резултати по рестарт');
  assert.equal(game(A2).result.players[ids[1]].cells.country.points, 20);
});

test('рестарт на серверот за време на резултати: автоматското продолжување сепак се случува', { timeout: 60_000 }, async () => {
  const { players, tokens, code } = await lobby(2);
  const [A, B] = players;
  await call(A, 'game:start');
  await untilRoundStarted(A, 0);
  await call(B, 'game:stop', {});
  await call(A, 'game:answers', { answers: {}, final: true });
  await until(() => game(A)?.phase === 'results', 3000, 'резултати');

  clients.forEach((c) => c.close());
  await stopServer();
  await startServer();

  const A2 = await connect();
  const ra = await call(A2, 'room:rejoin', { code, token: tokens[0] });
  assert.equal(ra.ok, true);
  assert.equal(ra.room.game.phase, 'results');
  await until(() => game(A2)?.phase === 'round' && game(A2).index === 1, 8000, 'автоматска рунда 2 по рестарт');
});

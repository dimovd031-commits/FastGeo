// Тест со ВИСТИНСКИ сервер и ВИСТИНСКИ мрежни врски (Socket.IO клиенти).
// Го стартува серверот на слободна порта со привремена база и го гаси на крај.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { io as connectClient } from 'socket.io-client';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = 3100 + Math.floor(Math.random() * 500);
const URL = `http://localhost:${PORT}`;
const tmp = mkdtempSync(path.join(tmpdir(), 'fastgeo-'));
const DB_PATH = path.join(tmp, 'test.sqlite');
let server;
const clients = [];

function startServer() {
  return new Promise((resolve, reject) => {
    server = spawn(
      process.execPath,
      ['--disable-warning=ExperimentalWarning', 'server/index.js'],
      { cwd: root, env: { ...process.env, PORT: String(PORT), DB_PATH }, stdio: ['ignore', 'pipe', 'inherit'] },
    );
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
  clients.push(c);
  return new Promise((resolve, reject) => {
    c.on('connect', () => resolve(c));
    c.on('connect_error', reject);
  });
}

const call = (c, event, payload) => c.emitWithAck(event, payload);
const nextUpdate = (c) => new Promise((r) => c.once('room:update', r));

before(startServer);
after(async () => {
  clients.forEach((c) => c.close());
  await stopServer();
  rmSync(tmp, { recursive: true, force: true });
});

test('/health одговара', async () => {
  const res = await fetch(`${URL}/health`);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).ok, true);
});

test('двајца играчи преку вистинска мрежа: create, join, поставки, листа', async () => {
  const a = await client();
  const b = await client();
  const created = await call(a, 'room:create', { name: 'Ана', isPublic: true });
  assert.equal(created.ok, true);

  const updateForA = nextUpdate(a);
  const joined = await call(b, 'room:join', { code: created.room.code, name: 'Борис' });
  assert.equal(joined.ok, true);
  assert.equal((await updateForA).players.length, 2);

  const settingsForB = nextUpdate(b);
  assert.equal((await call(b, 'room:settings', { rounds: 6 })).error, 'NOT_HOST');
  assert.equal((await call(a, 'room:settings', { rounds: 6 })).ok, true);
  assert.equal((await settingsForB).settings.rounds, 6);

  const list = await call(b, 'rooms:list');
  assert.equal(list.ok, true, `rooms:list одговори: ${JSON.stringify(list)}`);
  assert.ok(list.rooms.some((r) => r.code === created.room.code));
});

test('повторно приклучување по прекин: исти играч, зачувана состојба', async () => {
  const a = await client();
  const b = await client();
  const created = await call(a, 'room:create', { name: 'Хост' });
  const joined = await call(b, 'room:join', { code: created.room.code, name: 'Гост' });

  const dropped = nextUpdate(a);
  b.close(); // „се губи интернетот“
  const view = await dropped;
  assert.equal(view.players.find((p) => p.id === joined.you).connected, false);

  const b2 = await client();
  const back = await call(b2, 'room:rejoin', { code: created.room.code, token: joined.token });
  assert.equal(back.ok, true);
  assert.equal(back.you, joined.you);
  assert.equal(back.room.players.length, 2);
});

test('соба преживува рестарт на серверот', async () => {
  const a = await client();
  const created = await call(a, 'room:create', { name: 'Тревор', isPublic: true });
  a.close();
  await stopServer();
  await startServer();

  const a2 = await client();
  const back = await call(a2, 'room:rejoin', { code: created.room.code, token: created.token });
  assert.equal(back.ok, true);
  assert.equal(back.you, created.you);
});

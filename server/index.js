import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server } from 'socket.io';

import { RoomManager } from './rooms.js';
import { createValidator } from './validate.js';
import { loadDictionary } from './dictionary.js';
import { openStore } from './db.js';
import { createContext, attachSocket, broadcastRoom } from './handlers.js';
import { createTimers } from './timers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'fastgeo.sqlite');

// 1) Зачувување + менаџер на соби (враќаме соби од дискот по рестарт)
const store = openStore(DB_PATH);

// Само за тестирање: FASTGEO_TIMING='{"countdownMs":300,"graceMs":600,"advanceMs":2500}'
// ги скратува одбројувањето, рокот по STOP и автоматското продолжување.
function readTiming() {
  const raw = process.env.FASTGEO_TIMING;
  if (!raw) return {};
  try {
    const t = JSON.parse(raw);
    const ok = ['countdownMs', 'graceMs', 'advanceMs'].filter(
      (k) => Number.isFinite(t[k]) && t[k] >= 0,
    );
    return Object.fromEntries(ok.map((k) => [k, t[k]]));
  } catch {
    console.error('FASTGEO_TIMING не е валиден JSON, се игнорира');
    return {};
  }
}

// Само за тестирање: FASTGEO_DICT_DIR = друга папка со речници (иста структура како server/data).
// Во вистинска игра не се поставува: се користи server/data.
const validator = createValidator(loadDictionary(process.env.FASTGEO_DICT_DIR || undefined));
const manager = new RoomManager({ store, timing: readTiming(), validator });
manager.restore(store.loadAll());

// 2) HTTP сервер + Socket.IO
const app = express();
app.disable('x-powered-by');
app.get('/health', (_req, res) => res.json({ ok: true, rooms: manager.rooms.size }));
app.use(express.static(path.join(__dirname, 'public')));

const server = http.createServer(app);
// Без CORS: страницата и серверот се на ист извор. (Кога подоцна ќе додадеме
// посебен Vite dev-сервер, тука се дозволува точно тој извор.)
const io = new Server(server, { maxHttpBufferSize: 16 * 1024 });

// Тајмерите ги „бушат“ роковите на играта (крај на време, бодување, автоматско продолжување)
const timers = createTimers({ manager, onChange: (code) => broadcastRoom(ctx, code) });
const ctx = createContext({ manager, io, timers });
timers.syncAll(); // по рестарт, продолжи ги играта што била во тек
io.on('connection', (socket) => attachSocket(socket, ctx));

// 3) Периодично чистење на исклучени играчи и напуштени соби
const sweeper = setInterval(() => {
  const { changed } = manager.sweep();
  for (const code of changed) broadcastRoom(ctx, code);
}, 15_000);
sweeper.unref();

server.listen(PORT, () => {
  console.log(`FASTGEO работи на http://localhost:${PORT}`);
});

// 4) Уредно гасење (Ctrl+C)
function shutdown() {
  console.log('\nГасам...');
  clearInterval(sweeper);
  timers.stop();
  io.close(() => {
    store.close();
    process.exit(0);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

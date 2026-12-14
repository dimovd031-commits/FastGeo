import { GameError } from './errors.js';
import { LIMITS, GAME } from './config.js';
import { pickLetters } from './letters.js';
import { scoreRound } from './scoring.js';
import { cleanText } from './text.js';

/*
 * Правила на играта. Чисти функции врз објектот на собата (room.game).
 * Не знае за мрежа или тајмери: времето доаѓа преку `ctx`.
 *
 *   ctx = { now, timing: {countdownMs, graceMs, advanceMs}, random, validator }
 *
 * Состојби (room.game.phase):
 *   'round'    рунда во тек (прво одбројување, па пишување; по STOP/крај на
 *              време е „заклучена“ и чека финални снимки во рок од graceMs)
 *   'results'  рундата е бодувана, сите ги гледаат одговорите
 *   'finished' сите рунди завршија (или остана само еден играч)
 *
 * Рокови (room.game.deadline): точно еден следен рок:
 *   lock → finalize → advance → (нова рунда: lock → ...)
 * Секое дејство прво ги извршува задоцнетите рокови (processDue), па
 * резултатот е ист без разлика дали тајмерот се јавил на време.
 */

const hasPlayer = (room, id) => room.players.some((p) => p.id === id);

function requirePlayer(room, playerId) {
  if (!hasPlayer(room, playerId)) throw new GameError('NOT_IN_ROOM');
}

function requireHost(room, playerId) {
  requirePlayer(room, playerId);
  if (room.hostId !== playerId) throw new GameError('NOT_HOST');
}

/** Проверува и чисти одговори од клиентот. Сè или ништо. */
function cleanAnswers(room, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new GameError('BAD_INPUT', 'answers must be an object');
  }
  const valid = new Set(room.settings.categories.map((c) => c.id));
  const out = {};
  for (const [id, text] of Object.entries(input)) {
    if (!valid.has(id)) throw new GameError('BAD_INPUT', 'unknown category');
    if (typeof text !== 'string') throw new GameError('BAD_INPUT', 'answer must be text');
    out[id] = cleanText(text, GAME.ANSWER_MAX);
  }
  return out;
}

function mergeAnswers(round, playerId, cleaned) {
  round.answers[playerId] = { ...(round.answers[playerId] ?? {}), ...cleaned };
}

/** „Завршил“ = сите полиња се пополнети. */
function isDone(room, round, playerId) {
  const a = round.answers[playerId];
  return !!a && room.settings.categories.every((c) => (a[c.id] ?? '') !== '');
}

function requireRound(room) {
  const g = room.game;
  if (!g || g.phase !== 'round') throw new GameError('NOT_PLAYING');
  return g.round;
}

// ---------- Почеток и текот на рундите ----------

function beginRound(room, index, ctx) {
  const g = room.game;
  const startsAt = ctx.now + ctx.timing.countdownMs;
  const endsAt = startsAt + room.settings.roundSeconds * 1000;
  g.index = index;
  g.phase = 'round';
  g.round = {
    index,
    letter: g.letters[index],
    startsAt,
    endsAt,
    lockedAt: null,
    stoppedBy: null,
    endReason: null, // 'stop' | 'time'
    answers: {}, // playerId -> { categoryId -> text }
    finals: {}, // playerId -> true (испратил финален снимок)
    scored: false,
  };
  g.deadline = { type: 'lock', at: endsAt };
}

export function startGame(room, playerId, ctx) {
  requireHost(room, playerId);
  if (room.status !== 'lobby') throw new GameError('GAME_STARTED');
  if (room.players.filter((p) => p.connected).length < LIMITS.MIN_PLAYERS) {
    throw new GameError('NOT_ENOUGH_PLAYERS');
  }
  const { letterSet, letterLevel, rounds } = room.settings;
  const letters = pickLetters(letterSet, letterLevel, rounds, ctx.random);
  for (const p of room.players) p.score = 0;
  room.status = 'playing';
  room.game = {
    alphabet: letterSet,
    total: rounds,
    letters, // сите букви однапред, без повторување
    index: 0,
    phase: 'round',
    round: null,
    history: [], // завршени рунди со резултати
    deadline: null,
  };
  beginRound(room, 0, ctx);
}

/** Заклучува (еднаш). Враќа true ако навистина заклучи. */
function lockRound(room, at, by, reason, ctx) {
  const r = room.game.round;
  if (r.lockedAt !== null) return false;
  r.lockedAt = at;
  r.stoppedBy = by;
  r.endReason = reason;
  room.game.deadline = { type: 'finalize', at: at + ctx.timing.graceMs };
  return true;
}

/** Бодува (најмногу еднаш по рунда: guard `scored`). */
function finalizeRound(room, ctx) {
  const g = room.game;
  const r = g.round;
  if (r.scored) return false;
  const result = scoreRound({
    playerIds: room.players.map((p) => p.id),
    categoryIds: room.settings.categories.map((c) => c.id),
    answers: r.answers,
    letter: r.letter,
    alphabet: g.alphabet,
    validate: ctx.validator,
  });
  for (const p of room.players) p.score += result.players[p.id].total;
  r.scored = true;
  g.history.push({
    index: r.index,
    letter: r.letter,
    endReason: r.endReason,
    stoppedBy: r.stoppedBy,
    result,
  });
  g.phase = 'results';
  g.deadline = { type: 'advance', at: ctx.now + ctx.timing.advanceMs };
  return true;
}

function finishGame(room) {
  room.game.phase = 'finished';
  room.game.deadline = null;
  room.status = 'finished';
}

function advanceRound(room, ctx) {
  const g = room.game;
  if (g.phase !== 'results') return false;
  if (g.index + 1 >= g.total) finishGame(room);
  else beginRound(room, g.index + 1, ctx);
  return true;
}

/** Ги извршува сите задоцнети рокови. Враќа true ако нешто се променило. */
export function processDue(room, ctx) {
  const g = room.game;
  let changed = false;
  for (let i = 0; i < 6 && g?.deadline && ctx.now >= g.deadline.at; i++) {
    const { type, at } = g.deadline;
    if (type === 'lock') lockRound(room, at, null, 'time', ctx);
    else if (type === 'finalize') finalizeRound(room, ctx);
    else if (type === 'advance') advanceRound(room, ctx);
    else g.deadline = null;
    changed = true;
  }
  return changed;
}

function allConnectedFinal(room) {
  const r = room.game.round;
  return room.players.filter((p) => p.connected).every((p) => r.finals[p.id]);
}

/**
 * Одговори од играч.
 *  - пред заклучување: нацрти (во секое време, повеќепати)
 *  - по заклучување: само ЕДЕН финален снимок (final: true) во рок од graceMs
 * Враќа true ако другите треба да добијат нова состојба.
 */
export function submitAnswers(room, playerId, { answers, final = false } = {}, ctx) {
  requirePlayer(room, playerId);
  if (typeof final !== 'boolean') throw new GameError('BAD_INPUT', 'final must be boolean');
  const r = requireRound(room);
  const cleaned = cleanAnswers(room, answers);

  if (r.lockedAt === null) {
    if (ctx.now < r.startsAt) throw new GameError('ROUND_NOT_STARTED');
    const before = isDone(room, r, playerId);
    mergeAnswers(r, playerId, cleaned);
    return isDone(room, r, playerId) !== before; // статусот „пишува/завршил“ се променил
  }

  if (!final || r.finals[playerId] || ctx.now > r.lockedAt + ctx.timing.graceMs) {
    throw new GameError('ROUND_LOCKED');
  }
  mergeAnswers(r, playerId, cleaned);
  r.finals[playerId] = true;
  if (allConnectedFinal(room)) finalizeRound(room, ctx); // сите поврзани се готови
  return true;
}

/** STOP: кој било играч, во секој момент по почетокот на рундата. */
export function stopRound(room, playerId, { answers } = {}, ctx) {
  requirePlayer(room, playerId);
  const r = requireRound(room);
  if (ctx.now < r.startsAt) throw new GameError('ROUND_NOT_STARTED');
  if (r.lockedAt !== null) throw new GameError('ROUND_LOCKED'); // некој веќе стиснал / времето истече
  if (answers !== undefined) mergeAnswers(r, playerId, cleanAnswers(room, answers));
  lockRound(room, ctx.now, playerId, 'stop', ctx);
  r.finals[playerId] = true;
  if (allConnectedFinal(room)) finalizeRound(room, ctx);
  return true;
}

/** „Следна буква“: само Host. */
export function nextRound(room, playerId, ctx) {
  requireHost(room, playerId);
  const g = room.game;
  if (!g || g.phase !== 'results') throw new GameError('NOT_IN_RESULTS');
  return advanceRound(room, ctx);
}

/** Назад во лоби (Host): бодовите се бришат, поставките остануваат. */
export function backToLobby(room, playerId) {
  requireHost(room, playerId);
  if (!room.game) throw new GameError('NOT_PLAYING');
  for (const p of room.players) p.score = 0;
  room.game = null;
  room.status = 'lobby';
}

/** Се вика откако играч излегол: ако остане помалку од 2, играта завршува. */
export function onPlayerLeft(room) {
  const g = room.game;
  if (!g || g.phase === 'finished') return;
  if (room.players.length < LIMITS.MIN_PLAYERS) finishGame(room);
}

// ---------- Што гледа клиентот ----------

function standings(room) {
  const sorted = [...room.players].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  let rank = 0;
  let prev = null;
  return sorted.map((p, i) => {
    if (p.score !== prev) rank = i + 1;
    prev = p.score;
    return { id: p.id, score: p.score, rank };
  });
}

/**
 * Јавен приказ за СИТЕ играчи. За време на рундата нема ниту еден одговор:
 * само статус на играчите. Одговорите се гледаат дури кога рундата е бодувана.
 */
export function gameView(room, now) {
  const g = room.game;
  if (!g) return null;
  const view = {
    phase: g.phase,
    index: g.index,
    total: g.total,
    alphabet: g.alphabet,
    serverNow: now,
  };
  const r = g.round;
  if (g.phase === 'round') {
    Object.assign(view, {
      letter: r.letter,
      startsAt: r.startsAt,
      endsAt: r.endsAt,
      locked: r.lockedAt !== null,
      stoppedBy: r.stoppedBy,
      endReason: r.endReason,
      players: room.players.map((p) => ({
        id: p.id,
        status: !p.connected ? 'offline' : isDone(room, r, p.id) ? 'done' : 'writing',
      })),
    });
  } else {
    const last = g.history[g.history.length - 1] ?? null;
    Object.assign(view, {
      letter: last?.letter ?? null,
      endReason: last?.endReason ?? null,
      stoppedBy: last?.stoppedBy ?? null,
      result: last?.result ?? null,
      standings: standings(room),
      isLastRound: g.index + 1 >= g.total,
      nextAt: g.phase === 'results' ? g.deadline?.at ?? null : null,
    });
  }
  return view;
}

/** Личните одговори на еден играч (само тој ги добива). */
export function mineFor(room, playerId) {
  const g = room.game;
  if (!g || g.phase !== 'round') return null;
  const r = g.round;
  return { answers: { ...(r.answers[playerId] ?? {}) }, final: !!r.finals[playerId] };
}

import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { defaultValidator } from './validate.js';
import { CHAT, cleanChatText } from './chat.js';
import { LIMITS, DEFAULTS, DEFAULT_TIMING, DEFAULT_CATEGORY_IDS, CODE_ALPHABET } from './config.js';
import { normalizeAvatar } from './avatars.js';
import { GameError } from './errors.js';
import { cleanText } from './text.js';
import { isAlphabet, isLevel } from './letters.js';
import * as game from './game.js';

// GameError е преместена во errors.js (за да ја користи и game.js без кружен увоз),
// но и натаму се увезува од овде.
export { GameError };

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

function hashesEqual(a, b) {
  const A = Buffer.from(a, 'hex');
  const B = Buffer.from(b, 'hex');
  return A.length === B.length && timingSafeEqual(A, B);
}

function uniqueName(players, base) {
  const taken = new Set(players.map((p) => p.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const suffix = `#${n}`;
    const cut = Array.from(base).slice(0, LIMITS.NAME_MAX - suffix.length).join('');
    const candidate = cut + suffix;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

function randomCode() {
  let code = '';
  const bytes = randomBytes(LIMITS.CODE_LENGTH);
  for (const b of bytes) code += CODE_ALPHABET[b & 31];
  return code;
}

function buildCategories(input, existing) {
  if (!Array.isArray(input)) throw new GameError('BAD_INPUT', 'categories must be an array');
  if (input.length < LIMITS.CATEGORIES_MIN || input.length > LIMITS.CATEGORIES_MAX) {
    throw new GameError('BAD_INPUT', 'wrong number of categories');
  }
  const ids = new Set();
  const labels = new Set();
  const result = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') throw new GameError('BAD_INPUT', 'bad category');
    let cat;
    if (typeof item.id === 'string' && DEFAULT_CATEGORY_IDS.includes(item.id)) {
      cat = { id: item.id };
    } else {
      const kept =
        typeof item.id === 'string' ? existing.find((c) => c.id === item.id && c.label) : null;
      if (kept) {
        cat = { id: kept.id, label: kept.label };
      } else {
        const label = cleanText(item.label, LIMITS.CATEGORY_LABEL_MAX);
        if (!label) throw new GameError('BAD_INPUT', 'empty category');
        cat = { id: 'c_' + randomBytes(4).toString('hex'), label };
      }
    }
    if (ids.has(cat.id)) throw new GameError('BAD_INPUT', 'duplicate category');
    ids.add(cat.id);
    if (cat.label) {
      const key = cat.label.toLowerCase();
      if (labels.has(key)) throw new GameError('BAD_INPUT', 'duplicate category');
      labels.add(key);
    }
    result.push(cat);
  }
  return result;
}

function intInRange(value, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new GameError('BAD_INPUT', `must be an integer from ${min} to ${max}`);
  }
  return value;
}

const SETTING_KEYS = new Set([
  'categories',
  'rounds',
  'roundSeconds',
  'isPublic',
  'letterSet',
  'letterLevel',
]);

/**
 * Менаџер на соби. Чиста логика: не знае за Socket.IO, Express или SQLite.
 * Затоа може да се тестира брзо и сигурно.
 *
 * @param {object} [opts]
 * @param {() => number} [opts.now] часовник (за тестови)
 * @param {{save: Function, remove: Function}} [opts.store] незадолжително зачувување
 */
export class RoomManager {
  constructor({ now = Date.now, store = null, timing = {}, random, validator } = {}) {
    this.now = now;
    this.store = store;
    this.rooms = new Map();
    this.timing = { ...DEFAULT_TIMING, ...timing }; // времиња во играта (тестови ги скратуваат)
    this.random = random; // undefined = безбеден случаен избор на букви
    this.validator = validator ?? defaultValidator(); // проверка на одговори (Фаза 3)
    this.chatLast = new Map(); // код:играч → време на последна порака (само во меморија)
  }

  // ---------- Зачувување ----------

  #persist(room) {
    this.store?.save(room.code, room);
  }

  #drop(code) {
    this.rooms.delete(code);
    this.store?.remove(code);
  }

  /** Враќа соби од диск по рестарт на серверот. Сите играчи се водат како исклучени. */
  restore(savedRooms) {
    const t = this.now();
    for (const room of savedRooms) {
      for (const p of room.players) {
        p.connected = false;
        p.disconnectedAt = t;
      }
      room.lastActivityAt = t;
      // соби зачувани пред Фаза 2 ги немаат овие поставки
      room.settings.letterSet ??= DEFAULTS.letterSet;
      room.settings.letterLevel ??= DEFAULTS.letterLevel;
      this.rooms.set(room.code, room);
    }
  }

  // ---------- Помошни ----------

  #getRoom(code) {
    const room = this.rooms.get(typeof code === 'string' ? code.trim().toUpperCase() : '');
    if (!room) throw new GameError('ROOM_NOT_FOUND');
    return room;
  }

  #newPlayer(room, name, avatar) {
    const token = randomBytes(24).toString('base64url');
    const base = cleanText(name, LIMITS.NAME_MAX) || 'Player';
    const player = {
      id: randomBytes(6).toString('hex'),
      name: uniqueName(room.players, base),
      avatar: normalizeAvatar(avatar),
      tokenHash: sha256(token), // чуваме само хеш, никогаш самиот токен
      connected: true,
      disconnectedAt: null,
      joinedAt: this.now(),
      score: 0,
    };
    return { player, token };
  }

  #pickNewHost(room) {
    const next = room.players.find((p) => p.connected) ?? room.players[0];
    room.hostId = next ? next.id : null;
  }

  #touch(room) {
    room.lastActivityAt = this.now();
  }

  /** Што смее да види клиентот. Без токени. */
  publicView(room) {
    return {
      code: room.code,
      hostId: room.hostId,
      isPublic: room.isPublic,
      status: room.status,
      maxPlayers: LIMITS.MAX_PLAYERS,
      settings: structuredClone(room.settings),
      players: room.players.map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        connected: p.connected,
        score: p.score,
      })),
      game: game.gameView(room, this.now()), // без туѓи одговори за време на рунда
    };
  }

  getRoom(code) {
    return this.rooms.get(code) ?? null;
  }

  // ---------- Дејства ----------

  createRoom({ name, avatar, isPublic = false } = {}) {
    if (typeof isPublic !== 'boolean') throw new GameError('BAD_INPUT', 'isPublic must be boolean');
    let code;
    do code = randomCode();
    while (this.rooms.has(code));

    const t = this.now();
    const room = {
      code,
      hostId: null,
      isPublic,
      status: 'lobby',
      settings: {
        categories: DEFAULT_CATEGORY_IDS.map((id) => ({ id })),
        rounds: DEFAULTS.rounds,
        roundSeconds: DEFAULTS.roundSeconds,
        letterSet: DEFAULTS.letterSet,
        letterLevel: DEFAULTS.letterLevel,
      },
      players: [],
      createdAt: t,
      lastActivityAt: t,
    };
    const { player, token } = this.#newPlayer(room, name, avatar);
    room.players.push(player);
    room.hostId = player.id;
    this.rooms.set(code, room);
    this.#persist(room);
    return { room, player, token };
  }

  joinRoom({ code, name, avatar }) {
    const room = this.#getRoom(code);
    if (room.status !== 'lobby') throw new GameError('GAME_STARTED');
    if (room.players.length >= LIMITS.MAX_PLAYERS) throw new GameError('ROOM_FULL');
    const { player, token } = this.#newPlayer(room, name, avatar);
    room.players.push(player);
    this.#touch(room);
    this.#persist(room);
    return { room, player, token };
  }

  /** Повторно приклучување со токен (по прекин на интернет или затворен таб). */
  rejoin({ code, token }) {
    const room = this.#getRoom(code);
    if (typeof token !== 'string' || token.length === 0 || token.length > 200) {
      throw new GameError('BAD_TOKEN');
    }
    const hash = sha256(token);
    const player = room.players.find((p) => hashesEqual(p.tokenHash, hash));
    if (!player) throw new GameError('BAD_TOKEN');
    player.connected = true;
    player.disconnectedAt = null;
    this.#touch(room);
    this.#persist(room);
    return { room, player };
  }

  setConnected(code, playerId, connected) {
    const room = this.rooms.get(code);
    const player = room?.players.find((p) => p.id === playerId);
    if (!player) return null;
    player.connected = connected;
    player.disconnectedAt = connected ? null : this.now();
    this.#touch(room);
    this.#persist(room);
    return room;
  }

  /** Играчот самиот излегува. Враќа ја собата или null ако е избришана. */
  leave(code, playerId) {
    const room = this.rooms.get(code);
    if (!room) return null;
    room.players = room.players.filter((p) => p.id !== playerId);
    if (room.players.length === 0) {
      this.#drop(code);
      return null;
    }
    if (room.hostId === playerId) this.#pickNewHost(room);
    game.onPlayerLeft(room); // ако остане помалку од 2 играчи, играта завршува
    this.#touch(room);
    this.#persist(room);
    return room;
  }

  /** Само Host, само во лоби. Сè или ништо: ако нешто е невалидно, ништо не се менува. */
  updateSettings(code, playerId, patch) {
    const room = this.rooms.get(code);
    if (!room) throw new GameError('ROOM_NOT_FOUND');
    if (room.hostId !== playerId) throw new GameError('NOT_HOST');
    if (room.status !== 'lobby') throw new GameError('GAME_STARTED');
    for (const key of Object.keys(patch)) {
      if (!SETTING_KEYS.has(key)) throw new GameError('BAD_INPUT', `unknown setting: ${key}`);
    }
    const next = structuredClone(room.settings);
    let isPublic = room.isPublic;
    if (patch.rounds !== undefined) {
      next.rounds = intInRange(patch.rounds, LIMITS.ROUNDS_MIN, LIMITS.ROUNDS_MAX);
    }
    if (patch.roundSeconds !== undefined) {
      next.roundSeconds = intInRange(
        patch.roundSeconds,
        LIMITS.ROUND_SECONDS_MIN,
        LIMITS.ROUND_SECONDS_MAX,
      );
    }
    if (patch.categories !== undefined) {
      next.categories = buildCategories(patch.categories, room.settings.categories);
    }
    if (patch.letterSet !== undefined) {
      if (!isAlphabet(patch.letterSet)) throw new GameError('BAD_INPUT', 'letterSet');
      next.letterSet = patch.letterSet;
    }
    if (patch.letterLevel !== undefined) {
      if (!isLevel(patch.letterLevel)) throw new GameError('BAD_INPUT', 'letterLevel');
      next.letterLevel = patch.letterLevel;
    }
    if (patch.isPublic !== undefined) {
      if (typeof patch.isPublic !== 'boolean') throw new GameError('BAD_INPUT', 'isPublic');
      isPublic = patch.isPublic;
    }
    room.settings = next;
    room.isPublic = isPublic;
    this.#touch(room);
    this.#persist(room);
    return room;
  }

  // ---------- Игра (Фаза 2) ----------
  // Секое дејство: (1) ги извршува задоцнетите рокови, (2) го презема дејството,
  // (3) секогаш зачувува. Враќа {room, changed}: changed = другите треба нова состојба.

  #gameAction(code, fn) {
    const room = this.#getRoom(code);
    const ctx = { now: this.now(), timing: this.timing, random: this.random, validator: this.validator };
    try {
      const due = game.processDue(room, ctx);
      const changed = fn(room, ctx);
      this.#touch(room);
      return { room, changed: due || changed !== false };
    } finally {
      this.#persist(room);
    }
  }

  startGame(code, playerId) {
    return this.#gameAction(code, (room, ctx) => game.startGame(room, playerId, ctx));
  }

  submitAnswers(code, playerId, payload) {
    return this.#gameAction(code, (room, ctx) =>
      game.submitAnswers(room, playerId, payload ?? {}, ctx),
    );
  }

  stopRound(code, playerId, payload) {
    return this.#gameAction(code, (room, ctx) =>
      game.stopRound(room, playerId, payload ?? {}, ctx),
    );
  }

  nextRound(code, playerId) {
    return this.#gameAction(code, (room, ctx) => game.nextRound(room, playerId, ctx));
  }

  backToLobby(code, playerId) {
    return this.#gameAction(code, (room) => game.backToLobby(room, playerId));
  }

  /** Го извршува задоцнетиот рок (го вика тајмерот). */
  tick(code) {
    const room = this.rooms.get(code);
    if (!room?.game) return { room: room ?? null, changed: false };
    const ctx = { now: this.now(), timing: this.timing, random: this.random, validator: this.validator };
    const changed = game.processDue(room, ctx);
    if (changed) this.#persist(room);
    return { room, changed };
  }

  /** Кога е следниот рок на играта (ms) или null. */
  nextDeadline(code) {
    return this.rooms.get(code)?.game?.deadline?.at ?? null;
  }

  /** Личните одговори на играчот во рундата (само тој ги добива). */
  // ---------- Чет ----------

  /** Последни пораки (за нов/повторно приклучен играч). */
  chatFor(room) {
    return (room.chat ?? []).slice(-CHAT.KEEP);
  }

  /** Додава порака од играч во собата. Враќа јавна порака за праќање на сите. */
  sendChat(code, playerId, text) {
    const room = this.#getRoom(code);
    const player = room.players.find((p) => p.id === playerId);
    if (!player) throw new GameError('NOT_IN_ROOM');
    if (typeof text !== 'string') throw new GameError('BAD_INPUT', 'text must be string');
    const clean = cleanChatText(text);
    if (clean === null) throw new GameError('CHAT_TOO_LONG');
    if (clean === '') throw new GameError('BAD_INPUT', 'empty message');
    const t = this.now();
    const key = `${code}:${playerId}`;
    const last = this.chatLast.get(key);
    if (last !== undefined && t - last < CHAT.MIN_GAP_MS) throw new GameError('CHAT_TOO_FAST');
    this.chatLast.set(key, t);
    room.chatSeq = (room.chatSeq ?? 0) + 1;
    const msg = { id: room.chatSeq, playerId, name: player.name, text: clean, at: t };
    room.chat = [...(room.chat ?? []), msg].slice(-CHAT.KEEP);
    this.#touch(room);
    this.#persist(room);
    return msg;
  }

  mineFor(room, playerId) {
    return game.mineFor(room, playerId);
  }

  /** Листа на јавни соби: само лоби, има место и барем еден поврзан играч. */
  listPublic() {
    const out = [];
    for (const room of this.rooms.values()) {
      if (!room.isPublic || room.status !== 'lobby') continue;
      if (room.players.length >= LIMITS.MAX_PLAYERS) continue;
      if (!room.players.some((p) => p.connected)) continue;
      const host = room.players.find((p) => p.id === room.hostId);
      out.push({
        code: room.code,
        hostName: host?.name ?? '',
        playerCount: room.players.length,
        maxPlayers: LIMITS.MAX_PLAYERS,
        rounds: room.settings.rounds,
        roundSeconds: room.settings.roundSeconds,
        categoryCount: room.settings.categories.length,
      });
    }
    return out.sort((a, b) => b.playerCount - a.playerCount);
  }

  /**
   * Чистење (се вика периодично). Во лоби ги отстранува играчите исклучени
   * подолго од PLAYER_GRACE_MS и ги брише напуштените соби.
   * Враќа кои соби се променети, а кои избришани, за серверот да извести.
   */
  sweep() {
    const t = this.now();
    const changed = [];
    const removed = [];
    for (const room of [...this.rooms.values()]) {
      if (room.status === 'lobby') {
        const stale = room.players.filter(
          (p) => !p.connected && p.disconnectedAt !== null && t - p.disconnectedAt > LIMITS.PLAYER_GRACE_MS,
        );
        if (stale.length > 0) {
          const hostWasStale = stale.some((p) => p.id === room.hostId);
          room.players = room.players.filter((p) => !stale.includes(p));
          if (room.players.length === 0) {
            this.#drop(room.code);
            removed.push(room.code);
            continue;
          }
          if (hostWasStale) this.#pickNewHost(room);
          this.#persist(room);
          changed.push(room.code);
        }
      }
      if (
        this.rooms.has(room.code) &&
        !room.players.some((p) => p.connected) &&
        t - room.lastActivityAt > LIMITS.ROOM_IDLE_MS
      ) {
        this.#drop(room.code);
        removed.push(room.code);
      }
    }
    return { changed, removed };
  }
}

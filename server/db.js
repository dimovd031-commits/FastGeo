import { DatabaseSync } from 'node:sqlite';

/**
 * Зачувување на собите во SQLite (една датотека, без посебен сервер).
 * Цел: ако серверот се рестартира, собите и бодовите не се губат.
 *
 * Игрите се мали, па чуваме цела соба како JSON. Едноставно и доволно.
 */
export function openStore(path = 'fastgeo.sqlite') {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS rooms (
      code       TEXT PRIMARY KEY,
      data       TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `);
  const upsert = db.prepare(
    `INSERT INTO rooms (code, data, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(code) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
  );
  const del = db.prepare('DELETE FROM rooms WHERE code = ?');
  const all = db.prepare('SELECT data FROM rooms');

  return {
    save(code, room) {
      upsert.run(code, JSON.stringify(room), Date.now());
    },
    remove(code) {
      del.run(code);
    },
    loadAll() {
      return all.all().map((row) => JSON.parse(row.data));
    },
    close() {
      db.close();
    },
  };
}

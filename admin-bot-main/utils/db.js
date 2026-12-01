// =============================================================
// utils/db.js — SQLite (node:sqlite) untuk penyimpanan percakapan
//
// - Tabel conversation_history : riwayat pesan per grup/pengirim.
// - Cleanup data lama (retention) + prunig insiden sementara.
// =============================================================

const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const { normalizeText } = require('./securityText');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'security_bot.db');

const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS conversation_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id TEXT NOT NULL,
    sender_id TEXT NOT NULL,
    sender_name TEXT,
    text TEXT NOT NULL,
    forwarded INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_conversation_group_time ON conversation_history (group_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_conversation_sender_time ON conversation_history (sender_id, created_at);
  CREATE TABLE IF NOT EXISTS incidents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp_ms INTEGER NOT NULL,
    category TEXT NOT NULL,
    severity TEXT NOT NULL,
    score REAL,
    confidence REAL,
    source TEXT,
    action TEXT,
    group_id TEXT,
    group_name TEXT,
    sender_id TEXT,
    sender_name TEXT,
    indicators TEXT,
    text TEXT,
    warning_count INTEGER DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_incidents_time ON incidents (timestamp_ms);
`);

// Retention data percakapan (ms). Default: 7 hari.
const CONVERSATION_RETENTION_MS = Number(process.env.CONVERSATION_RETENTION_MS || 7 * 24 * 60 * 60 * 1000);
// Batas jumlah insiden yang disimpan.
const INCIDENTS_MAX = Number(process.env.INCIDENTS_MAX || 500);

function insertConversation(context, text) {
  db.prepare(
    `INSERT INTO conversation_history (group_id, sender_id, sender_name, text, forwarded, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    context.groupId || 'unknown',
    context.senderId || 'unknown',
    context.senderName || context.senderId || 'unknown',
    normalizeText(text).slice(0, 300),
    context.message && (context.message.isForwarded || context.message.forwardingScore >= 3) ? 1 : 0,
    Date.now()
  );
  pruneConversationHistory(CONVERSATION_RETENTION_MS);
}

function getSenderHistory({ groupId, senderId, excludeText, limit, since }) {
  if (!groupId || !senderId) return [];
  return db
    .prepare(
      `SELECT sender_id AS senderId, sender_name AS senderName, text, forwarded, created_at AS timestampMs
       FROM conversation_history
       WHERE group_id = ? AND sender_id = ? AND text <> ? AND created_at <= ?
         AND created_at >= ?
       ORDER BY created_at ASC, id ASC
       LIMIT ?`
    )
    .all(groupId, senderId, excludeText || '', Date.now(), since ?? 0, limit)
    .map((row) => ({ ...row, forwarded: !!row.forwarded }));
}

function getGroupRecent({ groupId, limit, since }) {
  if (!groupId) return [];
  return db
    .prepare(
      `SELECT sender_id AS senderId, sender_name AS senderName, text, forwarded, created_at AS timestampMs
       FROM conversation_history
       WHERE group_id = ? AND created_at <= ? AND created_at >= ?
       ORDER BY created_at DESC, id DESC
       LIMIT ?`
    )
    .all(groupId, Date.now(), since ?? 0, limit)
    .map((row) => ({ ...row, forwarded: !!row.forwarded }));
}

/**
 * Cleanup data percakapan lama (retention).
 */
function pruneConversationHistory(retentionMs = CONVERSATION_RETENTION_MS) {
  const cutoff = Date.now() - retentionMs;
  db.prepare(`DELETE FROM conversation_history WHERE created_at < ?`).run(cutoff);
}

/**
 * Cleanup insiden lama — pertahankan hanya INCIDENTS_MAX terbaru.
 */
function pruneIncidents() {
  db.prepare(
    `DELETE FROM incidents WHERE id NOT IN (SELECT id FROM incidents ORDER BY timestamp_ms DESC LIMIT ?)`
  ).run(INCIDENTS_MAX);
}

module.exports = {
  db,
  insertConversation,
  getSenderHistory,
  getGroupRecent,
  pruneConversationHistory,
  pruneIncidents,
  CONVERSATION_RETENTION_MS,
  INCIDENTS_MAX,
};

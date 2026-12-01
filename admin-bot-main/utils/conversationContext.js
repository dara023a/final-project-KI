// =============================================================
// utils/conversationContext.js — Deteksi alur percakapan spam/phishing
//
// Menyimpan riwayat pesan terakhir per grup + per pengirim (SQLite),
// lalu menganalisis apakah pesan dengan indikasi ancaman sebenarnya
// merupakan bagian dari alur percakapan spam/phishing bertahap
// (mis. phishing → instruksi verifikasi → spread link) atau hanya
// indikasi sepihak dari obrolan normal / false positive.
// =============================================================

const { normalizeText, extractUrls, unique, clamp01 } = require('./securityText');
const {
  insertConversation,
  getSenderHistory,
  getGroupRecent,
  pruneConversationHistory,
} = require('./db');

const MAX_GROUP_HISTORY = 30;
const MAX_SENDER_HISTORY = 20;
const HISTORY_WINDOW_MS = 30 * 60 * 1000;

const PHISHING_HISTORY_RE = /\b(verifikasi|login|akun|diblokir|klaim|hadiah|bit\.ly|tinyurl|s\.id|cutt\.ly|rb\.gy|http|password|otp|pin|rekening|transfer|dana|dompet|wallet|pembayaran|reset|paket|tagihan)\b/i;
const ACTION_RE = /\b(otp|password|sandi|pin|transfer|kirim|kode verifikasi|link|verifikasi|rekening|saldo|akun|diblokir|klaim|hadiah|judi|slot|pinjol|bonus|cashback|giveaway)\b/i;

function recordContext(context, text) {
  insertConversation(context, text);
}

function getGroupMessages(groupId, now = Date.now()) {
  return getGroupRecent({ groupId, limit: MAX_GROUP_HISTORY, since: now - HISTORY_WINDOW_MS });
}

function getSenderMessages(groupId, senderId, currentNormalized, now = Date.now()) {
  return getSenderHistory({
    groupId,
    senderId,
    excludeText: currentNormalized,
    limit: MAX_SENDER_HISTORY,
    since: now - HISTORY_WINDOW_MS,
  });
}

/**
 * Analisis alur percakapan: apakah pesan dengan indikasi ancaman
 * merupakan lanjutan dari serangan spam/phishing yang sudah berjalan?
 */
function analyzeConversationFlow(text, context = {}) {
  const normalized = normalizeText(text);
  const urls = extractUrls(text);
  const now = Date.now();
  const groupId = context.groupId || 'unknown';
  const senderId = context.senderId || null;

  const groupMessages = getGroupMessages(groupId, now);
  const senderMessages = getSenderMessages(groupId, senderId, normalized, now);
  const senderTexts = senderMessages.map((m) => m.text);
  const senderUrls = [...new Set(senderTexts.flatMap((t) => extractUrls(t)))];
  const sharedUrls = urls.filter((u) => senderUrls.includes(u));

  const indicators = [];
  let spamFlowScore = 0;

  // Riwayat phishing/akun pada pengirim → pesan saat ini bisa jadi lanjutan serangan.
  const prevPhishing = senderMessages.filter((m) => PHISHING_HISTORY_RE.test(m.text));
  if (prevPhishing.length > 0) {
    spamFlowScore += Math.min(0.5, 0.15 + prevPhishing.length * 0.15);
    indicators.push(`Riwayat phishing pengirim (${prevPhishing.length} pesan sebelumnya)`);
  }

  // Link yang sama berulang → pola serangan / chain spam.
  if (sharedUrls.length > 0) {
    spamFlowScore += 0.3;
    indicators.push(`Link spam/berulang terdeteksi: ${sharedUrls[0]}`);
  }

  // Escalasi: ada permintaan verifikasi/akun sebelumnya + tindakan sekarang.
  const prevActions = senderMessages.filter((m) => ACTION_RE.test(m.text));
  const currentAction = ACTION_RE.test(normalized);
  if (prevActions.length > 0 && currentAction) {
    spamFlowScore += 0.2;
    indicators.push('Escalasi tindakan verifikasi/transfer terdeteksi');
  }

  const confidence = Math.min(1, spamFlowScore);
  const isSpamFlow = confidence >= 0.5;

  return {
    isSpamFlow,
    spamFlowScore: Math.round(confidence * 100) / 100,
    confidence: Math.round(confidence * 100) / 100,
    indicators,
    senderHistory: senderTexts,
    groupContext: groupMessages.map((m) => ({
      senderId: m.senderId,
      senderName: m.senderName,
      text: m.text,
      forwarded: m.forwarded,
      timestampMs: m.timestampMs,
    })),
  };
}

module.exports = {
  recordContext,
  analyzeConversationFlow,
  getGroupMessages,
  getSenderMessages,
  pruneConversationHistory,
};

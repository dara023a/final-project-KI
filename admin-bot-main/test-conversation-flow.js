// =============================================================
// test-conversation-flow.js — Pengujian skenario alur percakapan
// (SQLite + threat pipeline)
// Jalankan: node test-conversation-flow.js
// =============================================================

require('dotenv').config({ path: './.env' });

if (!process.env.SECURITY_MODE) process.env.SECURITY_MODE = 'rules';

const { analyzeConversationFlow, recordContext } = require('./utils/conversationContext');
const { analyzeMessage } = require('./utils/threatAnalyzer');
const { db } = require('./utils/db');

let passed = 0;
let failed = 0;

function check(label, condition) {
  if (condition) {
    passed++;
    console.log(`   ✅ PASS : ${label}`);
  } else {
    failed++;
    console.log(`   ❌ FAIL : ${label}`);
  }
}

function ctx(groupId, senderId, senderName) {
  return { groupId, senderId, senderName, message: {}, chat: {} };
}

async function main() {
  // Bersihkan riwayat percakapan sebelum menguji (data uji dari run sebelumnya).
  db.prepare('DELETE FROM conversation_history').run();

  console.log('🧪 Testing Conversation Flow — Semua Skenario...\n');

  // ── Skenario 1: Serangan phishing bertahap ──
  console.log('🎣 Skenario 1: Serangan phishing bertahap (phishing → instruksi → escalation)');
  const g1 = 'test-phish-flow@g.us';
  const s1 = 'phish-attacker@c.us';

  const r1 = await analyzeMessage('Akun BCA diblokir, verifikasi login di http://192.168.1.10/login', ctx(g1, s1, 'PhishAttacker'));
  check('S1. Pesan pertama phishing terdeteksi threat', r1.is_threat === true);

  const r2 = await analyzeMessage('Kirim kode OTP ke https://bit.ly/def', ctx(g1, s1, 'PhishAttacker'));
  check('S1. Pesan kedua (instruksi verifikasi) ditegakkan threat', r2.is_threat === true);
  check('S1. Flow phishing terdeteksi (isSpamFlow = true)', r2.flow?.isSpamFlow === true);

  const r3 = await analyzeMessage('Sudah transfer dana, boleh cek rekening?', ctx(g1, s1, 'PhishAttacker'));
  check('S1. Pesan ketiga (escalation) ditegakkan threat', r3.is_threat === true);
  check('S1. Flow phishing lanjut terdeteksi (isSpamFlow = true)', r3.flow?.isSpamFlow === true);

  // ── Skenario 2: Spam promo + link berulang ──
  console.log('\n📢 Skenario 2: Spam promo dengan link berulang');
  const g2 = 'test-spam-flow@g.us';
  const s2 = 'promo-sender@c.us';

  const p1 = await analyzeMessage('Promo kuota murah, order di http://bit.ly/promo1', ctx(g2, s2, 'PromoSender'));
  const p2 = await analyzeMessage('Cek promo ini juga http://bit.ly/promo1', ctx(g2, s2, 'PromoSender'));
  check('S2. Pesan promo pertama diproses', typeof p1.score === 'number');
  check('S2. Pesan promo kedua masuk alur spam (link berulang)', p2.flow?.isSpamFlow === true);
  check('S2. Pesan promo kedua ditegakkan threat', p2.is_threat === true);

  // ── Skenario 3: Social engineering bertahap ──
  console.log('\n🎭 Skenario 3: Social engineering bertahap (admin → bank → OTP/PIN)');
  const g3 = 'test-se-flow@g.us';
  const s3 = 'se-attacker@c.us';

  const se1 = await analyzeMessage('Ini admin grup, kirim kode OTP yang baru masuk ke nomor Anda', ctx(g3, s3, 'SEAttacker'));
  check('S3. Permintaan OTP awal terdeteksi threat', se1.is_threat === true);

  const se2 = await analyzeMessage('Saya dari bank BRI, sebutkan PIN dan OTP Anda sekarang', ctx(g3, s3, 'SEAttacker'));
  check('S3. Escalasi impersonasi/OTP terdeteksi alur spam', se2.flow?.isSpamFlow === true);

  // ── Skenario 4: Pesan phishing tunggal (tanpa alur) ──
  console.log('\n🎣 Skenario 4: Phishing tunggal tanpa konteks alur');
  const g4 = 'test-single@g.us';
  const s4 = 'single-sender@c.us';
  const single = await analyzeMessage('Akun BCA diblokir, verifikasi login di http://192.168.1.10/login', ctx(g4, s4, 'SingleSender'));
  check('S4. Phishing tunggal terdeteksi threat', single.is_threat === true);
  check('S4. Tanpa riwayat → flow.isSpamFlow = false', single.flow?.isSpamFlow === false);

  // ── Skenario 5: Obrolan normal ──
  console.log('\n✅ Skenario 5: Obrolan normal (bukan spam)');
  const g5 = 'test-normal@g.us';
  const s5 = 'warga-biasa@c.us';
  const normal = await analyzeMessage('Besok kuliah jam 8 di ruang A101, jangan lupa bawa laptop', ctx(g5, s5, 'WargaBiasa'));
  check('S5. Obrolan normal ditolak sebagai threat', normal.is_threat === false);

  console.log(`\n📊 Hasil: ${passed} PASS / ${failed} FAIL`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('❌ Test error:', err);
  process.exitCode = 1;
});

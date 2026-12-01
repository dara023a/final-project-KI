// Jalankan dari folder utama repo:
//   node evaluasi/prediksi_pipeline.js <ml|rules|hybrid> <data.csv> <hasil.csv>
const fs = require('fs'), path = require('path'), os = require('os');
const [mode, input, output] = process.argv.slice(2);
if (!output) { console.error('Argumen: <mode> <data.csv> <hasil.csv>'); process.exit(1); }
process.env.SECURITY_MODE = mode;
// Database sementara agar data bot asli tidak tersentuh
process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'eval-')), 'eval.db');
const bot = path.join(__dirname, '..', 'utils');
const { analyzeMessage, recordMessage } = require(path.join(bot, 'threatAnalyzer'));
const { checkHealth, getMLCounters } = require(path.join(bot, 'mlClient'));
const { db } = require(path.join(bot, 'db'));

function parseCSV(s) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some(Boolean));
}
const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;

(async () => {
  if (mode !== 'rules') {
    const h = await checkHealth();
    if (!h || h.status !== 'ok') throw new Error('ML service belum jalan (python ml_service.py)');
  }
  const [head, ...rows] = parseCSV(fs.readFileSync(input, 'utf8').replace(/^﻿/, ''));
  const ti = head.indexOf('text'), li = head.indexOf('label');
  const out = ['text,aktual,prediksi,tingkat,skor,sumber'];
  for (let i = 0; i < rows.length; i++) {
    db.exec('DELETE FROM conversation_history'); // tiap pesan diuji terpisah
    const text = rows[i][ti].trim();
    const ctx = { groupId: `eval${i}@g.us`, senderId: `u${i}@c.us`, text };
    recordMessage(ctx);
    const r = await analyzeMessage(text, ctx);
    out.push([esc(text), rows[i][li], r.category, r.is_threat ? r.severity : '-', r.score, r.source].join(','));
  }
  if (getMLCounters().errors) throw new Error('Ada panggilan ML yang gagal; ulangi evaluasi');
  fs.writeFileSync(output, out.join('\n') + '\n');
  console.log(`${rows.length} pesan -> ${output}`);
})().catch((e) => { console.error(e.message); process.exit(1); });

#!/usr/bin/env node
/**
 * fill_empty.js — isi field KOSONG di cards.json / cards_jp.json dari data API (cache hasil audit_fill.js).
 *
 * DRY-RUN secara default. Aturan tetap:
 *   - hanya mengisi field yang KOSONG; tidak pernah menimpa nilai yang sudah ada, tidak menghapus apa pun
 *   - field yang ditangani: trigger (EN & JP) dan races (EN saja; daftar API JP tidak memuat tribe)
 *   - TIDAK menyentuh nations, clan, grade (API menaruh nama nation di clan; sisanya terlalu sedikit)
 *   - format file (indentasi, CRLF/LF, newline akhir) dipertahankan
 *   - hasil tulis diverifikasi (semua kartu identik kecuali isian yang direncanakan) sebelum
 *     menggantikan file asli; file asli disalin dulu ke <file>.bak
 *   - tidak ada request jaringan
 *
 * Alias trigger (EN): "治" (salah ketik di situs, = heal) dibaca sebagai "Heal".
 * Nilai "P" TIDAK dialiaskan: muncul di kartu grade 3 bertanda Persona Ride, bukan trigger.
 *
 * Pakai:
 *   node tools/fill_empty.js en                  # dry-run
 *   node tools/fill_empty.js en --write          # tulis
 *   node tools/fill_empty.js jp --stand          # dry-run termasuk trigger Stand
 *
 * Opsi:
 *   --write    tulis ke file (tanpa ini hanya laporan)
 *   --stand    ikut mengisi trigger "Stand" (EN) / "スタンドトリガー" (JP)
 *   --orders   (EN) races juga untuk kartu BUKAN unit (Order, Token, Others) — isinya umumnya "World"
 *   --collab   (EN) races juga untuk kartu kolaborasi (nation di luar 11 nation standar)
 */
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const REGION = (process.argv[2] || "").toLowerCase();
const argv = process.argv.slice(3);
if (REGION !== "en" && REGION !== "jp") {
  console.error("Pakai: node tools/fill_empty.js en|jp [--write] [--stand] [--orders] [--collab]");
  process.exit(2);
}
const FLAGS = {
  write: argv.includes("--write"),
  stand: argv.includes("--stand"),
  orders: argv.includes("--orders"),
  collab: argv.includes("--collab"),
};

const CFG = REGION === "en"
  ? {
      db: "cards.json", key: "enCardNo",
      keyOf: (no) => String(no).replace(/_\d+$/, ""),
      unitTypes: new Set(["Normal Unit", "G Unit"]),
      stand: "Stand",
      standardNations: new Set([
        "Dragon Empire", "Dark States", "Brandt Gate", "Keter Sanctuary", "Stoicheia", "Lyrical Monasterio",
        "United Sanctuary", "Magallanica", "Dark Zone", "Star Gate", "Zoo", "Cray Elemental", "Royal Paladin",
      ]),
      hasRaces: true,
    }
  : {
      db: "cards_jp.json", key: "jpCardNo",
      keyOf: (no) => String(no).replace(/\s+/g, "").replace(/_\d+$/, ""),
      unitTypes: new Set(["ノーマルユニット", "Gユニット"]),
      stand: "スタンドトリガー",
      standardNations: new Set(),
      hasRaces: false,
    };

// ── Normalisasi ──────────────────────────────────────────────────────────────
const { clean, canHaveTrigger } = require("./common");
const EN_TRIGGERS = ["Critical", "Draw", "Heal", "Front", "Over", "Stand", "Sentinel"];
// Nilai mentah yang diketahui salah ketik di API (hanya EN)
const TRIGGER_ALIASES = REGION === "en" ? { "\u6cbb": "Heal" } : {};
function normTrigger(raw) {
  const s = clean(raw);
  if (!s) return null;
  if (TRIGGER_ALIASES[s]) return TRIGGER_ALIASES[s];
  if (REGION === "jp") return s.replace(/[＋+].*$/, "").trim() || null;
  return EN_TRIGGERS.find((t) => s.toLowerCase().startsWith(t.toLowerCase())) || s;
}

const bump = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
const top = (arr, n = 10) => {
  const m = {};
  for (const v of arr) bump(m, v);
  return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, c]) => `${k}×${c}`).join("  ") || "-";
};
const head = (t) => console.log(`\n══ ${t}`);
const canon = (v) => {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === "object") { const o = {}; for (const k of Object.keys(v).sort()) o[k] = canon(v[k]); return o; }
  return v;
};
const eq = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

// ── Cache hasil audit ────────────────────────────────────────────────────────
const cachePath = path.join(root, "cache", `audit_${REGION}_list.json`);
if (!fs.existsSync(cachePath)) {
  console.error(`Cache ${path.relative(root, cachePath)} tidak ada. Jalankan dulu: node tools/audit_fill.js ${REGION}`);
  process.exit(1);
}
const cache = JSON.parse(fs.readFileSync(cachePath, "utf-8"));
if (cache.savedAt) {
  const hours = (Date.now() - new Date(cache.savedAt).getTime()) / 3600000;
  console.log(`Cache diambil ${cache.savedAt} (${Math.round(hours)} jam lalu)`);
  if (hours > 72) console.warn("  ⚠️  Cache lebih dari 3 hari; jalankan ulang audit_fill.js dengan --refresh sebelum menulis.");
}

// Indeks data API; nomor yang muncul di >1 expansion dengan nilai berbeda dianggap ambigu (dilewati)
const idx = new Map();
const ambiguous = new Set();
for (const s of Object.values(cache.done).flat()) {
  const k = CFG.keyOf(s.n);
  const prev = idx.get(k);
  if (!prev) { idx.set(k, s); continue; }
  if (!eq([prev.t, prev.r, prev.a, prev.b, prev.c], [s.t, s.r, s.a, s.b, s.c])) ambiguous.add(k);
}

// ── Baca DB (format dicatat) ─────────────────────────────────────────────────
const dbPath = path.join(root, CFG.db);
const raw = fs.readFileSync(dbPath, "utf-8");
const bom = raw.charCodeAt(0) === 0xfeff;
const text = bom ? raw.slice(1) : raw;
const cards = JSON.parse(text);
if (!Array.isArray(cards)) { console.error(`${CFG.db} bukan array`); process.exit(1); }
const format = {
  pretty: /^\[\s*\r?\n/.test(text),
  eol: text.includes("\r\n") ? "\r\n" : "\n",
  trailingNewline: /\n\s*$/.test(text),
  bom,
  lines: text.split("\n").length,
};
console.log(
  `Loaded ${cards.length} kartu dari ${CFG.db} ` +
  `(format: ${format.pretty ? "indentasi 2 spasi" : "satu baris"}, ${format.eol === "\r\n" ? "CRLF" : "LF"})` +
  `${FLAGS.write ? "" : " [DRY-RUN]"}`
);

// ── Rencana ──────────────────────────────────────────────────────────────────
const allowedTriggers = new Set(cards.map((c) => c.trigger).filter(Boolean));
if (FLAGS.stand) allowedTriggers.add(CFG.stand);
const dbRaces = new Set(cards.flatMap((c) => c.races || []));

const st = {
  trigger: { fill: 0, nonUnit: 0, grade: 0, stand: 0, unknown: 0, ambiguous: 0 },
  races: { fill: 0, nonUnit: 0, collab: 0, dup: 0, ambiguous: 0 },
};
const unknownTrig = {};
const newRaces = {};
const plan = []; // { i, field, to }
const skippedByGrade = []; // trigger API di kartu grade 1+ (jenis kartu tidak diketahui dari DB)

for (let i = 0; i < cards.length; i++) {
  const c = cards[i];
  const k = CFG.keyOf(c[CFG.key]);
  const s = idx.get(k);
  if (!s) continue;
  const amb = ambiguous.has(k);
  const isUnit = CFG.unitTypes.has(c.unitType);

  // trigger
  if (!c.trigger) {
    const t = normTrigger(s.r);
    if (t) {
      if (amb) st.trigger.ambiguous++;
      else if (!isUnit) st.trigger.nonUnit++;
      // Bug A: API juga menaruh teks gift unit grade 1+ di card_trigger. DB tidak menyimpan
      // "Trigger Unit" (dipetakan ke Normal Unit), jadi trigger grade 1+ tidak diisi otomatis:
      // cek manual (Trigger Unit grade 3 yang sah memang ada, lihat Bug C).
      else if (!canHaveTrigger(c.grade, null, t)) { st.trigger.grade++; skippedByGrade.push(`${c[CFG.key]} (grade ${c.grade}, API: ${t})`); }
      else if (t === CFG.stand && !FLAGS.stand) st.trigger.stand++;
      else if (!allowedTriggers.has(t)) { st.trigger.unknown++; bump(unknownTrig, t); }
      else { st.trigger.fill++; plan.push({ i, field: "trigger", to: t }); }
    }
  }

  // races (hanya EN; daftar JP tidak memuat tribe)
  if (CFG.hasRaces && (!c.races || c.races.length === 0)) {
    const v = clean(s.t);
    if (v) {
      const nations = c.nations || [];
      const collab = nations.some((n) => !CFG.standardNations.has(n));
      if (amb) st.races.ambiguous++;
      else if (!isUnit && !FLAGS.orders) st.races.nonUnit++;
      else if (collab && !FLAGS.collab) st.races.collab++;
      else if ((c.clan || []).includes(v) || nations.includes(v)) st.races.dup++;
      else {
        st.races.fill++;
        plan.push({ i, field: "races", to: v });
        if (!dbRaces.has(v)) bump(newRaces, v);
      }
    }
  }
}

// ── Laporan ──────────────────────────────────────────────────────────────────
head(`Rencana pengisian ${REGION.toUpperCase()} (${plan.length} isian di ${new Set(plan.map((p) => p.i)).size} kartu)`);
const T = st.trigger;
console.log(`  trigger: diisi ${T.fill} | dilewati: bukan unit ${T.nonUnit}, grade bukan 0 ${T.grade}, Stand ${FLAGS.stand ? "(ikut diisi)" : T.stand + " (tanpa --stand)"}, nilai tak dikenal ${T.unknown}, ambigu ${T.ambiguous}`);
if (CFG.hasRaces) {
  const R = st.races;
  console.log(`  races  : diisi ${R.fill} | dilewati: bukan unit ${R.nonUnit}${FLAGS.orders ? " (diisi, --orders)" : ""}, kolaborasi ${R.collab}${FLAGS.collab ? " (diisi, --collab)" : ""}, sama dengan clan/nation lokal ${R.dup}, ambigu ${R.ambiguous}`);
} else {
  console.log("  races  : tidak diproses (daftar API JP tidak memuat tribe)");
}

const trigPlan = plan.filter((p) => p.field === "trigger");
const racePlan = plan.filter((p) => p.field === "races");
if (trigPlan.length) {
  console.log(`\n  trigger yang akan diisi : ${top(trigPlan.map((p) => p.to), 8)}`);
  console.log(`  per setCode (trigger)   : ${top(trigPlan.map((p) => cards[p.i].setCode), 10)}`);
}
if (skippedByGrade.length) console.log(`  trigger grade 1+ dilewati (cek manual): ${skippedByGrade.slice(0, 20).join(" | ")}${skippedByGrade.length > 20 ? ` ... +${skippedByGrade.length - 20}` : ""}`);
if (Object.keys(unknownTrig).length) console.log(`  nilai trigger tak dikenal (dilewati): ${JSON.stringify(unknownTrig)}`);
if (racePlan.length) {
  console.log(`\n  races yang akan diisi   : ${top(racePlan.map((p) => p.to), 10)}`);
  console.log(`  per setCode (races)     : ${top(racePlan.map((p) => cards[p.i].setCode), 10)}`);
  console.log(`  per unitType (races)    : ${top(racePlan.map((p) => cards[p.i].unitType || "(null)"), 6)}`);
}
const nr = Object.entries(newRaces).sort((a, b) => b[1] - a[1]);
if (nr.length) console.log(`  ⚠️  nilai races yang BELUM ada di DB: ${nr.slice(0, 15).map(([k, n]) => `${k}×${n}`).join("  ")}`);

console.log("\n  contoh:");
for (const p of plan.slice(0, 14)) {
  const c = cards[p.i];
  console.log(`    ${String(c[CFG.key]).padEnd(20)} ${p.field.padEnd(8)} ${JSON.stringify(c[p.field])} → ${JSON.stringify(p.to)}`);
}

if (!FLAGS.write) {
  console.log(`\n(dry-run) Tidak ada yang ditulis. Tambahkan --write untuk menyimpan.`);
  process.exit(0);
}
if (!plan.length) {
  console.log("\nTidak ada yang perlu ditulis.");
  process.exit(0);
}

// ── Tulis (diverifikasi sebelum menggantikan file asli) ──────────────────────
const snapshot = JSON.parse(text); // salinan murni untuk verifikasi
const patches = new Map();
for (const p of plan) {
  const v = p.field === "races" ? [p.to] : p.to;
  if (!patches.has(p.i)) patches.set(p.i, {});
  patches.get(p.i)[p.field] = v;
  cards[p.i][p.field] = v;
}

let out = JSON.stringify(cards, null, format.pretty ? 2 : 0);
if (format.eol === "\r\n") out = out.replace(/\n/g, "\r\n");
if (format.trailingNewline) out += format.eol;
if (format.bom) out = "\ufeff" + out;
if (format.lines > 1000 && out.split("\n").length < format.lines * 0.9) {
  console.error("Menolak menulis: format keluaran berbeda dari file asli. Tidak ada yang ditulis.");
  process.exit(1);
}

const tmp = dbPath + ".tmp";
fs.writeFileSync(tmp, out);
const back = JSON.parse(fs.readFileSync(tmp, "utf-8").replace(/^\uFEFF/, ""));
let bad = 0;
if (back.length !== snapshot.length) bad = 1e9;
else {
  for (let i = 0; i < snapshot.length; i++) {
    const expected = { ...snapshot[i], ...(patches.get(i) || {}) };
    if (!eq(expected, back[i])) { bad++; if (bad <= 3) console.error(`  ✗ kartu ke-${i} (${snapshot[i][CFG.key]}) tidak sesuai rencana`); }
  }
}
if (bad) {
  fs.unlinkSync(tmp);
  console.error(`Verifikasi GAGAL (${bad} kartu tidak sesuai). File asli tidak diubah.`);
  process.exit(1);
}
fs.copyFileSync(dbPath, dbPath + ".bak");
fs.renameSync(tmp, dbPath);
console.log(`\n✅ Ditulis: ${plan.length} isian di ${patches.size} kartu. Semua kartu lain identik. Backup: ${CFG.db}.bak`);
// Verifikasi SEMANTIK update: bandingkan isi file di git dengan file di folder kerja.
// Tidak peduli format / line ending, hanya isi data. HANYA MEMBACA, tidak menulis apa pun.
//
// Pakai:  node tools/verify_update.js [file=cards.json] [ref=HEAD]
//   ref = HEAD | INDEX (versi yang di-stage; yang dipakai `git diff`) | origin/main | hash commit | nama branch
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const file = process.argv[2] || "cards.json";
const ref = process.argv[3] || "HEAD";
const root = path.join(__dirname, "..");

const stripBom = (s) => (s.charCodeAt(0) === 0xfeff ? s.slice(1) : s);

// Bentuk kanonik (kunci diurut) supaya urutan kunci tidak dianggap beda
function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === "object") {
    const o = {};
    for (const k of Object.keys(v).sort()) o[k] = canon(v[k]);
    return o;
  }
  return v;
}
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

function describe(label, text) {
  const crlf = (text.match(/\r\n/g) || []).length;
  const lf = (text.match(/\n/g) || []).length;
  console.log(`  ${label}: ${text.length} karakter | ${lf} baris | CRLF: ${crlf}`);
  console.log(`     awal file : ${JSON.stringify(text.slice(0, 100))}`);
  console.log(`     akhir file: ${JSON.stringify(text.slice(-50))}`);
}

// ── Ambil versi lama dari git ────────────────────────────────────────────────
const spec = ref.toUpperCase() === "INDEX" ? `:${file}` : `${ref}:${file}`;
let oldText;
try {
  oldText = execFileSync("git", ["show", spec], { cwd: root, maxBuffer: 512 * 1024 * 1024, encoding: "utf-8" });
} catch (e) {
  console.error(`Gagal membaca "${spec}" dari git:`, e.message);
  process.exit(2);
}
const newText = fs.readFileSync(path.join(root, file), "utf-8");

console.log(`\n══ Format file (${file}) — pembanding: ${ref}`);
describe("pembanding", oldText);
describe("folder kerja", newText);

const oldCards = JSON.parse(stripBom(oldText));
const newCards = JSON.parse(stripBom(newText));

// Kunci kartu: EN memakai enCardNo, JP memakai jpCardNo
const keyField = ["enCardNo", "jpCardNo"].find((k) => oldCards[0] && oldCards[0][k] !== undefined) || "enCardNo";
const keyOf = (c) => c[keyField];
const isEN = keyField === "enCardNo";
console.log(`\n(kunci kartu: ${keyField})`);

function dupes(cards) {
  const seen = new Set(), d = [];
  for (const c of cards) { const k = keyOf(c); if (seen.has(k)) d.push(k); seen.add(k); }
  return d;
}

const oldMap = new Map(oldCards.map((c) => [keyOf(c), c]));
const newMap = new Map(newCards.map((c) => [keyOf(c), c]));

const missing = [], changed = [];
for (const [no, oc] of oldMap) {
  const nc = newMap.get(no);
  if (!nc) missing.push(no);
  else if (!same(oc, nc)) changed.push(no);
}
const added = newCards.filter((c) => !oldMap.has(keyOf(c)));

// Urutan relatif kartu lama dipertahankan? (kartu baru boleh disisipkan di mana saja)
let j = 0;
for (const c of newCards) if (j < oldCards.length && keyOf(c) === keyOf(oldCards[j])) j++;
const relativeOrderKept = j === oldCards.length;
const prefixSame = oldCards.every((c, i) => newCards[i] && keyOf(newCards[i]) === keyOf(c));

const addedIdx = newCards.map((c, i) => (oldMap.has(keyOf(c)) ? -1 : i)).filter((i) => i >= 0);
const allAtEnd = added.length > 0 && addedIdx[0] >= newCards.length - added.length;

console.log("\n══ Perbandingan isi");
console.log(`  kartu pembanding : ${oldCards.length}`);
console.log(`  kartu sekarang   : ${newCards.length}`);
console.log(`  ditambahkan      : ${added.length}`);
console.log(`  HILANG           : ${missing.length}${missing.length ? "  ← " + missing.slice(0, 5).join(", ") : ""}`);
console.log(`  BERUBAH          : ${changed.length}${changed.length ? "  ← " + changed.slice(0, 5).join(", ") : ""}`);
console.log(`  duplikat (lama)  : ${dupes(oldCards).length} | duplikat (sekarang): ${dupes(newCards).length}`);
console.log(`  kartu lama persis di depan, urutan sama     : ${prefixSame ? "ya" : "TIDAK"}`);
console.log(`  urutan RELATIF kartu lama tetap             : ${relativeOrderKept ? "ya" : "TIDAK (urutan lama berubah → itu penyebab diff git membengkak)"}`);
if (added.length) {
  console.log(`  kartu baru semuanya di akhir file           : ${allAtEnd ? "ya" : "TIDAK"}${allAtEnd ? "" : ` (indeks pertama ${addedIdx[0]} dari ${newCards.length})`}`);
}

const bySet = {};
for (const c of added) bySet[c.setCode] = (bySet[c.setCode] || 0) + 1;
console.log("\n══ Kartu baru per set:", JSON.stringify(bySet));

// Kualitas kartu baru (hanya skema EN; skema JP memakai nilai bahasa Jepang)
if (isEN) {
  const NO_NATION_OK = new Set(["Normal Order", "Set Order", "Blitz Order", "Trigger Order", "Token", "Others", "Ride Deck Crest"]);
  const checks = {
    "unitType kosong": (c) => !c.unitType,
    "imageUrlEn kosong": (c) => !c.imageUrlEn,
    "name kosong": (c) => !c.name,
    "rarity kosong": (c) => !c.rarity,
    "unit tanpa nations": (c) => !NO_NATION_OK.has(c.unitType) && (!c.nations || c.nations.length === 0),
    "unit tanpa grade": (c) => !NO_NATION_OK.has(c.unitType) && c.grade === null,
  };
  console.log("\n══ Kualitas kartu baru");
  for (const [label, fn] of Object.entries(checks)) {
    const bad = added.filter(fn);
    console.log(`  ${label.padEnd(20)}: ${bad.length}${bad.length ? "  contoh: " + bad.slice(0, 4).map(keyOf).join(", ") : ""}`);
  }
  const types = {};
  for (const c of added) types[c.unitType] = (types[c.unitType] || 0) + 1;
  console.log("  unitType kartu baru :", JSON.stringify(types));
} else {
  console.log("\n(pemeriksaan kualitas hanya untuk cards.json EN)");
}

const ok = !missing.length && !changed.length && !dupes(newCards).length;
console.log(`\n${ok ? "✅ Data lama utuh, hanya ada penambahan." : "❌ ADA KARTU LAMA YANG HILANG / BERUBAH / DUPLIKAT — jangan commit."}`);
process.exit(ok ? 0 : 1);
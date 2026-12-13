#!/usr/bin/env node
/**
 * audit_fill.js — AUDIT (HANYA MEMBACA). Tidak menulis cards.json / cards_jp.json.
 *
 * Mengambil daftar kartu dari API resmi (per expansion), menyimpannya di cache/audit_<region>_list.json,
 * lalu membandingkan dengan DB lokal untuk field: nations, clan, races (EN), grade, trigger.
 * Untuk tiap field dilaporkan:
 *   isi-bisa   = lokal kosong, API punya nilai  (kandidat pengisian)
 *   kosong-dua = lokal kosong, API juga kosong  (memang kosong)
 *   sama       = lokal dan API identik
 *   lokal-saja = lokal terisi, API kosong
 *   beda       = keduanya terisi tapi berbeda   (JANGAN disentuh)
 *
 * Pakai:
 *   node tools/audit_fill.js en
 *   node tools/audit_fill.js jp
 * Opsi:
 *   --delay 1500   jeda ms antar request (minimum 1000)
 *   --sample 60    jumlah kartu sampel untuk uji endpoint detail
 *   --refresh      abaikan cache, ambil ulang semuanya
 *
 * Perkiraan: ±650-700 request per region (±17 menit). Bisa dihentikan (Ctrl+C) dan dilanjutkan;
 * kemajuan tersimpan di cache/. Jalankan EN dan JP bergantian, jangan bersamaan.
 */
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const REGION = (process.argv[2] || "").toLowerCase();
if (REGION !== "en" && REGION !== "jp") {
  console.error("Pakai: node tools/audit_fill.js en|jp [--delay 1500] [--sample 60] [--refresh]");
  process.exit(2);
}
const argv = process.argv.slice(3);
const getArg = (f, d) => {
  const i = argv.indexOf(f);
  return i !== -1 && argv[i + 1] !== undefined && !argv[i + 1].startsWith("--") ? argv[i + 1] : d;
};
const DELAY = Math.max(1000, Number(getArg("--delay", 1500)));
const SAMPLE = Number(getArg("--sample", 60));
const REFRESH = argv.includes("--refresh");

const CFG = REGION === "en"
  ? {
      api: "https://en.cf-vanguard.com/manage/en-api/",
      products: "products", list: "cards", perPage: 60,
      detail: (no) => `card?cardno=${encodeURIComponent(no)}`,
      db: "cards.json", key: "enCardNo",
      keyOf: (no) => String(no).replace(/_\d+$/, ""),
      hasTribe: true,
    }
  : {
      api: "https://cf-vanguard.com/manage/",
      products: "card-list-user/products", list: "card-list-user/list", perPage: 100,
      detail: (no) => `card-list-user/detail?cardno=${encodeURIComponent(no)}&defer_nav=1`,
      db: "cards_jp.json", key: "jpCardNo",
      keyOf: (no) => String(no).replace(/\s+/g, "").replace(/_\d+$/, ""),
      hasTribe: false,
    };

const FIELDS = CFG.hasTribe ? ["nations", "clan", "races", "grade", "trigger"] : ["nations", "clan", "grade", "trigger"];
const JP_UNIT_TYPES = new Set(["ノーマルユニット", "Gユニット"]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const head = (t) => console.log(`\n══ ${t}`);
const cut = (v, n = 70) => { const s = typeof v === "string" ? v : JSON.stringify(v); return s === undefined ? "undefined" : s.slice(0, n); };
const top = (arr, n = 8) => {
  const m = {};
  for (const v of arr) m[v] = (m[v] || 0) + 1;
  return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, c]) => `${k}×${c}`).join("  ") || "-";
};
const sampleOf = (arr, n) => {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
};

// ── HTTP ─────────────────────────────────────────────────────────────────────
async function apiGet(q, retries = 4) {
  let lastErr;
  for (let n = 0; n <= retries; n++) {
    try {
      const res = await fetch(CFG.api + q, { headers: { "User-Agent": "vanguard-library-db/3.0", Accept: "application/json" } });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error("HTTP " + res.status);
      const text = await res.text();
      try { return JSON.parse(text); } catch { throw new Error("Body bukan JSON: " + text.slice(0, 80).replace(/\s+/g, " ")); }
    } catch (e) {
      lastErr = e;
      if (n < retries) await sleep(2000 * 2 ** n);
    }
  }
  throw lastErr;
}

// ── Normalisasi (sama dengan scraper) ────────────────────────────────────────
const clean = (v) => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" || s === "-" ? null : s;
};
const TRIG_EN = ["Critical", "Draw", "Heal", "Front", "Over", "Stand", "Sentinel"];
function normTrigger(v) {
  const s = clean(v);
  if (!s) return null;
  if (REGION === "jp") return s.replace(/[＋+].*$/, "").trim() || null;
  return TRIG_EN.find((t) => s.toLowerCase().startsWith(t.toLowerCase())) || s;
}
const slim = (it) => ({
  n: it.card_number, e: String(it.expansion), k: String(it.card_kind),
  t: it.tribe === undefined ? null : it.tribe, a: it.country, b: it.country2, c: it.clan,
  g: it.grade, r: it.card_trigger, d: it.disp_flg,
});
function apiVals(s, withRaces) {
  const g = clean(s.g);
  return {
    nations: [clean(s.a), clean(s.b)].filter(Boolean),
    clan: [clean(s.c)].filter(Boolean),
    races: withRaces ? [clean(s.t)].filter(Boolean) : undefined,
    grade: g === null ? null : Number(g),
    trigger: normTrigger(s.r),
  };
}
const fromDetail = (d) => slim({ ...d, expansion: d.expansion, card_kind: d.card_kind });

// ── Cache & pengambilan daftar ───────────────────────────────────────────────
const cacheDir = path.join(root, "cache");
const cacheFile = path.join(cacheDir, `audit_${REGION}_list.json`);
function loadCache() {
  if (!REFRESH && fs.existsSync(cacheFile)) {
    try { const c = JSON.parse(fs.readFileSync(cacheFile, "utf-8")); if (c && c.done) return c; } catch {}
  }
  return { savedAt: null, done: {} };
}
function saveCache(cache) {
  fs.mkdirSync(cacheDir, { recursive: true });
  cache.savedAt = new Date().toISOString();
  fs.writeFileSync(cacheFile + ".tmp", JSON.stringify(cache));
  fs.renameSync(cacheFile + ".tmp", cacheFile);
}

async function fetchAll(id) {
  const all = new Map();
  let total = null;
  for (let page = 1; page <= 100; page++) {
    const q = new URLSearchParams({ expansion: String(id), page: String(page), per_page: String(CFG.perPage) });
    const d = await apiGet(`${CFG.list}?${q}`);
    await sleep(DELAY);
    if (!d || !Array.isArray(d.items)) throw new Error(`respons tidak valid (halaman ${page})`);
    if (total === null) total = Number(d.total) || 0;
    if (!d.items.length) break;
    for (const it of d.items) all.set(it.card_number, slim(it));
    if (all.size >= total) break;
  }
  return [...all.values()];
}

async function crawl() {
  const cache = loadCache();
  const prod = await apiGet(CFG.products);
  await sleep(DELAY);
  let ids = ((prod && prod.items) || [])
    .map((p) => ({ id: Number(p.id), cat: String(p.category), name: p.name }))
    .filter((p) => Number.isFinite(p.id));
  if (ids.length < 50) throw new Error(`Hanya ${ids.length} expansion dari API products; struktur API mungkin berubah.`);
  if (REGION === "jp") ids = ids.filter((p) => p.cat !== "5"); // promo per tahun: tidak ada data daftar
  if (REGION === "en" && !ids.some((p) => p.id === 0)) ids.push({ id: 0, cat: "5", name: "PR cards" });

  const todo = ids.filter((p) => !cache.done[p.id]);
  console.log(`Expansion: ${ids.length} | sudah di cache: ${ids.length - todo.length} | diambil sekarang: ${todo.length} (jeda ${DELAY} ms)`);

  const onSigint = () => { try { saveCache(cache); console.log("\nCache disimpan. Jalankan ulang untuk melanjutkan."); } catch {} process.exit(130); };
  process.on("SIGINT", onSigint);

  let n = 0, streak = 0;
  for (const p of todo) {
    try {
      cache.done[p.id] = await fetchAll(p.id);
      streak = 0;
    } catch (e) {
      streak++;
      console.error(`  ✗ expansion ${p.id}: ${e.message}`);
      if (streak >= 3) { saveCache(cache); throw new Error("3 expansion berturut-turut gagal; cache disimpan, jalankan ulang."); }
    }
    n++;
    if (n % 10 === 0) { saveCache(cache); console.log(`  ... ${n}/${todo.length}`); }
  }
  saveCache(cache);
  process.off("SIGINT", onSigint);
  return cache;
}

// ── Detail satu kartu (sampel) ───────────────────────────────────────────────
async function detailOf(no) {
  // API JP menulis promo lama dengan spasi ("D-PR/ 999"); coba bentuk DB lalu bentuk berspasi
  const padded = String(no).replace(/\/(\d{1,3})(?=$|_)/, (m, d) => "/" + d.padStart(4, " "));
  for (const t of [...new Set([String(no), padded])]) {
    const j = await apiGet(CFG.detail(t));
    await sleep(DELAY);
    if (j && !j.error && j.card) return j.card;
  }
  return null;
}

// ── Analisis ─────────────────────────────────────────────────────────────────
const isEmpty = (v) => v === null || v === undefined || (Array.isArray(v) && v.length === 0);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

(async () => {
  const db = JSON.parse(fs.readFileSync(path.join(root, CFG.db), "utf-8").replace(/^\uFEFF/, ""));
  console.log(`Audit ${REGION.toUpperCase()}: ${db.length} kartu di ${CFG.db} (HANYA MEMBACA)`);

  const cache = await crawl();
  const items = Object.values(cache.done).flat();
  const idx = new Map();
  let dup = 0;
  for (const s of items) {
    const k = CFG.keyOf(s.n);
    if (idx.has(k)) dup++; else idx.set(k, s);
  }

  const stat = {};
  for (const f of FIELDS) stat[f] = { fillable: [], bothEmpty: 0, same: 0, localOnly: 0, conflict: [] };
  const noapi = [];
  for (const c of db) {
    const s = idx.get(CFG.keyOf(c[CFG.key]));
    if (!s) { noapi.push(c); continue; }
    const v = apiVals(s, CFG.hasTribe);
    for (const f of FIELDS) {
      const lv = c[f], av = v[f];
      if (isEmpty(lv) && isEmpty(av)) stat[f].bothEmpty++;
      else if (isEmpty(lv)) stat[f].fillable.push({ c, av, s });
      else if (isEmpty(av)) stat[f].localOnly++;
      else if (same(lv, av)) stat[f].same++;
      else stat[f].conflict.push({ c, lv, av });
    }
  }

  head(`Cakupan: ${items.length} item daftar, ${idx.size} nomor unik (duplikat antar expansion: ${dup})`);
  console.log(`  kartu DB yang TIDAK ada di data daftar API: ${noapi.length}`);
  console.log(`  awalan setCode mereka: ${top(noapi.map((c) => c.setCode), 10)}`);

  head("Ringkasan per field (kartu DB yang ada di data daftar API)");
  console.log("  field      isi-bisa  kosong-dua  sama   lokal-saja  beda");
  for (const f of FIELDS) {
    const s = stat[f];
    console.log(`  ${f.padEnd(9)} ${String(s.fillable.length).padStart(9)} ${String(s.bothEmpty).padStart(11)} ${String(s.same).padStart(6)} ${String(s.localOnly).padStart(12)} ${String(s.conflict.length).padStart(5)}`);
  }

  for (const f of FIELDS) {
    const s = stat[f];
    head(`Field ${f}`);
    console.log(`  isi-bisa: ${s.fillable.length}`);
    if (s.fillable.length) {
      console.log(`    per unitType : ${top(s.fillable.map((x) => x.c.unitType || "(null)"), 6)}`);
      console.log(`    per setCode  : ${top(s.fillable.map((x) => x.c.setCode), 8)}`);
      if (f === "trigger") console.log(`    nilai mentah : ${top(s.fillable.map((x) => x.s.r), 8)}`);
      for (const x of s.fillable.slice(0, 6)) console.log(`      ${String(x.c[CFG.key]).padEnd(18)} lokal=${cut(x.c[f], 20)} → API=${cut(x.av, 50)}`);
    }
    console.log(`  beda: ${s.conflict.length}`);
    for (const x of s.conflict.slice(0, 6)) console.log(`      ${String(x.c[CFG.key]).padEnd(18)} lokal=${cut(x.lv, 40)} | API=${cut(x.av, 40)}`);
  }

  head("Pemeriksaan risiko");
  const clanValues = new Set();
  for (const c of db) for (const v of c.clan || []) clanValues.add(v);
  const nationAsClan = stat.nations.fillable.filter((x) => x.av.some((v) => clanValues.has(v)));
  console.log(`  nations yang akan diisi tapi nilainya adalah NAMA CLAN di DB: ${nationAsClan.length}`);
  for (const x of nationAsClan.slice(0, 6)) console.log(`      ${String(x.c[CFG.key]).padEnd(18)} API=${cut(x.av, 50)}`);
  if (CFG.hasTribe) {
    let crossed = 0;
    const ex = [];
    for (const c of db) {
      const s = idx.get(CFG.keyOf(c[CFG.key]));
      if (!s || isEmpty(c.clan)) continue;
      const v = apiVals(s, true);
      if (isEmpty(v.clan) && v.races.length && same(v.races, c.clan)) { crossed++; if (ex.length < 5) ex.push(c[CFG.key]); }
    }
    console.log(`  clan↔races tertukar (lokal clan = API races, API clan kosong): ${crossed}${ex.length ? "  contoh: " + ex.join(", ") : ""}`);
  }
  const trigRaw = new Set(items.map((s) => clean(s.r)).filter(Boolean));
  console.log(`  nilai trigger mentah di API (${trigRaw.size} macam): ${[...trigRaw].slice(0, 14).join(" | ")}`);

  // Sampel endpoint detail
  head(`Sampel endpoint detail (jeda ${DELAY} ms)`);
  const half = Math.max(1, Math.floor(SAMPLE / 2));

  if (REGION === "jp") {
    const cands = db.filter((c) => isEmpty(c.races) && JP_UNIT_TYPES.has(c.unitType));
    console.log(`  A. kartu unit dengan races kosong: ${cands.length} kartu; menguji ${Math.min(SAMPLE, cands.length)} sampel`);
    let got = 0, miss = 0, empty = 0;
    const filled = [];
    for (const c of sampleOf(cands, SAMPLE)) {
      const d = await detailOf(c.jpCardNo);
      if (!d) { miss++; continue; }
      if (clean(d.tribe)) { got++; filled.push(c); } else empty++;
    }
    console.log(`     tribe terisi di API: ${got} | tribe kosong di API: ${empty} | detail tidak ada: ${miss}`);
    console.log(`     per setCode (yang terisi): ${top(filled.map((c) => c.setCode), 6)}`);
    if (cands.length) console.log(`     perkiraan kartu yang bisa diisi: ±${Math.round((cands.length * got) / Math.max(1, got + empty + miss))} dari ${cands.length}`);
  }

  console.log(`  B. kartu DB yang tidak ada di data daftar: ${noapi.length}; menguji ${Math.min(half, noapi.length)} sampel`);
  let exists = 0, gone = 0;
  const fillB = { nations: 0, clan: 0, races: 0, grade: 0, trigger: 0 };
  const goneEx = [];
  for (const c of sampleOf(noapi, half)) {
    const d = await detailOf(c[CFG.key]);
    if (!d) { gone++; if (goneEx.length < 6) goneEx.push(c[CFG.key]); continue; }
    exists++;
    const v = apiVals(fromDetail(d), true);
    for (const f of Object.keys(fillB)) {
      if (f === "races" && !CFG.hasTribe && c.races === undefined) continue;
      if (isEmpty(c[f]) && !isEmpty(v[f])) fillB[f]++;
    }
  }
  console.log(`     detail ada: ${exists} | detail tidak ada: ${gone}${goneEx.length ? "  contoh: " + goneEx.join(", ") : ""}`);
  console.log(`     dari yang ada, field lokal kosong tapi API punya: ${JSON.stringify(fillB)}`);

  console.log("\nSelesai. Tidak ada file data yang diubah. Cache: " + path.relative(root, cacheFile));
})().catch((e) => { console.error("Fatal:", e); process.exit(1); });
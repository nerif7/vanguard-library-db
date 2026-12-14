#!/usr/bin/env node
/**
 * scrape_en.js — EN card scraper berbasis API resmi (en.cf-vanguard.com/manage/en-api)
 *
 * Situs resmi tidak lagi menyajikan daftar kartu lewat HTML, jadi scraper ini memakai API:
 *   products            → daftar expansion
 *   cards?expansion=N   → daftar kartu per expansion (maks 60 per halaman)
 *   card?cardno=...     → detail satu kartu (dipakai untuk mempelajari nama jenis kartu)
 *
 * Prinsip: HANYA MENAMBAH. Kartu yang sudah ada di cards.json tidak pernah diubah atau dihapus.
 * Kartu dianggap baru kalau card_number-nya belum ada di cards.json.
 * Format file (indentasi, CRLF/LF, newline akhir) dipertahankan persis seperti aslinya.
 *
 * Pakai:
 *   node scrape_en.js                    # promo (expansion 0) + expansion 180 hari terakhir
 *   node scrape_en.js --expansion 248    # satu expansion (0 = promo)
 *   node scrape_en.js --promo            # hanya promo
 *   node scrape_en.js --all              # semua expansion (sinkronisasi penuh, ±15 menit)
 *
 * Opsi:
 *   --dry-run            tampilkan kartu baru, jangan tulis apa pun
 *   --delay 1500         jeda ms antar request (minimum 1000; di bawah itu dinaikkan otomatis)
 *   --recent-days 180    jendela "terbaru" untuk mode default
 *   --max-new 5000       batas total kartu baru per run
 *   --max-existing 100   batas kartu baru per expansion yang masuk ke set YANG SUDAH ADA di DB
 *                        (pengaman duplikasi; promo dikecualikan)
 *   --force              abaikan kedua batas di atas
 *   --skip-image-check   lewati pemeriksaan format URL gambar
 *
 * Exit code: 0 = selesai, 2 = ada error / expansion gagal.
 */

const fs = require("fs");
const path = require("path");
const { apiGet, fetchCard, mapCard, parseCardCode, cardImageUrl, sleep } = require("./tools/api_lib");

const CARDS_PATH = path.join(__dirname, "cards.json");
const BACKUP_PATH = CARDS_PATH + ".backup";
const PER_PAGE = 60;                 // batas server (per_page=100 tetap hanya memberi 60)
const MIN_VALID_CARD_COUNT = 20000;
const SEED_KINDS = { "1": "Normal Unit", "3": "G Unit" }; // sudah terkonfirmasi dari data; sisanya dipelajari otomatis

const baseNo = (no) => String(no).replace(/_\d+$/, ""); // buang akhiran salinan TD (_2, _3, ...)
/** Kunci dedup: tanpa akhiran salinan dan tanpa spasi (sama seperti keyNo di scrape_jp.js). */
const keyNo = (no) => baseNo(no).replace(/\s+/g, "");
const MIN_DELAY = 1000;             // 350 ms terbukti kena pembatasan

// ── File helpers ─────────────────────────────────────────────────────────────

/**
 * Baca cards.json dan catat format aslinya supaya bisa ditulis persis sama:
 *   pretty          = ada indentasi (JSON.stringify(..., null, 2)) atau satu baris
 *   eol             = "\r\n" (file Windows dengan autocrlf) atau "\n"
 *   trailingNewline = file diakhiri newline atau tidak
 *   bom             = ada BOM di awal file
 *   lines           = jumlah baris asli (dipakai sebagai pengaman)
 */
function loadCards() {
  const raw = fs.readFileSync(CARDS_PATH, "utf-8");
  const bom = raw.charCodeAt(0) === 0xfeff;
  const text = bom ? raw.slice(1) : raw;
  const cards = JSON.parse(text);
  if (!Array.isArray(cards)) throw new Error("cards.json bukan array");
  const format = {
    pretty: /^\[\s*\r?\n/.test(text),
    eol: text.includes("\r\n") ? "\r\n" : "\n",
    trailingNewline: /\n\s*$/.test(text),
    bom,
    lines: text.split("\n").length,
  };
  return { cards, format };
}

function saveCards(cards, format) {
  if (cards.length < MIN_VALID_CARD_COUNT) {
    throw new Error(`Menolak menulis: hanya ${cards.length} kartu (minimum ${MIN_VALID_CARD_COUNT})`);
  }

  let out = JSON.stringify(cards, null, format.pretty ? 2 : 0);
  if (format.eol === "\r\n") out = out.replace(/\n/g, "\r\n"); // aman: newline di dalam string JSON sudah di-escape
  if (format.trailingNewline) out += format.eol;
  if (format.bom) out = "\ufeff" + out;

  // Pengaman: jumlah baris tidak boleh turun drastis dari file asli (tanda format ikut berubah)
  const lines = out.split("\n").length;
  if (format.lines > 1000 && lines < format.lines * 0.9) {
    throw new Error(
      `Menolak menulis: format keluaran berbeda dari file asli ` +
      `(${lines} baris, aslinya ${format.lines}). Tidak ada yang ditulis.`
    );
  }

  const tmp = CARDS_PATH + ".tmp";
  fs.writeFileSync(tmp, out);
  const check = JSON.parse(fs.readFileSync(tmp, "utf-8").replace(/^\uFEFF/, "")); // pastikan hasil tulis bisa dibaca kembali
  if (!Array.isArray(check) || check.length !== cards.length) {
    fs.unlinkSync(tmp);
    throw new Error("Verifikasi hasil tulis gagal");
  }
  fs.renameSync(tmp, CARDS_PATH);
}

// ── API helpers ──────────────────────────────────────────────────────────────

async function fetchProducts() {
  const data = await apiGet("products");
  const items = (data && data.items) || [];
  return items
    .map((i) => ({ id: Number(i.id), name: i.name || "", releaseDate: i.release_date || "" }))
    .filter((p) => Number.isFinite(p.id));
}

function selectRecent(products, days) {
  const cutoff = Date.now() - days * 86400000;
  return products.filter((p) => {
    if (p.id === 0 || !p.releaseDate) return false;
    const t = new Date(p.releaseDate).getTime();
    return Number.isFinite(t) && t >= cutoff; // rilis baru atau belum rilis
  });
}

/** Ambil SEMUA kartu satu expansion (paginasi 60 per halaman). */
async function fetchExpansionItems(expId, delay) {
  const all = new Map();
  let total = null;
  for (let page = 1; page <= 200; page++) {
    const q = new URLSearchParams({ expansion: String(expId), page: String(page), per_page: String(PER_PAGE) });
    const data = await apiGet("cards?" + q);
    await sleep(delay);
    if (!data || !Array.isArray(data.items)) {
      throw new Error(`Respons 'cards' tidak valid (expansion ${expId}, halaman ${page})`);
    }
    if (total === null) total = Number(data.total) || 0;
    if (data.items.length === 0) break;
    for (const it of data.items) all.set(it.card_number, it);
    if (all.size >= total) break;
  }
  return { items: [...all.values()], total: total || 0 };
}

/** Item dari endpoint `cards` hanya punya kode jenis (card_kind); namanya dipelajari dari endpoint `card`. */
class KindResolver {
  constructor() { this.map = { ...SEED_KINDS }; }
  async name(item, delay) {
    const code = String(item.card_kind);
    if (this.map[code]) return this.map[code];
    const d = await fetchCard(baseNo(item.card_number));
    await sleep(delay);
    if (d && d.card_kind_name) {
      this.map[code] = d.card_kind_name;
      console.log(`   ℹ️  card_kind ${code} = "${d.card_kind_name}" (dipelajari dari ${item.card_number})`);
      return d.card_kind_name;
    }
    return null;
  }
}

/** Pastikan aturan URL gambar situs sama dengan imageUrlEn di DB lama (1 request). */
async function imageSelfCheck(cards, delay) {
  const decode = (s) => { try { return decodeURI(s); } catch { return s; } };
  const candidates = cards.slice(-5).filter((c) => c.imageUrlEn && c.enCardNo).reverse();
  for (const c of candidates) {
    const d = await fetchCard(baseNo(c.enCardNo));
    await sleep(delay);
    if (!d || !d.picture) continue;
    const expected = cardImageUrl(d.picture);
    if (expected === c.imageUrlEn || decode(expected) === decode(c.imageUrlEn)) return { ok: true };
    return { ok: false, card: c.enCardNo, local: c.imageUrlEn, expected };
  }
  return { ok: null };
}

// ── Inti ─────────────────────────────────────────────────────────────────────

async function scrapeExpansion(target, ctx) {
  const { items, total } = await fetchExpansionItems(target.id, ctx.delay);
  if (total === 0 || items.length === 0) {
    console.log(`  • expansion=${target.id} ${target.name} → API tidak mengembalikan kartu`);
    return { id: target.id, empty: true, fresh: [] };
  }

  const fresh = [];
  for (const it of items) {
    const key = keyNo(it.card_number);
    if (ctx.have.has(key)) continue;
    if (String(it.disp_flg) === "0") continue; // disembunyikan oleh situs
    const kind = await ctx.kinds.name(it, ctx.delay);
    if (!kind) console.warn(`   ⚠️  jenis kartu tidak diketahui: ${it.card_number} (card_kind=${it.card_kind})`);
    fresh.push(mapCard(it, undefined, kind, { tokenNames: ctx.tokenNames }));
    ctx.have.add(key);
  }

  // Ringkas per setCode: set yang belum ada di DB (sah) vs set yang sudah ada (curiga bila banyak)
  const bySet = {};
  for (const c of fresh) bySet[c.setCode] = (bySet[c.setCode] || 0) + 1;
  const newSets = Object.keys(bySet).filter((s) => !ctx.existingSets.has(s));
  const grown = Object.entries(bySet).filter(([s]) => ctx.existingSets.has(s));

  if (!ctx.force) {
    // Pengaman duplikasi: banyak kartu "baru" di set yang sudah ada = format nomor kemungkinan berbeda.
    // Promo (expansion 0) dikecualikan karena memang terus bertambah di set lama (D-PR dst).
    if (target.id !== 0) {
      for (const [setCode, n] of grown) {
        if (n > ctx.maxExisting) {
          throw Object.assign(new Error(
            `${n} kartu "baru" masuk ke set ${setCode} yang SUDAH ada di DB (batas ${ctx.maxExisting}). ` +
            `Kemungkinan format nomor kartu API berbeda dari DB lama (akan menggandakan data). ` +
            `Periksa dengan --dry-run; pakai --force kalau memang benar.`
          ), { fatal: true });
        }
      }
    }
    if (ctx.added.length + fresh.length > ctx.maxNew) {
      throw Object.assign(new Error(
        `${ctx.added.length + fresh.length} kartu baru melebihi batas --max-new ${ctx.maxNew}. ` +
        `Periksa dengan --dry-run; naikkan --max-new atau pakai --force kalau memang benar.`
      ), { fatal: true });
    }
  }

  ctx.cards.push(...fresh);
  ctx.added.push(...fresh);
  if (!ctx.dryRun && fresh.length) saveCards(ctx.cards, ctx.format); // checkpoint tiap expansion

  const note = [];
  if (newSets.length) note.push(`set baru: ${newSets.join(", ")}`);
  if (grown.length) note.push(`tambahan di set lama: ${grown.map(([s, n]) => `${s}+${n}`).join(", ")}`);
  console.log(
    `  • expansion=${target.id} ${target.name.slice(0, 60)} → ${total} kartu di API, ${fresh.length} baru` +
    (note.length ? ` (${note.join("; ")})` : "")
  );
  return { id: target.id, empty: false, fresh };
}

async function run(opts = {}) {
  const o = {
    mode: "recent", expansion: null, delay: 1500, recentDays: 180,
    dryRun: false, maxNew: 5000, maxExisting: 100, force: false, skipImageCheck: false,
    ...opts,
  };
  const requested = Number(o.delay) || 1500;
  o.delay = Math.max(MIN_DELAY, requested);
  if (requested < MIN_DELAY) console.log(`ℹ️  --delay ${requested} ms terlalu cepat; dipakai ${MIN_DELAY} ms`);

  const { cards, format } = loadCards();
  console.log(
    `Loaded ${cards.length} kartu dari cards.json ` +
    `(format: ${format.pretty ? "indentasi 2 spasi" : "satu baris"}, ${format.eol === "\r\n" ? "CRLF" : "LF"})` +
    `${o.dryRun ? " [DRY-RUN: tidak menulis apa pun]" : ""}`
  );

  const ctx = {
    cards, format,
    have: new Set(cards.map((c) => keyNo(c.enCardNo))),
    existingSets: new Set(cards.map((c) => c.setCode).filter(Boolean)), // snapshot sebelum run
    tokenNames: new Set(cards.filter((c) => c.unitType === "Token").map((c) => c.name)),
    kinds: new KindResolver(),
    added: [],
    delay: o.delay, maxNew: o.maxNew, maxExisting: o.maxExisting, force: o.force, dryRun: o.dryRun,
  };

  // Pemeriksaan format URL gambar
  if (!o.skipImageCheck) {
    const chk = await imageSelfCheck(cards, o.delay);
    if (chk.ok === false) {
      throw Object.assign(new Error(
        `Format URL gambar berbeda dari DB lama (${chk.card}):\n` +
        `     DB     : ${chk.local}\n     scraper: ${chk.expected}\n` +
        `   Kartu baru akan punya URL gambar berbeda. Hentikan dan kirim dua baris di atas.`
      ), { fatal: true });
    }
    if (chk.ok === null) console.warn("  ⚠️  Pemeriksaan URL gambar dilewati (tidak ada kartu pembanding)");
  }

  // Tentukan target
  let targets;
  if (o.mode === "expansion") {
    targets = [{ id: o.expansion, name: o.expansion === 0 ? "PR cards" : `expansion ${o.expansion}` }];
  } else if (o.mode === "promo") {
    targets = [{ id: 0, name: "PR cards" }];
  } else {
    const products = await fetchProducts();
    await sleep(o.delay);
    if (products.length < 50) {
      throw Object.assign(new Error(`Hanya ${products.length} expansion dari API 'products' (biasanya 200+). Struktur API mungkin berubah.`), { fatal: true });
    }
    const list = o.mode === "all" ? products.filter((p) => p.id !== 0) : selectRecent(products, o.recentDays);
    console.log(`API: ${products.length} expansion; mengecek ${list.length} + promo (mode: ${o.mode}${o.mode === "recent" ? `, ${o.recentDays} hari` : ""})`);
    targets = [{ id: 0, name: "PR cards" }, ...list];
  }

  if (!o.dryRun) fs.copyFileSync(CARDS_PATH, BACKUP_PATH);

  const failed = [];
  const empty = [];
  console.log("");
  for (const t of targets) {
    try {
      const r = await scrapeExpansion(t, ctx);
      if (r.empty) empty.push(t.id);
    } catch (err) {
      if (err.fatal) throw err;
      failed.push({ id: t.id, error: err.message });
      console.error(`  ✗ expansion=${t.id} gagal: ${err.message}`);
    }
  }

  const addedSets = [...new Set(ctx.added.map((c) => c.setCode))];
  return { checked: targets.length, added: ctx.added, addedSets, failed, empty, total: ctx.cards.length };
}

// ── CLI ──────────────────────────────────────────────────────────────────────

function getArg(args, flag) {
  const i = args.indexOf(flag);
  return i !== -1 && args[i + 1] !== undefined && !args[i + 1].startsWith("--") ? args[i + 1] : null;
}

async function main() {
  const args = process.argv.slice(2);
  const opts = {
    delay: Number(getArg(args, "--delay") || 1500),
    recentDays: Number(getArg(args, "--recent-days") || 180),
    maxNew: Number(getArg(args, "--max-new") || 5000),
    maxExisting: Number(getArg(args, "--max-existing") || 100),
    dryRun: args.includes("--dry-run"),
    force: args.includes("--force"),
    skipImageCheck: args.includes("--skip-image-check"),
    mode: "recent",
  };
  const exp = getArg(args, "--expansion");
  if (exp !== null) {
    const id = Number(exp);
    if (!Number.isInteger(id) || id < 0) { console.error("--expansion harus angka ≥ 0"); process.exit(2); }
    opts.mode = id === 0 ? "promo" : "expansion";
    opts.expansion = id;
  } else if (args.includes("--promo")) opts.mode = "promo";
  else if (args.includes("--all")) opts.mode = "all";

  console.log("═══════════════════════════════════════════════════");
  console.log("  Vanguard EN Database Builder — scrape_en.js (API)");
  console.log("═══════════════════════════════════════════════════");

  const r = await run(opts);

  console.log("\n═══════════════════════════════════════════════════");
  console.log(`  Dicek: ${r.checked} expansion | kartu baru: ${r.added.length} | gagal: ${r.failed.length} | total DB: ${r.total}`);
  if (r.added.length) {
    console.log(`  Set baru/terisi: ${r.addedSets.join(", ")}`);
    for (const c of r.added.slice(0, 30)) console.log(`     + ${c.enCardNo.padEnd(18)} ${c.name}`);
    if (r.added.length > 30) console.log(`     ... dan ${r.added.length - 30} lagi`);
  }
  if (opts.dryRun && r.added.length) console.log("\n  (dry-run) Jalankan tanpa --dry-run untuk menyimpan.");
  console.log("═══════════════════════════════════════════════════");
  process.exit(r.failed.length > 0 ? 2 : 0);
}

if (require.main === module) {
  main().catch((err) => {
    console.error("\n💥 Fatal:", err.message);
    process.exit(2);
  });
}

module.exports = { run, parseCardCode, baseNo, keyNo };
#!/usr/bin/env node
/**
 * scrape_jp.js — JP card scraper berbasis API resmi (cf-vanguard.com/manage)
 *
 * Situs JP tidak lagi menyajikan daftar kartu lewat HTML. Endpoint yang dipakai:
 *   card-list-user/products   → daftar expansion
 *   card-list-user/list       → daftar kartu per expansion (maks 100 per halaman)
 *   card-list-user/detail     → detail satu kartu (satu-satunya sumber `tribe` = races)
 *   card-pr-user/list         → daftar kartu promo (hanya nomor & nama; detail lewat endpoint detail)
 *
 * Prinsip: HANYA MENAMBAH. Kartu yang sudah ada di cards_jp.json tidak pernah diubah atau dihapus.
 * Kartu dianggap baru kalau jpCardNo-nya (setelah spasi dibuang) belum ada.
 * Format file (indentasi, CRLF/LF) dipertahankan.
 *
 * Catatan nomor: API menulis nomor promo lama dengan spasi ("D-PR/ 999"), DB lama tanpa spasi
 * ("D-PR/999"). Semua perbandingan memakai nomor tanpa spasi, dan jpCardNo ditulis tanpa spasi.
 *
 * Pakai:
 *   node scrape_jp.js                    # expansion 180 hari terakhir + promo
 *   node scrape_jp.js --expansion 296    # satu expansion (ID dari API products; 0 = promo)
 *   node scrape_jp.js --promo            # hanya promo
 *   node scrape_jp.js --all              # semua expansion + promo
 *
 * Opsi:
 *   --dry-run            tampilkan kartu baru (dari data daftar), jangan tulis apa pun
 *   --delay 1500         jeda ms antar request (minimum 1000; di bawah itu dinaikkan otomatis)
 *   --recent-days 180    jendela "terbaru" untuk mode default
 *   --max-new 5000       batas total kartu baru per run
 *   --max-existing 100   batas kartu baru per expansion yang masuk ke set YANG SUDAH ADA di DB
 *   --max-promo 600      batas kartu promo baru per run
 *   --force              abaikan ketiga batas di atas
 *   --skip-image-check   lewati pemeriksaan format URL gambar
 *
 * Catatan: opsi lama --resume dan --retry-failed sudah tidak ada (proses ini idempotent;
 * kemajuan disimpan tiap 100 kartu, jadi cukup jalankan ulang).
 *
 * Exit code: 0 = selesai, 2 = ada error / target gagal.
 */

const fs = require("fs");
const path = require("path");

const SITE = "https://cf-vanguard.com";
const API = SITE + "/manage/";
const IMAGE_BASE = SITE + "/wordpress/wp-content/images/cardlist/";
const EP = {
  products: "card-list-user/products",
  list: "card-list-user/list",
  detail: "card-list-user/detail",
  pr: "card-pr-user/list",
};

const CARDS_PATH = path.join(__dirname, "cards_jp.json");
const BACKUP_PATH = CARDS_PATH + ".backup";
const MIN_VALID_CARD_COUNT = 20000;
const LIST_PER_PAGE = 100;
const PR_PER_PAGE = 50;
const MIN_DELAY = 1000;
const MAX_EXPANSION_TOTAL = 3000;   // anomali: satu expansion tidak mungkin sebesar ini
const CHECKPOINT_EVERY = 100;
const PREFLIGHT_CARD = "DZ-BT15/001"; // kartu yang diketahui punya `tribe`

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hidden = (it) => it.disp_flg === false || it.disp_flg === 0 || it.disp_flg === "0";

/** Nomor tanpa spasi apa pun: "D-PR/ 999" → "D-PR/999". */
const normNo = (no) => String(no).replace(/\s+/g, "");
/** Kunci dedup: tanpa spasi dan tanpa akhiran salinan "_2", "_3". */
const keyNo = (no) => normNo(no).replace(/_\d+$/, "");

// API memakai "-", tanda hubung Unicode (‐ ‑ ‒ – — ― − －), atau string kosong untuk "kosong";
// DB lama memakai null / []. "ー" (pemanjang vokal Jepang, U+30FC) TIDAK termasuk.
const DASH_ONLY = /^[-\u2010-\u2015\u2212\uFF0D\s]*$/;
const clean = (v) => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return DASH_ONLY.test(s) ? null : s;
};

// ── HTTP ─────────────────────────────────────────────────────────────────────

/**
 * GET JSON dari API.
 * - 404            → null
 * - 429 / 5xx / body bukan JSON / jaringan error → retry dengan back-off, lalu throw
 */
async function apiGet(pathAndQuery, retries = 4) {
  let lastErr;
  for (let n = 0; n <= retries; n++) {
    try {
      const res = await fetch(API + pathAndQuery, {
        headers: { "User-Agent": "vanguard-library-db/3.0", Accept: "application/json" },
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error("HTTP " + res.status);
      const text = await res.text();
      try {
        return JSON.parse(text);
      } catch {
        throw new Error("Body bukan JSON: " + text.slice(0, 100).replace(/\s+/g, " "));
      }
    } catch (e) {
      lastErr = e;
      if (n < retries) await sleep(2000 * 2 ** n); // 2s, 4s, 8s, 16s
    }
  }
  throw lastErr;
}

// ── Pemetaan ke skema cards_jp.json ──────────────────────────────────────────

/** DZ-BT15/001 → DZ-BT15 + 001 ; DZ-BT15/15thSP01 → DZ-BT15 + SP01 */
function parseJpCardCode(no) {
  const s = normNo(no);
  const i = s.indexOf("/");
  if (i < 0) return { setCode: s, cardNumber: "" };
  return {
    setCode: s.slice(0, i),
    cardNumber: s.slice(i + 1).replace(/^\d+(?:st|nd|rd|th)(?=[A-Za-z])/i, ""),
  };
}

// API: "クリティカルトリガー＋10000" → DB: "クリティカルトリガー"
function normTrigger(v) {
  const s = clean(v);
  if (!s) return null;
  return s.replace(/[＋+].*$/, "").trim() || null;
}

function imageUrl(picture) {
  const s = clean(picture);
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith("//")) return "https:" + s;
  if (s.startsWith("/")) return SITE + s;
  return IMAGE_BASE + s;
}

function buildKnown(cards) {
  return {
    kinds: new Set(cards.map((c) => c.unitType).filter(Boolean)),
    triggers: new Set(cards.map((c) => c.trigger).filter(Boolean)),
    warned: new Set(),
  };
}

function warnNew(known, field, value) {
  const k = field + ":" + value;
  if (known.warned.has(k)) return;
  known.warned.add(k);
  console.warn(`   ⚠️  nilai dari API yang belum ada di DB — ${field}: "${value}" (dipakai apa adanya)`);
}

/**
 * c = objek card dari endpoint detail (punya tribe & picture) atau dari list.
 * quiet = true: jangan memperingatkan picture kosong (dipakai di dry-run promo, karena
 * daftar promo memang tidak memuat gambar; saat penulisan data diambil dari endpoint detail).
 */
function mapJpCard(c, known, quiet = false) {
  const cardNo = normNo(c.card_number); // spasi dibuang, sama seperti DB lama
  const { setCode, cardNumber } = parseJpCardCode(cardNo);

  let unitType = clean(c.card_kind_name);
  if (unitType === "トリガーユニット") unitType = "ノーマルユニット"; // DB lama tidak punya nilai ini
  if (unitType && !known.kinds.has(unitType)) warnNew(known, "unitType", unitType);

  const trigger = normTrigger(c.card_trigger);
  if (trigger && !known.triggers.has(trigger)) warnNew(known, "trigger", trigger);

  const grade = clean(c.grade);
  const picture = imageUrl(c.picture);
  if (!picture && !quiet) console.warn(`   ⚠️  ${cardNo}: picture kosong`);

  return {
    jpCardNo: cardNo,
    setCode,
    cardNumber,
    nameJp: c.card_name,
    unitType,
    nations: [clean(c.country), clean(c.country2)].filter(Boolean),
    clan: [clean(c.clan)].filter(Boolean),
    races: [clean(c.tribe)].filter(Boolean), // satu string, tidak dipecah (sama seperti DB lama)
    grade: grade === null ? null : Number(grade),
    trigger,
    rarity: c.rare === undefined ? null : c.rare,
    imageUrlJp: picture,
  };
}

// ── File helpers (format file dipertahankan persis) ──────────────────────────

function loadCards() {
  const raw = fs.readFileSync(CARDS_PATH, "utf-8");
  const bom = raw.charCodeAt(0) === 0xfeff;
  const text = bom ? raw.slice(1) : raw;
  const cards = JSON.parse(text);
  if (!Array.isArray(cards)) throw new Error("cards_jp.json bukan array");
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
  if (format.eol === "\r\n") out = out.replace(/\n/g, "\r\n");
  if (format.trailingNewline) out += format.eol;
  if (format.bom) out = "\ufeff" + out;

  const lines = out.split("\n").length;
  if (format.lines > 1000 && lines < format.lines * 0.9) {
    throw new Error(
      `Menolak menulis: format keluaran berbeda dari file asli (${lines} baris, aslinya ${format.lines}). Tidak ada yang ditulis.`
    );
  }

  const tmp = CARDS_PATH + ".tmp";
  fs.writeFileSync(tmp, out);
  const check = JSON.parse(fs.readFileSync(tmp, "utf-8").replace(/^\uFEFF/, ""));
  if (!Array.isArray(check) || check.length !== cards.length) {
    fs.unlinkSync(tmp);
    throw new Error("Verifikasi hasil tulis gagal");
  }
  fs.renameSync(tmp, CARDS_PATH);
}

// ── API helpers ──────────────────────────────────────────────────────────────

async function fetchProducts() {
  const data = await apiGet(EP.products);
  const items = (data && data.items) || [];
  if (data && Number(data.total) > items.length) {
    console.warn(`  ⚠️  products: total ${data.total} tapi hanya ${items.length} item diterima`);
  }
  return items
    .map((i) => ({
      id: Number(i.id),
      name: i.name || "",
      releaseDate: i.release_date || "",
      category: String(i.category === undefined ? "" : i.category),
    }))
    .filter((p) => Number.isFinite(p.id));
}

/** Semua kartu satu expansion (paginasi 100 per halaman). */
async function fetchExpansionItems(expId, delay) {
  const all = new Map();
  let total = null;
  for (let page = 1; page <= 100; page++) {
    const q = new URLSearchParams({ expansion: String(expId), page: String(page), per_page: String(LIST_PER_PAGE) });
    const data = await apiGet(EP.list + "?" + q);
    await sleep(delay);
    if (!data || !Array.isArray(data.items)) {
      throw new Error(`Respons 'list' tidak valid (expansion ${expId}, halaman ${page})`);
    }
    if (total === null) {
      total = Number(data.total) || 0;
      if (total > MAX_EXPANSION_TOTAL) {
        throw Object.assign(
          new Error(`expansion ${expId} melaporkan ${total} kartu (batas wajar ${MAX_EXPANSION_TOTAL}); filter expansion kemungkinan tidak bekerja`),
          { blocked: true }
        );
      }
    }
    if (!data.items.length) break;
    for (const it of data.items) all.set(it.card_number, it);
    if (all.size >= total) break;
  }
  return { items: [...all.values()], total: total || 0 };
}

/** Semua kartu promo (50 per halaman). Item hanya berisi nomor & nama. */
async function fetchPromoItems(delay) {
  const all = new Map();
  let total = null, pages = null;
  for (let page = 1; page <= 200; page++) {
    const data = await apiGet(`${EP.pr}?page=${page}&per_page=${PR_PER_PAGE}`);
    await sleep(delay);
    if (!data || !Array.isArray(data.items)) throw new Error(`Respons promo tidak valid (halaman ${page})`);
    if (total === null) { total = Number(data.total) || 0; pages = Number(data.pages) || null; }
    if (!data.items.length) break;
    for (const it of data.items) all.set(it.card_number, it);
    if (all.size >= total || (pages && page >= pages)) break;
  }
  return { items: [...all.values()], total: total || 0 };
}

/** Detail satu kartu. Mencoba nomor persis seperti dari API, lalu versi tanpa spasi. */
async function fetchDetail(cardNo, delay) {
  const tries = [...new Set([cardNo, normNo(cardNo)])];
  for (let i = 0; i < tries.length; i++) {
    const j = await apiGet(`${EP.detail}?cardno=${encodeURIComponent(tries[i])}&defer_nav=1`);
    if (j && !j.error && j.card) return j.card;
    if (i < tries.length - 1) await sleep(delay);
  }
  return null;
}

/**
 * Pastikan aturan URL gambar sama dengan imageUrlJp di DB lama: ambil satu kartu DZ dan
 * satu kartu D-PR dari DB, minta detailnya, bandingkan. Hanya beberapa request.
 */
async function imageSelfCheck(cards, delay) {
  const decode = (s) => { try { return decodeURI(s); } catch { return s; } };
  const pickLast = (re) => {
    for (let i = cards.length - 1; i >= 0; i--) {
      const c = cards[i];
      if (c.imageUrlJp && re.test(normNo(c.jpCardNo))) return c;
    }
    return null;
  };
  const samples = [pickLast(/^DZ-[A-Z0-9]+\/\d+$/), pickLast(/^D-PR\/\d+$/)].filter(Boolean);
  const bad = [];
  let checked = 0;
  for (const c of samples) {
    const d = await fetchDetail(c.jpCardNo, delay);
    await sleep(delay);
    if (!d || !d.picture) continue;
    checked++;
    const expected = imageUrl(d.picture);
    if (!(expected === c.imageUrlJp || decode(expected) === decode(c.imageUrlJp))) {
      bad.push({ card: c.jpCardNo, local: c.imageUrlJp, expected });
    }
  }
  return { checked, bad };
}

// ── Inti ─────────────────────────────────────────────────────────────────────

async function scrapeTarget(t, ctx) {
  const promo = t.kind === "promo";
  const label = promo ? "promo (card-pr)" : `expansion=${t.id} ${String(t.name).slice(0, 46)}`;
  const { items, total } = promo
    ? await fetchPromoItems(ctx.delay)
    : await fetchExpansionItems(t.id, ctx.delay);

  if (!items.length) {
    console.log(`  • ${label} → API tidak mengembalikan kartu`);
    return { empty: true, added: 0 };
  }

  const fresh = [];
  const seen = new Set();
  for (const it of items) {
    if (hidden(it)) continue;
    const key = keyNo(it.card_number);
    if (ctx.have.has(key) || seen.has(key)) continue;
    seen.add(key);
    fresh.push(it);
  }
  // API promo menyajikan dari terbaru ke terlama; DB menyimpan dari lama ke baru
  if (promo) fresh.sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0));

  const bySet = {};
  for (const it of fresh) {
    const s = parseJpCardCode(it.card_number).setCode;
    bySet[s] = (bySet[s] || 0) + 1;
  }
  const newSets = Object.keys(bySet).filter((s) => !ctx.existingSets.has(s));
  const grown = Object.entries(bySet).filter(([s]) => ctx.existingSets.has(s));
  const note = [];
  if (newSets.length) note.push(`set baru: ${newSets.slice(0, 6).join(", ")}${newSets.length > 6 ? "…" : ""}`);
  if (grown.length) note.push(`tambahan di set lama: ${grown.slice(0, 6).map(([s, n]) => `${s}+${n}`).join(", ")}${grown.length > 6 ? "…" : ""}`);

  // Pengaman (target yang melanggar DIBLOKIR, target lain tetap jalan)
  if (!ctx.force) {
    if (promo && fresh.length > ctx.maxPromo) {
      throw Object.assign(new Error(
        `${fresh.length} promo "baru" melebihi batas --max-promo ${ctx.maxPromo}. ` +
        `Periksa dengan --dry-run (kemungkinan selisih format nomor); pakai --force kalau memang benar.`
      ), { blocked: true });
    }
    if (!promo) {
      for (const [setCode, n] of grown) {
        if (n > ctx.maxExisting) {
          throw Object.assign(new Error(
            `${n} kartu "baru" masuk ke set ${setCode} yang SUDAH ada di DB (batas ${ctx.maxExisting}). ` +
            `Kemungkinan format nomor kartu API berbeda dari DB lama (akan menggandakan data). ` +
            `Periksa dengan --dry-run; pakai --force kalau memang benar.`
          ), { blocked: true });
        }
      }
    }
    if (ctx.added.length + fresh.length > ctx.maxNew) {
      throw Object.assign(new Error(
        `${ctx.added.length + fresh.length} kartu baru melebihi batas --max-new ${ctx.maxNew}. ` +
        `Periksa dengan --dry-run; naikkan --max-new atau pakai --force kalau memang benar.`
      ), { blocked: true });
    }
  }

  // Dry-run promo: uji endpoint detail pada beberapa kartu baru (daftar promo tidak punya data lengkap)
  if (ctx.dryRun && promo && fresh.length) {
    for (const it of fresh.slice(0, 3)) {
      const d = await fetchDetail(it.card_number, ctx.delay);
      await sleep(ctx.delay);
      console.log(
        `      uji detail ${normNo(it.card_number)}: ` +
        (d ? `OK (unitType=${d.card_kind_name || "-"}, tribe=${d.tribe || "-"}, picture=${d.picture || "-"})` : "TIDAK ADA — kartu promo seperti ini akan dilewati")
      );
    }
  }

  let added = 0, skipped = 0, sinceSave = 0;
  try {
    for (let i = 0; i < fresh.length; i++) {
      const it = fresh[i];
      let card;

      if (ctx.dryRun) {
        // dari data daftar; races & (untuk promo) gambar baru terisi saat penulisan
        card = mapJpCard(it, ctx.known, promo);
      } else {
        const detail = await fetchDetail(it.card_number, ctx.delay);
        await sleep(ctx.delay);
        if (detail) {
          card = mapJpCard({ ...detail, card_number: it.card_number }, ctx.known);
        } else if (!promo) {
          ctx.warnings.push(`${normNo(it.card_number)}: detail tidak ada, dipakai data daftar (races kosong)`);
          card = mapJpCard(it, ctx.known);
        } else {
          ctx.warnings.push(`${normNo(it.card_number)}: detail promo tidak ada, dilewati`);
          skipped++;
          continue;
        }
      }

      ctx.cards.push(card);
      ctx.added.push(card);
      ctx.have.add(keyNo(it.card_number));
      added++;
      sinceSave++;

      if (!ctx.dryRun) {
        if (sinceSave >= CHECKPOINT_EVERY) { saveCards(ctx.cards, ctx.format); sinceSave = 0; }
        if ((i + 1) % 50 === 0) console.log(`      ... ${i + 1}/${fresh.length}`);
      }
    }
  } finally {
    if (!ctx.dryRun && sinceSave > 0) saveCards(ctx.cards, ctx.format);
  }

  console.log(
    `  • ${label} → ${total} kartu di API, ${added} baru` +
    (skipped ? `, ${skipped} dilewati` : "") +
    (note.length ? ` (${note.join("; ")})` : "")
  );
  return { empty: false, added, skipped };
}

async function run(opts = {}) {
  const o = {
    mode: "recent", expansion: null, delay: 1500, recentDays: 180,
    dryRun: false, maxNew: 5000, maxExisting: 100, maxPromo: 600, force: false,
    skipImageCheck: false,
    ...opts,
  };
  const requested = Number(o.delay) || 1500;
  o.delay = Math.max(MIN_DELAY, requested);
  if (requested < MIN_DELAY) console.log(`ℹ️  --delay ${requested} ms terlalu cepat; dipakai ${MIN_DELAY} ms`);

  const { cards, format } = loadCards();
  console.log(
    `Loaded ${cards.length} kartu dari cards_jp.json ` +
    `(format: ${format.pretty ? "indentasi 2 spasi" : "satu baris"}, ${format.eol === "\r\n" ? "CRLF" : "LF"})` +
    `${o.dryRun ? " [DRY-RUN: tidak menulis apa pun]" : ""}`
  );

  const ctx = {
    cards, format,
    have: new Set(cards.map((c) => keyNo(c.jpCardNo))),
    existingSets: new Set(cards.map((c) => c.setCode).filter(Boolean)), // snapshot sebelum run
    known: buildKnown(cards),
    added: [], warnings: [],
    delay: o.delay, dryRun: o.dryRun, force: o.force,
    maxNew: o.maxNew, maxExisting: o.maxExisting, maxPromo: o.maxPromo,
  };

  // Pemeriksaan format URL gambar
  if (!o.skipImageCheck) {
    const chk = await imageSelfCheck(cards, o.delay);
    if (chk.bad.length) {
      const lines = chk.bad
        .map((b) => `     ${b.card}\n       DB     : ${b.local}\n       scraper: ${b.expected}`)
        .join("\n");
      const msg = `Format URL gambar berbeda dari DB lama:\n${lines}\n   Kartu baru akan punya URL gambar berbeda.`;
      if (o.dryRun) console.warn(`  ⚠️  ${msg}`);
      else throw Object.assign(new Error(msg + " Hentikan dan kirim baris di atas."), { fatal: true });
    } else if (chk.checked) {
      console.log(`  ✅ Format URL gambar cocok dengan DB (${chk.checked} kartu dicek)`);
    } else {
      console.warn("  ⚠️  Pemeriksaan URL gambar dilewati (tidak ada kartu pembanding)");
    }
  }

  // Target
  let targets;
  if (o.mode === "expansion") {
    targets = [{ kind: "expansion", id: o.expansion, name: `expansion ${o.expansion}` }];
  } else if (o.mode === "promo") {
    targets = [{ kind: "promo", id: 0, name: "PR cards" }];
  } else {
    const products = await fetchProducts();
    await sleep(o.delay);
    if (products.length < 50) {
      throw Object.assign(new Error(`Hanya ${products.length} expansion dari API 'products' (biasanya 290+). Struktur API mungkin berubah.`), { fatal: true });
    }
    const cutoff = new Date(Date.now() - o.recentDays * 86400000).toISOString().slice(0, 10);
    let list = products.filter((p) => p.category !== "5"); // kategori 5 = PR per tahun, ditangani lewat promo
    if (o.mode !== "all") list = list.filter((p) => p.releaseDate && p.releaseDate >= cutoff);
    list.sort((a, b) => b.releaseDate.localeCompare(a.releaseDate));
    console.log(`API: ${products.length} expansion; mengecek ${list.length} + promo (mode: ${o.mode}${o.mode === "recent" ? `, rilis ≥ ${cutoff}` : ""})`);
    targets = [...list.map((p) => ({ kind: "expansion", id: p.id, name: p.name })), { kind: "promo", id: 0, name: "PR cards" }];
  }

  // Preflight: pastikan endpoint detail memang memberi `tribe` (sumber races)
  if (!o.dryRun) {
    const d = await fetchDetail(PREFLIGHT_CARD, o.delay);
    await sleep(o.delay);
    if (d && !clean(d.tribe)) {
      throw Object.assign(new Error(`Endpoint detail tidak mengembalikan 'tribe' untuk ${PREFLIGHT_CARD}; races akan kosong. Berhenti.`), { fatal: true });
    }
    if (!d) console.warn(`  ⚠️  Preflight dilewati: ${PREFLIGHT_CARD} tidak ditemukan di API`);
    fs.copyFileSync(CARDS_PATH, BACKUP_PATH);
  }

  const failed = [];
  const empty = [];
  let streak = 0;
  console.log("");
  for (const t of targets) {
    const label = t.kind === "promo" ? "promo" : `expansion=${t.id}`;
    try {
      const r = await scrapeTarget(t, ctx);
      streak = 0;
      if (r.empty) empty.push(label);
    } catch (err) {
      if (err.fatal) throw err;
      failed.push({ target: label, error: err.message, blocked: !!err.blocked });
      console.error(`  ✗ ${label} ${err.blocked ? "DIBLOKIR" : "gagal"}: ${err.message}`);
      if (!err.blocked && ++streak >= 3) {
        throw Object.assign(new Error("3 target berturut-turut gagal — jaringan atau API bermasalah. Berhenti."), { fatal: true });
      }
    }
  }

  const addedSets = [...new Set(ctx.added.map((c) => c.setCode))];
  return {
    checked: targets.length, added: ctx.added, addedSets,
    failed, empty, warnings: ctx.warnings, total: ctx.cards.length,
  };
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
    maxPromo: Number(getArg(args, "--max-promo") || 600),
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
  } else if (args.includes("--promo") || args.includes("--pr-only")) opts.mode = "promo";
  else if (args.includes("--all")) opts.mode = "all";

  console.log("═══════════════════════════════════════════════════");
  console.log("  Vanguard JP Database Builder — scrape_jp.js (API)");
  console.log("═══════════════════════════════════════════════════");

  const r = await run(opts);

  console.log("\n═══════════════════════════════════════════════════");
  console.log(`  Dicek: ${r.checked} target | kartu baru: ${r.added.length} | gagal/diblokir: ${r.failed.length} | total DB: ${r.total}`);
  if (r.added.length) {
    console.log(`  Set baru/terisi: ${r.addedSets.join(", ")}`);
    for (const c of r.added.slice(0, 30)) console.log(`     + ${c.jpCardNo.padEnd(18)} ${c.nameJp}`);
    if (r.added.length > 30) console.log(`     ... dan ${r.added.length - 30} lagi`);
  }
  if (r.warnings.length) {
    console.log(`  Peringatan: ${r.warnings.length}`);
    for (const w of r.warnings.slice(0, 10)) console.log(`     ! ${w}`);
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

module.exports = { run, parseJpCardCode, normNo, keyNo, clean };
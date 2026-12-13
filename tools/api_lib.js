// Modul bersama: akses API resmi en.cf-vanguard.com + pemetaan ke skema cards.json
const SITE = "https://en.cf-vanguard.com";
const API = SITE + "/manage/en-api/";
const IMAGE_BASE = SITE + "/wordpress/wp-content/images/cardlist/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * GET JSON dari API.
 * - 404            → null (data memang tidak ada)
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

async function fetchCard(cardNo) {
  const j = await apiGet("card?cardno=" + encodeURIComponent(cardNo));
  if (j === null) return null;
  if (!j.card) throw new Error("Respons tanpa 'card': " + JSON.stringify(j).slice(0, 150));
  return j.card;
}

// API memakai "-", tanda hubung Unicode (‐ ‑ ‒ – — ― − －), atau string kosong untuk "kosong";
// DB lama memakai null / []. "ー" (pemanjang vokal Jepang, U+30FC) TIDAK termasuk.
const DASH_ONLY = /^[-\u2010-\u2015\u2212\uFF0D\s]*$/;
const clean = (v) => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return DASH_ONLY.test(s) ? null : s;
};

// API menulis trigger seperti "Draw +10000" / "Front Trigger +10,000";
// DB lama menyimpan hanya nama trigger-nya ("Draw", "Front", dst).
const TRIGGERS = ["Critical", "Draw", "Heal", "Front", "Over", "Stand", "Sentinel"];
function normTrigger(v) {
  const s = clean(v);
  if (!s) return null;
  const hit = TRIGGERS.find((t) => s.toLowerCase().startsWith(t.toLowerCase()));
  if (!hit) console.warn("  ⚠️ trigger tak dikenal:", s);
  return hit || s;
}

/**
 * Meniru cardImageUrl() milik situs resmi (public.js).
 */
function cardImageUrl(picture) {
  if (!picture) return null;
  if (/^https?:\/\//i.test(picture)) return picture;
  if (picture.startsWith("//")) return "https:" + picture;
  if (picture.charAt(0) === "/") return SITE + picture;
  return IMAGE_BASE + picture.split("/").map(encodeURIComponent).join("/");
}

/**
 * Pecah nomor kartu jadi setCode + cardNumber (best-effort, mengikuti contoh di README):
 *   DZ-BT12/001EN → DZ-BT12 + 001      DZ-BT12/EX01EN → EX01
 *   DZ-BT06/SER＋01EN → SER01           G-BT08/Re:01EN → 01
 *   D-BT05/10thSEC01EN → SEC01          BCS2022/V-GM-01EN → 01
 *   D-PR/805-SEN → 805                  EB10/001EN-B → 001
 */
function parseCardCode(no) {
  const s = String(no);
  const i = s.indexOf("/");
  if (i < 0) return { setCode: s, cardNumber: "" };
  const setCode = s.slice(0, i);
  const rest = s
    .slice(i + 1)
    .replace(/^Re:/, "")
    .replace(/^10th/, "")
    .replace(/^V-GM-/, "")
    .replace(/[＋+]/g, "");
  const m = rest.match(/^([A-Za-z]*\d+)/);
  return { setCode, cardNumber: m ? m[1] : rest.replace(/EN.*$/, "") };
}

/**
 * Petakan data kartu API ke skema cards.json.
 *  - imageBase : undefined → pakai aturan situs (cardImageUrl);
 *                string    → imageBase + picture; null → imageUrlEn = null
 *  - kindName  : nama jenis kartu; dibutuhkan untuk item dari endpoint `cards`
 *                (item daftar hanya punya kode angka, bukan card_kind_name)
 */
function mapCard(c, imageBase, kindName) {
  const { setCode, cardNumber } = parseCardCode(c.card_number);
  const rawKind = kindName || c.card_kind_name || null;
  const unitType = rawKind === "Trigger Unit" ? "Normal Unit" : rawKind; // enum DB lama tidak punya "Trigger Unit"
  const grade = clean(c.grade);

  let imageUrlEn;
  if (imageBase === undefined) imageUrlEn = cardImageUrl(c.picture);
  else imageUrlEn = c.picture && imageBase ? imageBase + c.picture : null;

  return {
    enCardNo: c.card_number,
    setCode,
    cardNumber,
    name: c.card_name,
    unitType,
    nations: [clean(c.country), clean(c.country2)].filter(Boolean),
    clan: [clean(c.clan)].filter(Boolean),
    races: [clean(c.tribe)].filter(Boolean), // jangan dipecah: DB lama menyimpan "A/B" sebagai satu string
    grade: grade === null ? null : Number(grade),
    trigger: normTrigger(c.card_trigger),
    rarity: c.rare,
    imageUrlEn,
  };
}

module.exports = {
  SITE, API, IMAGE_BASE,
  apiGet, fetchCard, mapCard, parseCardCode, cardImageUrl, normTrigger, clean, sleep,
};
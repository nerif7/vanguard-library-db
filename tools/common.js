// Helper bersama untuk scraper EN (scrape_en.js / tools/api_lib.js), JP (scrape_jp.js),
// dan tools pengisian data. Tanpa dependensi eksternal.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// API memakai "-", tanda hubung Unicode (‐ ‑ ‒ – — ― − －), atau string kosong untuk "kosong";
// DB lama memakai null / []. "ー" (pemanjang vokal Jepang, U+30FC) TIDAK termasuk.
const DASH_ONLY = /^[-\u2010-\u2015\u2212\uFF0D\s]*$/;
const clean = (v) => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return DASH_ONLY.test(s) ? null : s;
};

// Jenis kartu "Trigger Unit" menurut API (EN / JP).
const TRIGGER_UNIT_KINDS = new Set(["Trigger Unit", "トリガーユニット"]);

/**
 * Bolehkah kartu ini punya trigger? (Bug A, lihat bug-audit.md)
 *
 * Field trigger di API (`card_trigger`) juga berisi teks "gift" milik unit grade 1+ non-trigger
 * (contoh: Normal Unit grade 2 di DZ-BT08 dengan "Over Trigger +100,000,000"). Trigger diterima kalau:
 *   - grade 0 atau grade tidak diketahui (null/undefined), atau
 *   - API secara eksplisit menyebut jenisnya Trigger Unit — ini perlu karena ADA Trigger Unit
 *     grade 3 yang sah (D-VS dan V-era, lihat Bug C di bug-audit.md), atau
 *   - nilainya Sentinel (bukan trigger sungguhan, boleh di grade berapa pun).
 * Kalau jenis kartu tidak diketahui (kind = null), trigger di grade 1+ ditolak.
 */
function canHaveTrigger(grade, kind, trigger) {
  if (trigger && /^sentinel/i.test(String(trigger))) return true;
  if (kind && TRIGGER_UNIT_KINDS.has(kind)) return true;
  return grade === null || grade === undefined || Number(grade) === 0;
}

/**
 * Buat fungsi GET JSON untuk satu base URL API (dipakai EN dan JP).
 * - 404                         → null (data memang tidak ada)
 * - 4xx lain (kecuali 408/429)  → langsung throw (retry tidak akan menolong)
 * - 408 / 429 / 5xx / body bukan JSON / jaringan error → retry dengan back-off, lalu throw
 */
function makeApiGet(baseUrl, { userAgent = "vanguard-library-db/3.0", backoffMs = 2000 } = {}) {
  return async function apiGet(pathAndQuery, retries = 4) {
    let lastErr;
    for (let n = 0; n <= retries; n++) {
      try {
        const res = await fetch(baseUrl + pathAndQuery, {
          headers: { "User-Agent": userAgent, Accept: "application/json" },
        });
        if (res.status === 404) return null;
        if (!res.ok) {
          const err = new Error("HTTP " + res.status);
          if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) err.noRetry = true;
          throw err;
        }
        const text = await res.text();
        try {
          return JSON.parse(text);
        } catch {
          throw new Error("Body bukan JSON: " + text.slice(0, 100).replace(/\s+/g, " "));
        }
      } catch (e) {
        lastErr = e;
        if (e.noRetry) break;
        if (n < retries) await sleep(backoffMs * 2 ** n); // 2s, 4s, 8s, 16s
      }
    }
    throw lastErr;
  };
}

// Kartu bernomor T## (T01, T＋01, ...) yang BUKAN token, walau nomornya seperti token.
const NOT_TOKEN_NAMES = new Set(["Energy"]);

/**
 * unitType EN untuk token. Situs resmi tidak konsisten: sebagian besar token tercatat "Others".
 * Diverifikasi manual 2026-12-13 (lihat bug-audit.md): kartu "Others" adalah Token kalau
 *   - nomornya T## / T＋## (DZ-BT06/T01EN, DZ-TBP02/T＋01EN), atau
 *   - namanya sudah tercatat sebagai Token di DB (salinan PR/EX dari token yang sama),
 * kecuali namanya ada di NOT_TOKEN_NAMES (Energy).
 */
function resolveUnitType(unitType, cardNo, name, knownTokenNames) {
  if (unitType !== "Others" || NOT_TOKEN_NAMES.has(name)) return unitType;
  const num = String(cardNo).split("/")[1] || "";
  if (/^T[＋+]?\d/.test(num)) return "Token";
  if (knownTokenNames && knownTokenNames.has(name)) return "Token";
  return unitType;
}

module.exports = { sleep, DASH_ONLY, clean, canHaveTrigger, TRIGGER_UNIT_KINDS, makeApiGet, resolveUnitType, NOT_TOKEN_NAMES };

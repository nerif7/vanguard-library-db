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

module.exports = { sleep, DASH_ONLY, clean, canHaveTrigger, TRIGGER_UNIT_KINDS };

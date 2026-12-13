// Invarian data cards.json / cards_jp.json. Dijalankan di CI supaya regresi seperti
// Bug A (trigger dari teks gift) atau primary key ganda langsung ketahuan.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const load = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, "..", f), "utf-8").replace(/^﻿/, ""));

// Set yang SUDAH diketahui punya trigger di kartu grade 1+ dan memang dibiarkan:
//   D-VS*, V-SS10, DZ-PS*: Trigger Unit grade 3 yang sah (Bug C)
//   D-PR: D-PR/741EN & 742EN, grade salah di sumber (Bug D)
//   PR (JP): promo PR/0759… grade 3; belum diverifikasi ke API, dipantau lewat diagnose.js
// Set baru yang muncul di sini hampir pasti regresi Bug A.
const KNOWN_HIGH_GRADE_TRIGGER_SETS = {
  en: new Set(["D-VS01", "D-VS02", "D-VS05", "D-VS06", "V-SS10", "DZ-PS01", "DZ-PS02", "DZ-PS03", "D-PR"]),
  jp: new Set(["D-VS01", "D-VS02", "D-VS05", "D-VS06", "DZ-PS01", "DZ-PS02", "DZ-PS03", "PR"]),
};

const DBS = [
  { region: "en", file: "cards.json", key: "enCardNo", image: "imageUrlEn" },
  { region: "jp", file: "cards_jp.json", key: "jpCardNo", image: "imageUrlJp" },
];

for (const db of DBS) {
  const cards = load(db.file);

  test(`${db.file}: array dengan minimal 20.000 kartu`, () => {
    assert.ok(Array.isArray(cards));
    assert.ok(cards.length >= 20000, `hanya ${cards.length}`);
  });

  test(`${db.file}: ${db.key} unik dan selalu diawali setCode/`, () => {
    const seen = new Set();
    for (const c of cards) {
      assert.ok(c[db.key], "kartu tanpa primary key");
      assert.ok(!seen.has(c[db.key]), `${db.key} ganda: ${c[db.key]}`);
      seen.add(c[db.key]);
      assert.ok(c[db.key].startsWith(c.setCode + "/"), `setCode tidak cocok: ${c[db.key]}`);
    }
  });

  test(`${db.file}: field wajib terisi dan bertipe benar`, () => {
    for (const c of cards) {
      const id = c[db.key];
      assert.ok(c.cardNumber, `cardNumber kosong: ${id}`);
      assert.ok(c.unitType, `unitType kosong: ${id}`);
      assert.ok(c[db.image], `${db.image} kosong: ${id}`);
      for (const f of ["nations", "clan", "races"]) assert.ok(Array.isArray(c[f]), `${f} bukan array: ${id}`);
      assert.ok(c.grade === null || Number.isInteger(c.grade), `grade bukan integer: ${id}`);
    }
  });

  test(`${db.file}: tidak ada trigger baru di kartu grade 1+ (Bug A)`, () => {
    const known = KNOWN_HIGH_GRADE_TRIGGER_SETS[db.region];
    const offenders = cards.filter((c) => c.trigger && c.grade > 0 && !known.has(c.setCode));
    assert.deepEqual(offenders.map((c) => `${c[db.key]} (grade ${c.grade}, ${c.trigger})`), []);
  });
}

test("version.json cocok dengan jumlah kartu", () => {
  const v = load("version.json");
  assert.equal(v.cardCount, load("cards.json").length);
  assert.equal(v.cardCountJp, load("cards_jp.json").length);
});

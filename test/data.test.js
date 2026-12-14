// Invarian data cards.json / cards_jp.json. Dijalankan di CI supaya regresi seperti
// Bug A (trigger dari teks gift) atau primary key ganda langsung ketahuan.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const load = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, "..", f), "utf-8").replace(/^﻿/, ""));

// Set yang SUDAH diketahui punya trigger di kartu grade 1+ dan memang sah (Trigger Unit grade 3,
// Bug C di bug-audit.md), diverifikasi manual 2026-12-13:
//   D-VS*, V-SS10, DZ-PS*: EN dan JP
//   PR (JP): promo PR/0759… (Majesty Lord Blaster dkk.), versi trigger dari unit grade 3
// Set baru yang muncul di sini hampir pasti regresi Bug A.
const KNOWN_HIGH_GRADE_TRIGGER_SETS = {
  en: new Set(["D-VS01", "D-VS02", "D-VS05", "D-VS06", "V-SS10", "DZ-PS01", "DZ-PS02", "DZ-PS03"]),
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

test("cards.json: token konsisten (verifikasi manual 2026-12-13)", () => {
  const { NOT_TOKEN_NAMES } = require("../tools/common");
  const cards = load("cards.json");
  const tokenNames = new Set(cards.filter((c) => c.unitType === "Token").map((c) => c.name));
  const bad = cards.filter((c) => c.unitType === "Others" && !NOT_TOKEN_NAMES.has(c.name) &&
    (/^T[＋+]?\d/.test(c.enCardNo.split("/")[1]) || tokenNames.has(c.name)));
  assert.deepEqual(bad.map((c) => `${c.enCardNo} (${c.name})`), []);
  const energyTokens = cards.filter((c) => c.unitType === "Token" && NOT_TOKEN_NAMES.has(c.name));
  assert.deepEqual(energyTokens.map((c) => c.enCardNo), []);
});

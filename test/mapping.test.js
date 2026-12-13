const test = require("node:test");
const assert = require("node:assert/strict");
const { mapCard, parseCardCode, normTrigger, cardImageUrl } = require("../tools/api_lib");
const { keyNo: keyNoEn } = require("../scrape_en");
const { resolveUnitType } = require("../tools/common");
const { parseJpCardCode, mapJpCard, buildKnown, keyNo: keyNoJp } = require("../scrape_jp");

// Peringatan guard trigger tidak perlu memenuhi output test
const quiet = (fn) => {
  const w = console.warn;
  console.warn = () => {};
  try { return fn(); } finally { console.warn = w; }
};

test("parseCardCode (EN): contoh dari dokumentasi", () => {
  const cases = {
    "DZ-BT12/001EN": ["DZ-BT12", "001"],
    "DZ-BT12/EX01EN": ["DZ-BT12", "EX01"],
    "DZ-BT06/SER＋01EN": ["DZ-BT06", "SER01"],
    "G-BT08/Re:01EN": ["G-BT08", "01"],
    "D-BT05/10thSEC01EN": ["D-BT05", "SEC01"],
    "BCS2022/V-GM-01EN": ["BCS2022", "01"],
    "D-PR/805-SEN": ["D-PR", "805"],
    "EB10/001EN-B": ["EB10", "001"],
  };
  for (const [no, [setCode, cardNumber]] of Object.entries(cases)) {
    assert.deepEqual(parseCardCode(no), { setCode, cardNumber }, no);
  }
});

test("parseJpCardCode (JP): spasi dibuang, awalan ordinal dibuang", () => {
  assert.deepEqual(parseJpCardCode("DZ-BT15/001"), { setCode: "DZ-BT15", cardNumber: "001" });
  assert.deepEqual(parseJpCardCode("DZ-BT15/15thSP01"), { setCode: "DZ-BT15", cardNumber: "SP01" });
  assert.deepEqual(parseJpCardCode("D-PR/ 999"), { setCode: "D-PR", cardNumber: "999" });
  assert.deepEqual(parseJpCardCode("DZ-TB02/TRR 01"), { setCode: "DZ-TB02", cardNumber: "TRR01" });
});

test("kunci dedup EN dan JP membuang akhiran salinan dan spasi", () => {
  assert.equal(keyNoEn("G-BT01/088EN PR"), "G-BT01/088ENPR");
  assert.equal(keyNoEn("D-TD01/001EN_2"), "D-TD01/001EN");
  assert.equal(keyNoJp("D-PR/ 999_3"), "D-PR/999");
});

test("normTrigger (EN): hanya nama trigger", () => {
  assert.equal(normTrigger("Draw +10000"), "Draw");
  assert.equal(normTrigger("Front Trigger +10,000"), "Front");
  assert.equal(normTrigger("-"), null);
});

test("cardImageUrl mengikuti aturan situs", () => {
  assert.equal(cardImageUrl("dzbt06/dzbt06_t01.png"), "https://en.cf-vanguard.com/wordpress/wp-content/images/cardlist/dzbt06/dzbt06_t01.png");
  assert.equal(cardImageUrl("//cdn.example/x.png"), "https://cdn.example/x.png");
  assert.equal(cardImageUrl(""), null);
});

const enItem = (over) => ({
  card_number: "ZZ-BT01/001EN", card_name: "Test", card_kind_name: "Normal Unit", grade: "2",
  card_trigger: "Over Trigger +100,000,000", country: "Dragon Empire", country2: "-", clan: "",
  tribe: "Human", rare: "RR", picture: "zz/zz_001.png", ...over,
});

test("mapCard (EN): teks gift di unit grade 1+ tidak jadi trigger (Bug A)", () => {
  const c = quiet(() => mapCard(enItem()));
  assert.equal(c.trigger, null);
  assert.equal(c.grade, 2);
  assert.deepEqual(c.nations, ["Dragon Empire"]);
  assert.deepEqual(c.clan, []);
});

test("mapCard (EN): trigger unit grade 0 dan Trigger Unit grade 3 tetap punya trigger (Bug C)", () => {
  const g0 = mapCard(enItem({ grade: "0", card_kind_name: "Trigger Unit", card_trigger: "Heal +10000" }));
  assert.equal(g0.trigger, "Heal");
  assert.equal(g0.unitType, "Normal Unit");
  const g3 = mapCard(enItem({ grade: "3", card_trigger: "Heal +10000" }), undefined, "Trigger Unit");
  assert.equal(g3.trigger, "Heal");
});

test("mapJpCard (JP): guard trigger sama dengan EN", () => {
  const known = buildKnown([{ unitType: "ノーマルユニット", trigger: "クリティカルトリガー" }]);
  const base = {
    card_number: "ZZ-BT01/ 001", card_name: "テスト", card_kind_name: "ノーマルユニット", grade: "2",
    card_trigger: "クリティカルトリガー＋10000", country: "ドラゴンエンパイア", tribe: "-", rare: "RR", picture: "x.png",
  };
  const bad = quiet(() => mapJpCard(base, known, true));
  assert.equal(bad.trigger, null);
  assert.equal(bad.jpCardNo, "ZZ-BT01/001");
  const ok = mapJpCard({ ...base, grade: "0", card_kind_name: "トリガーユニット" }, known, true);
  assert.equal(ok.trigger, "クリティカルトリガー");
  assert.equal(ok.unitType, "ノーマルユニット");
});

test("resolveUnitType: token EN dari nomor T## atau nama yang sudah Token, kecuali Energy", () => {
  assert.equal(resolveUnitType("Others", "DZ-BT06/T01EN", "Plant"), "Token");
  assert.equal(resolveUnitType("Others", "DZ-TBP02/T＋01EN", "Orpheus (Male)"), "Token");
  assert.equal(resolveUnitType("Others", "DZ-BT17/T01EN", "Energy"), "Others");
  assert.equal(resolveUnitType("Others", "D-PR/772EN", "Persona Shield", new Set(["Persona Shield"])), "Token");
  assert.equal(resolveUnitType("Others", "D-PR/772EN", "Persona Shield"), "Others");
  assert.equal(resolveUnitType("Others", "V-GM/0001EN", "Imaginary Gift Force"), "Others");
  assert.equal(resolveUnitType("Normal Unit", "DZ-BT01/T01EN", "X"), "Normal Unit");
});

test("mapCard (EN): token bernomor T## disimpan sebagai Token", () => {
  const tok = mapCard(enItem({ card_number: "ZZ-BT01/T01EN", card_name: "Plant", card_kind_name: "Others", grade: "0", card_trigger: "" }));
  assert.equal(tok.unitType, "Token");
  const energy = mapCard(enItem({ card_number: "ZZ-BT01/T02EN", card_name: "Energy", card_kind_name: "Others", grade: "-", card_trigger: "" }));
  assert.equal(energy.unitType, "Others");
  const pr = mapCard(enItem({ card_number: "D-PR/999EN", card_name: "Plant", card_kind_name: "Others", grade: "0", card_trigger: "" }), undefined, undefined, { tokenNames: new Set(["Plant"]) });
  assert.equal(pr.unitType, "Token");
});

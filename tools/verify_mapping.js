// Bandingkan hasil API dengan cards.json untuk sampel acak. HANYA MEMBACA, tidak menulis apa pun.
// Pakai:  node tools/verify_mapping.js [jumlahSampel=60] [jedaMs=1500]
const fs = require("fs");
const path = require("path");
const { fetchCard, mapCard, sleep } = require("./api_lib");

const N = Number(process.argv[2] || 60);
const DELAY = Number(process.argv[3] || 1500);

const cards = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "cards.json"), "utf-8"));
const tokenNames = new Set(cards.filter((c) => c.unitType === "Token").map((c) => c.name));

// Sampel acak + pastikan ada kartu multi-nation dan bertrigger
const pick = new Map();
while (pick.size < Math.min(N, cards.length)) {
  const c = cards[Math.floor(Math.random() * cards.length)];
  pick.set(c.enCardNo, c);
}
for (const c of cards.filter((x) => x.nations.length > 1).slice(0, 5)) pick.set(c.enCardNo, c);
for (const c of cards.filter((x) => x.trigger).slice(0, 5)) pick.set(c.enCardNo, c);

const FIELDS = ["name", "unitType", "nations", "clan", "races", "grade", "trigger", "rarity", "setCode", "cardNumber"];
const diffs = {};            // field -> [{no, local, api}]
const notFound = [];
const errors = [];
let ok = 0, done = 0;

(async () => {
  console.log(`Memeriksa ${pick.size} kartu, jeda ${DELAY} ms (~${Math.round((pick.size * DELAY) / 60000)} menit)\n`);

  for (const local of pick.values()) {
    done++;
    if (done % 10 === 0) console.log(`  ... ${done}/${pick.size}`);

    let api;
    try {
      // nomor lokal bisa punya akhiran "_2" (salinan TD); API memakai nomor dasarnya
      api = await fetchCard(local.enCardNo.replace(/_\d+$/, ""));
    } catch (e) {
      errors.push(local.enCardNo + " → " + e.message);
      await sleep(3000);
      continue;
    }
    await sleep(DELAY);

    if (!api) { notFound.push(local.enCardNo); continue; }

    // Turunkan base URL gambar dari kartu ini sendiri
    let base = null, imgOk = true;
    if (local.imageUrlEn && api.picture && local.imageUrlEn.endsWith(api.picture)) {
      base = local.imageUrlEn.slice(0, -api.picture.length);
    } else {
      imgOk = false;
    }

    const m = mapCard(api, base, undefined, { tokenNames });
    let same = imgOk;
    if (!imgOk) (diffs.imageUrlEn ||= []).push({ no: local.enCardNo, local: local.imageUrlEn, api: api.picture });

    for (const k of FIELDS) {
      if (JSON.stringify(m[k]) !== JSON.stringify(local[k])) {
        same = false;
        (diffs[k] ||= []).push({ no: local.enCardNo, local: local[k], api: m[k] });
      }
    }
    if (same) ok++;
  }

  console.log("\n═══════════════════════════════════════");
  console.log(`Sampel: ${pick.size} | persis sama: ${ok} | tidak ditemukan: ${notFound.length} | error: ${errors.length}`);
  if (notFound.length) console.log("\nTidak ditemukan (404):", notFound.slice(0, 15));
  if (errors.length) console.log("\nError (kemungkinan pembatasan laju):", errors.slice(0, 5));
  for (const [k, arr] of Object.entries(diffs)) {
    console.log(`\n── ${k}: ${arr.length} beda`);
    for (const d of arr.slice(0, 5)) {
      console.log("  ", d.no, "| lokal:", JSON.stringify(d.local), "| api:", JSON.stringify(d.api));
    }
  }
})().catch((e) => { console.error("Fatal:", e); process.exit(1); });
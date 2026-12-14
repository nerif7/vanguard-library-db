#!/usr/bin/env node
/**
 * update.js — Auto-update orchestrator untuk vanguard-library-db (EN)
 *
 * Memanggil scrape_en.js (berbasis API resmi), lalu validasi, diagnose, dan version.json.
 *
 * Pakai:
 *   node update.js                        # promo + expansion 180 hari terakhir
 *   node update.js --all                  # semua expansion (sinkronisasi penuh)
 *   node update.js --force-expansion 248  # satu expansion (0 = promo)
 *   node update.js --dry-run              # tampilkan kartu baru, jangan tulis
 *   node update.js --check-only           # exit 0 = up-to-date, 1 = ada kartu baru
 *
 * Opsi: --delay 1500  --recent-days 180  --max-new 5000  --max-existing 100  --force  --skip-image-check
 *
 * Exit code: 0 = sukses (termasuk "tidak ada update"), 1 = ada update (--check-only), 2 = error.
 */

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { run } = require("./scrape_en");

const CARDS_PATH    = path.join(__dirname, "cards.json");
const BACKUP_PATH   = CARDS_PATH + ".backup";
const VERSION_PATH  = path.join(__dirname, "version.json");
const DIAGNOSE_PATH = path.join(__dirname, "tools", "diagnose.js");
const MIN_VALID_CARD_COUNT = 20000;

const args = process.argv.slice(2);
function getArg(flag) {
  const i = args.indexOf(flag);
  return i !== -1 && args[i + 1] !== undefined && !args[i + 1].startsWith("--") ? args[i + 1] : null;
}
const ARG_FORCE_EXP  = getArg("--force-expansion");
const ARG_DRY_RUN    = args.includes("--dry-run");
const ARG_CHECK_ONLY = args.includes("--check-only");

// ── Utilities ────────────────────────────────────────────────────────────────

function validateCardsJson(minCount) {
  if (!fs.existsSync(CARDS_PATH)) return { valid: false, count: 0, reason: "file tidak ada" };
  try {
    const data = JSON.parse(fs.readFileSync(CARDS_PATH, "utf-8"));
    if (!Array.isArray(data)) return { valid: false, count: 0, reason: "bukan array" };
    if (data.length < minCount) return { valid: false, count: data.length, reason: `kurang dari ${minCount} kartu` };
    for (const card of data.slice(0, 10)) {
      if (!card.enCardNo || !card.name) return { valid: false, count: data.length, reason: "ada kartu tanpa enCardNo atau name" };
    }
    const seen = new Set();
    for (const card of data) {
      if (seen.has(card.enCardNo)) return { valid: false, count: data.length, reason: `enCardNo ganda: ${card.enCardNo}` };
      seen.add(card.enCardNo);
    }
    return { valid: true, count: data.length, reason: "OK" };
  } catch (err) {
    return { valid: false, count: 0, reason: `parse error: ${err.message}` };
  }
}

function restoreBackup() {
  if (!fs.existsSync(BACKUP_PATH)) return false;
  try {
    fs.copyFileSync(BACKUP_PATH, CARDS_PATH);
    fs.unlinkSync(BACKUP_PATH);
    return true;
  } catch (err) {
    console.error(`  ❌ Gagal restore backup: ${err.message}`);
    return false;
  }
}

function cleanupBackup() {
  if (fs.existsSync(BACKUP_PATH)) { try { fs.unlinkSync(BACKUP_PATH); } catch {} }
}

/** Read-modify-write supaya field JP dari update_jp.js tidak hilang. */
function generateVersionJson(newSets) {
  try {
    const cards = JSON.parse(fs.readFileSync(CARDS_PATH, "utf-8"));
    let existing = {};
    if (fs.existsSync(VERSION_PATH)) {
      try { existing = JSON.parse(fs.readFileSync(VERSION_PATH, "utf-8")); } catch {}
    }
    const version = {
      lastUpdate:  new Date().toISOString(),
      cardCount:   cards.length,
      newSets,
      cardCountJp: existing.cardCountJp ?? 0,
      newSetsJp:   existing.newSetsJp   ?? [],
    };
    fs.writeFileSync(VERSION_PATH, JSON.stringify(version, null, 2) + "\n");
    console.log(`  ✅ version.json diperbarui (${cards.length} kartu, set: ${newSets.join(", ") || "tidak ada"})`);
  } catch (err) {
    console.warn(`  ⚠️  Gagal generate version.json: ${err.message}`);
  }
}

function runDiagnose() {
  console.log("\n  ▶ Run tools/diagnose.js ...");
  if (!fs.existsSync(DIAGNOSE_PATH)) {
    console.warn(`  ⚠️  ${DIAGNOSE_PATH} tidak ditemukan — diagnose DILEWATI`);
    return false;
  }
  const r = spawnSync("node", [DIAGNOSE_PATH], { stdio: "inherit", encoding: "utf-8" });
  if (r.status !== 0) console.warn(`  ⚠️  diagnose.js selesai dengan exit code ${r.status}`);
  return r.status === 0;
}

/** Nilai GITHUB_OUTPUT harus satu baris (setCode berasal dari data API). */
const oneLine = (s) => String(s).replace(/[\r\n]+/g, " ");

function writeGithubOutput(result, failed) {
  if (!process.env.GITHUB_OUTPUT) return;
  fs.appendFileSync(
    process.env.GITHUB_OUTPUT,
    `new_expansions=${result.addedSets.length}\n` +
    `new_cards=${result.added.length}\n` +
    `new_set_codes=${oneLine(result.addedSets.join(","))}\n` +
    `failed=${failed}\n`
  );
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log("═══════════════════════════════════════════════════");
  console.log("  Vanguard Library — Auto Update Orchestrator (API)");
  console.log("═══════════════════════════════════════════════════\n");

  const opts = {
    delay: Number(getArg("--delay") || 1500),
    recentDays: Number(getArg("--recent-days") || 180),
    maxNew: Number(getArg("--max-new") || 5000),
    maxExisting: Number(getArg("--max-existing") || 100),
    force: args.includes("--force"),
    skipImageCheck: args.includes("--skip-image-check"),
    dryRun: ARG_DRY_RUN || ARG_CHECK_ONLY,
    mode: args.includes("--all") ? "all" : "recent",
  };

  if (ARG_FORCE_EXP !== null) {
    const id = Number(ARG_FORCE_EXP);
    if (!Number.isInteger(id) || id < 0) {
      console.error(`  ❌ --force-expansion harus angka ≥ 0 (diterima: "${ARG_FORCE_EXP}")`);
      process.exit(2);
    }
    opts.mode = id === 0 ? "promo" : "expansion";
    opts.expansion = id;
    console.log(`🎯 Force mode: expansion=${id}${id === 0 ? " (promo)" : ""}\n`);
  }

  let result;
  try {
    result = await run(opts);
  } catch (err) {
    // Sama seperti update_jp.js: scraper menyimpan checkpoint per expansion, jadi progres
    // yang sudah tertulis dan valid dipertahankan. Backup hanya dipulihkan kalau file rusak.
    console.error("\n  ❌ Scrape gagal:", err.message);
    if (!opts.dryRun) {
      const v = validateCardsJson(MIN_VALID_CARD_COUNT);
      if (!v.valid) {
        console.error(`  ❌ cards.json TIDAK VALID: ${v.reason}`);
        console.log(restoreBackup() ? "  🔄 Rollback dari backup berhasil" : "  ❌ Rollback GAGAL — cards.json mungkin korup!");
      } else {
        console.log("  ℹ️  cards.json tetap valid; kemajuan sebelum error dipertahankan (jalankan ulang untuk melanjutkan).");
        cleanupBackup();
        generateVersionJson([]);
      }
    }
    process.exit(2);
  }

  const failed = result.failed.length;
  console.log("\n───────────────────────────────────────────────────");
  console.log(`  Dicek ${result.checked} expansion | kartu baru: ${result.added.length} | gagal: ${failed}`);

  if (ARG_CHECK_ONLY) {
    if (failed) process.exit(2);
    if (result.added.length) {
      console.log(`  Set baru/terisi: ${result.addedSets.join(", ")}`);
      for (const c of result.added.slice(0, 30)) console.log(`     + ${c.enCardNo.padEnd(18)} ${c.name}`);
      console.log("\n  [check-only] ada kartu baru → exit code 1");
      process.exit(1);
    }
    console.log("\n  ✨ Tidak ada update. Database sudah up-to-date.");
    process.exit(0);
  }

  if (ARG_DRY_RUN) {
    for (const c of result.added.slice(0, 30)) console.log(`     + ${c.enCardNo.padEnd(18)} ${c.name}`);
    console.log("\n  [dry-run] tidak ada yang ditulis.");
    process.exit(failed ? 2 : 0);
  }

  // Validasi hasil tulis
  console.log("\nValidate cards.json...");
  const v = validateCardsJson(MIN_VALID_CARD_COUNT);
  if (!v.valid) {
    console.error(`  ❌ cards.json TIDAK VALID: ${v.reason} (${v.count} kartu)`);
    console.log(restoreBackup() ? "  🔄 Rollback dari backup berhasil" : "  ❌ Rollback GAGAL — cards.json mungkin korup!");
    process.exit(2);
  }
  console.log(`  ✅ Valid (${v.count} kartu)`);

  // Force pada expansion yang kosong = kemungkinan ID salah / API berubah, bukan "sukses"
  if (ARG_FORCE_EXP !== null && result.empty.length) {
    console.error(`\n  ❌ API tidak mengembalikan kartu untuk expansion ${ARG_FORCE_EXP}. Periksa ID-nya.`);
    cleanupBackup();
    process.exit(2);
  }

  if (result.added.length === 0) {
    console.log("\n  ✨ Tidak ada kartu baru. Database sudah up-to-date.");
    cleanupBackup();
    writeGithubOutput(result, failed);
    process.exit(failed ? 2 : 0);
  }

  runDiagnose();
  cleanupBackup();
  console.log("\nGenerate version.json");
  generateVersionJson(result.addedSets);
  writeGithubOutput(result, failed);

  console.log("\n═══════════════════════════════════════════════════");
  console.log(`  Selesai. ${result.added.length} kartu baru di ${result.addedSets.length} set.`);
  if (failed) console.log(`  ⚠️  ${failed} expansion gagal — cek log di atas.`);
  console.log("═══════════════════════════════════════════════════");
  process.exit(failed ? 2 : 0);
}

main().catch((err) => {
  console.error("\n💥 Fatal error:", err);
  process.exit(2);
});
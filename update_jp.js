#!/usr/bin/env node
/**
 * update_jp.js — Auto-update orchestrator untuk vanguard-library-db (JP)
 *
 * Memanggil scrape_jp.js (berbasis API resmi), lalu validasi, diagnose, dan version.json (field JP).
 * Tidak melakukan `git pull` (opsi --no-pull tetap diterima supaya workflow lama kompatibel);
 * kalau jalan di lokal, `git pull` dulu sendiri.
 *
 * Pakai:
 *   node update_jp.js                        # expansion 180 hari terakhir + promo
 *   node update_jp.js --all                  # semua expansion + promo
 *   node update_jp.js --force-expansion 296  # satu expansion (0 = promo)
 *   node update_jp.js --dry-run              # tampilkan kartu baru, jangan tulis
 *   node update_jp.js --check-only           # exit 0 = up-to-date, 1 = ada kartu baru
 *
 * Opsi: --delay 1500 (min 1000)  --recent-days 180  --max-new 5000  --max-existing 100
 *       --max-promo 600  --force  --no-pull (diabaikan)
 *
 * Exit code: 0 = sukses (termasuk "tidak ada update"), 1 = ada update (--check-only), 2 = error.
 */

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { run } = require("./scrape_jp");

const CARDS_PATH    = path.join(__dirname, "cards_jp.json");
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
    const data = JSON.parse(fs.readFileSync(CARDS_PATH, "utf-8").replace(/^\uFEFF/, ""));
    if (!Array.isArray(data)) return { valid: false, count: 0, reason: "bukan array" };
    if (data.length < minCount) return { valid: false, count: data.length, reason: `kurang dari ${minCount} kartu` };
    for (const card of data.slice(0, 10)) {
      if (!card.jpCardNo || !card.nameJp) return { valid: false, count: data.length, reason: "ada kartu tanpa jpCardNo atau nameJp" };
    }
    const seen = new Set();
    for (const card of data) {
      if (seen.has(card.jpCardNo)) return { valid: false, count: data.length, reason: `jpCardNo ganda: ${card.jpCardNo}` };
      seen.add(card.jpCardNo);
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

/** Read-modify-write: hanya field JP yang disentuh, field EN dipertahankan. */
function updateVersionJson(newSets, count) {
  try {
    let existing = {};
    if (fs.existsSync(VERSION_PATH)) {
      try { existing = JSON.parse(fs.readFileSync(VERSION_PATH, "utf-8")); } catch {}
    }
    const version = { ...existing, cardCountJp: count, newSetsJp: newSets };
    fs.writeFileSync(VERSION_PATH, JSON.stringify(version, null, 2) + "\n");
    console.log(`  ✅ version.json (field JP) diperbarui: ${count} kartu, set: ${newSets.join(", ") || "tidak ada"}`);
  } catch (err) {
    console.warn(`  ⚠️  Gagal memperbarui version.json: ${err.message}`);
  }
}

function runDiagnose() {
  console.log("\n  ▶ Run tools/diagnose.js --region jp ...");
  if (!fs.existsSync(DIAGNOSE_PATH)) {
    console.warn(`  ⚠️  ${DIAGNOSE_PATH} tidak ditemukan — diagnose DILEWATI`);
    return false;
  }
  const r = spawnSync("node", [DIAGNOSE_PATH, "--region", "jp"], { stdio: "inherit", encoding: "utf-8" });
  if (r.status !== 0) console.warn(`  ⚠️  diagnose.js selesai dengan exit code ${r.status}`);
  return r.status === 0;
}

/** Nilai GITHUB_OUTPUT harus satu baris (setCode berasal dari data API). */
const oneLine = (s) => String(s).replace(/[\r\n]+/g, " ");

function writeGithubOutput(result, failed) {
  if (!process.env.GITHUB_OUTPUT) return;
  fs.appendFileSync(
    process.env.GITHUB_OUTPUT,
    `new_expansions_jp=${result.addedSets.length}\n` +
    `new_cards_jp=${result.added.length}\n` +
    `new_set_codes_jp=${oneLine(result.addedSets.join(","))}\n` +
    `failed_jp=${failed}\n`
  );
}

function listAdded(result) {
  if (result.addedSets.length) console.log(`  Set baru/terisi: ${result.addedSets.join(", ")}`);
  for (const c of result.added.slice(0, 30)) console.log(`     + ${c.jpCardNo.padEnd(18)} ${c.nameJp}`);
  if (result.added.length > 30) console.log(`     ... dan ${result.added.length - 30} lagi`);
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log("═══════════════════════════════════════════════════");
  console.log("  Vanguard Library — JP Auto Update Orchestrator (API)");
  console.log("═══════════════════════════════════════════════════\n");

  const opts = {
    delay: Number(getArg("--delay") || 1500),
    recentDays: Number(getArg("--recent-days") || 180),
    maxNew: Number(getArg("--max-new") || 5000),
    maxExisting: Number(getArg("--max-existing") || 100),
    maxPromo: Number(getArg("--max-promo") || 600),
    force: args.includes("--force"),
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
    console.log(`🎯 Force mode JP: expansion=${id}${id === 0 ? " (promo)" : ""}\n`);
  }

  let result;
  try {
    result = await run(opts);
  } catch (err) {
    console.error("\n  ❌ Scrape gagal:", err.message);
    if (!opts.dryRun) {
      const v = validateCardsJson(MIN_VALID_CARD_COUNT);
      if (!v.valid) {
        console.error(`  ❌ cards_jp.json TIDAK VALID: ${v.reason}`);
        console.log(restoreBackup() ? "  🔄 Rollback dari backup berhasil" : "  ❌ Rollback GAGAL — cards_jp.json mungkin korup!");
      } else {
        console.log("  ℹ️  cards_jp.json tetap valid; kemajuan sebelum error dipertahankan (jalankan ulang untuk melanjutkan).");
        cleanupBackup();
        updateVersionJson([], v.count);
      }
    }
    process.exit(2);
  }

  const failed = result.failed.length;
  console.log("\n───────────────────────────────────────────────────");
  console.log(`  Dicek ${result.checked} target | kartu baru: ${result.added.length} | gagal/diblokir: ${failed}`);

  if (ARG_CHECK_ONLY) {
    if (failed) process.exit(2);
    if (result.added.length) {
      listAdded(result);
      console.log("\n  [check-only] ada kartu baru → exit code 1");
      process.exit(1);
    }
    console.log("\n  ✨ Tidak ada update. Database JP sudah up-to-date.");
    process.exit(0);
  }

  if (ARG_DRY_RUN) {
    listAdded(result);
    console.log("\n  [dry-run] tidak ada yang ditulis.");
    process.exit(failed ? 2 : 0);
  }

  // Validasi hasil tulis
  console.log("\nValidate cards_jp.json...");
  const v = validateCardsJson(MIN_VALID_CARD_COUNT);
  if (!v.valid) {
    console.error(`  ❌ cards_jp.json TIDAK VALID: ${v.reason} (${v.count} kartu)`);
    console.log(restoreBackup() ? "  🔄 Rollback dari backup berhasil" : "  ❌ Rollback GAGAL — cards_jp.json mungkin korup!");
    process.exit(2);
  }
  console.log(`  ✅ Valid (${v.count} kartu)`);

  // Force pada target kosong = ID salah / API berubah, bukan "sukses"
  if (ARG_FORCE_EXP !== null && result.empty.length) {
    console.error(`\n  ❌ API tidak mengembalikan kartu untuk expansion ${ARG_FORCE_EXP}. Periksa ID-nya.`);
    cleanupBackup();
    process.exit(2);
  }

  if (result.added.length === 0) {
    console.log("\n  ✨ Tidak ada kartu baru. Database JP sudah up-to-date.");
    cleanupBackup();
    writeGithubOutput(result, failed);
    process.exit(failed ? 2 : 0);
  }

  runDiagnose();
  cleanupBackup();
  console.log("\nUpdate version.json (field JP)");
  updateVersionJson(result.addedSets, v.count);
  writeGithubOutput(result, failed);

  console.log("\n═══════════════════════════════════════════════════");
  console.log(`  Selesai. ${result.added.length} kartu baru di ${result.addedSets.length} set.`);
  if (result.warnings.length) console.log(`  ℹ️  ${result.warnings.length} peringatan — lihat log di atas.`);
  if (failed) console.log(`  ⚠️  ${failed} target gagal/diblokir — cek log di atas.`);
  console.log("═══════════════════════════════════════════════════");
  process.exit(failed ? 2 : 0);
}

main().catch((err) => {
  console.error("\n💥 Fatal error:", err);
  process.exit(2);
});
# 🃏 Vanguard Library DB

Database kartu Cardfight!! Vanguard dari situs resmi EN & JP, diambil lewat API resmi masing-masing situs. Self-maintaining, auto-update mingguan, dengan web viewer untuk verifikasi.

[![Auto-update](https://img.shields.io/badge/auto--update-weekly-success)](https://github.com/nerif7/vanguard-library-db/actions)
[![DB Viewer](https://img.shields.io/badge/viewer-live-blue)](https://nerif7.github.io/vanguard-library-db/)
[![EN Cards](https://img.shields.io/badge/EN%20cards-26%2C886-green)](https://github.com/nerif7/vanguard-library-db/blob/main/cards.json)
[![JP Cards](https://img.shields.io/badge/JP%20cards-30%2C128-orange)](https://github.com/nerif7/vanguard-library-db/blob/main/cards_jp.json)

---

## 🌐 Live Resources

| Resource | URL |
|---|---|
| **DB Viewer** | https://nerif7.github.io/vanguard-library-db/ |
| **Raw `cards.json` (EN)** | https://raw.githubusercontent.com/nerif7/vanguard-library-db/main/cards.json |
| **Raw `cards_jp.json` (JP)** | https://raw.githubusercontent.com/nerif7/vanguard-library-db/main/cards_jp.json |
| **Raw `version.json`** | https://raw.githubusercontent.com/nerif7/vanguard-library-db/main/version.json |
| **Last update API** | https://api.github.com/repos/nerif7/vanguard-library-db/commits?path=cards.json&per_page=1 |

---

## 📦 Output

Dua file output: **`cards.json`** (EN, ~12 MB, 26.886 kartu) dan **`cards_jp.json`** (JP, ~14 MB, 30.128 kartu). Ukuran file berupa perkiraan. Jumlah kartu per 13 Des 2026.

### EN Schema (`cards.json`)

```jsonc
{
  "enCardNo":   "DZ-BT12/001EN",       // Card code lengkap (primary key)
  "setCode":    "DZ-BT12",              // Set prefix
  "cardNumber": "001",                  // Nomor kartu dalam set
  "name":       "Enma Stealth Rogue, Mujinlord",
  "unitType":   "G Unit",               // 9 nilai enum (lihat bawah)
  "nations":    ["Dragon Empire"],      // Array, support dual-nation; [] = nationless
  "clan":       ["Nubatama"],           // Array; mostly kosong era V+
  "races":      ["Demon"],              // Array
  "grade":      4,                      // 0–10 (Grade 10 = Calamity card)
  "trigger":    null,                   // Critical / Draw / Heal / Front / Over / Stand / null
  "rarity":     "RRR",                  // RRR, RR, R, C, SP, SSR, FR, FFR, SCR, GR, PR, dll
  "imageUrlEn": "https://en.cf-vanguard.com/..."
}
```

### JP Schema (`cards_jp.json`)

```jsonc
{
  "jpCardNo":   "DZ-BT12/001",         // Card code JP (primary key)
  "setCode":    "DZ-BT12",
  "cardNumber": "001",
  "nameJp":     "閻魔忍竜 ムジンロード",  // Nama JP
  "unitType":   "Gユニット",             // Nilai JP (lihat enum di bawah)
  "nations":    ["ドラゴンエンパイア"],   // Nama nation JP; [] = nationless
  "clan":       ["沼地の魔神官"],
  "races":      ["デーモン"],
  "grade":      4,
  "trigger":    null,                   // Nilai JP (ヒールトリガー, クリティカルトリガー, スタンドトリガー, dll)
  "rarity":     "RRR",
  "imageUrlJp": "https://cf-vanguard.com/..."
}
```

### Enum `unitType`

**EN:** `Normal Unit` · `G Unit` · `Normal Order` · `Set Order` · `Blitz Order` · `Trigger Order` · `Token` · `Ride Deck Crest` · `Others`

**JP:** `ノーマルユニット` · `Gユニット` · `ノーマルオーダー` · `セットオーダー` · `ブリッツオーダー` · `トリガーオーダー` · `必殺技` · `ライドデッキクレスト` · `その他`

### Enum `trigger`

**EN:** `Critical` · `Draw` · `Heal` · `Front` · `Over` · `Stand` · `null`

**JP:** `クリティカルトリガー` · `ドロートリガー` · `ヒールトリガー` · `フロントトリガー` · `オーバートリガー` · `スタンドトリガー` · `null`

### Konvensi Data

Saat memetakan data API ke skema di atas, scraper menerapkan aturan berikut supaya kartu baru konsisten dengan data lama:

- **Nilai kosong**: `"-"`, semua tanda hubung Unicode (`‐ ‑ ‒ – — ― − －`), dan string kosong menjadi `null` atau `[]`. Pemanjang vokal Jepang `ー` tidak ikut dihapus.
- **Trigger**: akhiran angka dibuang (`Draw +10000` → `Draw`, `クリティカルトリガー＋10000` → `クリティカルトリガー`).
- **`unitType`**: `Trigger Unit` / `トリガーユニット` dari API ditulis sebagai `Normal Unit` / `ノーマルユニット`.
- **Token (EN)**: situs resmi mencatat sebagian besar token sebagai `Others`. Kartu `Others` bernomor `T##`/`T＋##`, atau yang namanya sudah `Token` di DB, disimpan sebagai `Token`. Pengecualian: `Energy` tetap `Others` (`resolveUnitType()` di `tools/common.js`). JP tidak diubah: token tetap `その他`, sesuai data situs resmi JP.
- **`races`**: disimpan sebagai satu string, tidak dipecah (`"Chrono Dragon/Zodiac Time Beast"` tetap satu entri).
- **Nomor kartu JP**: spasi dibuang (`D-PR/ 999` → `D-PR/999`), dan awalan tahun dibuang dari `cardNumber` (`15thSP01` → `SP01`). Selain itu `cardNumber` JP mengikuti nomor resmi: penanda rarity dan awalan tetap ada (`MSR極01`, `SER＋01`, `Re:01`). Ini berbeda dengan EN, yang membuangnya (`SER01`, `01`).
- **Spasi di primary key lama** (`G-BT07/001EN SGR`, `DZ-TB02/TRR 01`) sengaja dibiarkan apa adanya supaya kode yang sudah dipakai consumer tidak berubah. Pencocokan kartu baru tetap mengabaikan spasi.
- **Kartu tersembunyi** (`disp_flg` = false di situs) tidak ikut diambil.
- **Kartu kolaborasi**: nama grup (mis. Morfonica, RAISE A SUILEN) kadang tercatat di `clan`, kadang di `races`. Kedua sumber tidak konsisten, jadi nilai ini tidak diubah otomatis.

### Coverage (per 13 Des 2026)

**EN (`cards.json`)**

| Field | Coverage | Catatan |
|---|---|---|
| `unitType` | ~100% | |
| `imageUrlEn` | 100% | |
| `nations` | 94.4% | Sisanya legitimate nationless (Calamity, BanG Dream collab, Cray Elemental, Order, Token) |
| `races` | 90.1% | |
| `grade` | 97.8% | Order/Token/Ride Deck Crest tidak punya grade |
| `clan` | 50.0% | Era V+ mostly tidak punya clan |
| `trigger` | ~13.4% | Hanya trigger units |

**JP (`cards_jp.json`)**

| Field | Coverage | Catatan |
|---|---|---|
| `unitType` | ~100% | |
| `imageUrlJp` | 100% | |
| `nations` | 93.1% | Legitimate nationless: Order, Token, Elemental, Collab |
| `races` | 89.8% | |
| `grade` | 96.7% | |
| `trigger` | ~14.6% | |
| `clan` | 45.2% | Era V+ mostly tidak punya clan |

Angka `trigger` dihitung dari hasil `diagnose.js` ditambah isian trigger terbaru. Jalankan `node tools/diagnose.js` (dan `--region jp`) untuk angka terkini.

> **Catatan nationless:** Cards dengan `nations: []` memang tidak punya nation (bukan data hilang). Contoh: ライトエレメンタル パチリ, 伝説のファイター DAIGO. Gunakan filter ini untuk menemukan kartu seperti Elemental, Order, dan collab cards.

---

## 🤖 Auto-Update

Database **otomatis di-update mingguan** via GitHub Actions, mencakup EN dan JP dalam satu workflow:

- **⏰ Cron**: Setiap Senin 06:00 WIB (Minggu 23:00 UTC)
- **🖱️ Manual**: Trigger via tab Actions (ada input `force_expansion`, `force_expansion_jp`, dan `dry_run`)
- **🔄 Incremental**: Hanya mengecek promo dan expansion yang dirilis dalam 180 hari terakhir. Sinkronisasi penuh lewat `--all`.
- **➕ Hanya menambah**: Kartu yang sudah ada tidak pernah ditimpa atau dihapus. Kartu baru ditambahkan di akhir file.

### Cara Kerja

```
Cron trigger
    ├── EN job (update.js → scrape_en.js)
    │     1. Fetch daftar expansion dari API (en-api/products)
    │     2. Target: promo (expansion 0) + expansion rilis ≤ 180 hari (semua dengan --all)
    │     3. Ambil daftar kartu per target (en-api/cards, 60 per halaman)
    │     4. Bandingkan card_number dengan cards.json: hanya yang BELUM ada yang ditambahkan
    │     5. Backup cards.json (defensive)
    │     6. Tambahkan kartu baru (checkpoint tiap expansion)
    │     7. Validate (min 20k kartu, tanpa duplikat) + diagnose
    │     8. Update version.json, commit + push
    │
    └── JP job (update_jp.js → scrape_jp.js)
          1. git pull oleh workflow (update_jp.js tidak menarik sendiri)
          2. Fetch daftar expansion dari API JP (card-list-user/products)
          3. Target: expansion rilis ≤ 180 hari + promo (card-pr-user/list)
          4. Ambil daftar kartu (card-list-user/list, 100 per halaman)
          5. Bandingkan nomor kartu (spasi dibuang) dengan cards_jp.json
          6. Ambil detail tiap kartu baru (card-list-user/detail; sumber `races`)
          7. Validate + diagnose, update version.json (field JP)
          8. Commit + push
```

### Safeguards

- ✅ **Backup** sebelum scrape: auto-restore kalau validation gagal
- ✅ **Validation**: minimum 20k kartu, sampel field, dan tidak ada nomor kartu ganda, sebelum commit
- ✅ **Hanya menambah**: tidak ada penimpaan atau penghapusan data lama
- ✅ **Format file dipertahankan**: indentasi, CRLF/LF, dan newline akhir sama persis dengan file asli
- ✅ **Pengaman duplikasi**: berhenti kalau terlalu banyak kartu "baru" masuk ke set yang sudah ada (`--max-existing` 100 per expansion), total melebihi `--max-new` (5000), atau promo JP melebihi `--max-promo` (600). Tanda format nomor kartu API berubah.
- ✅ **Gagal keras kalau daftar expansion kosong** (kurang dari 50), bukan melapor "up-to-date"
- ✅ **Pemeriksaan format URL gambar** terhadap data lama sebelum menulis
- ✅ **Kemajuan sebagian tetap di-commit**: exit code ditangkap, expansion yang berhasil tidak hilang kalau satu target gagal. Job ditandai gagal di akhir.
- ✅ **Jeda antar request** default 1500 ms (JP otomatis dinaikkan ke minimum 1000 ms). 350 ms terbukti kena pembatasan laju.
- ✅ **Concurrency lock**: cegah dua run jalan bersamaan
- ✅ **Retry push**: handle race condition kalau ada concurrent commit

### Manual Trigger

1. Buka [Actions tab](https://github.com/nerif7/vanguard-library-db/actions/workflows/auto-update.yml)
2. Klik **Run workflow**
3. Input tersedia (semua opsional, kosongkan untuk auto-detect):
   - **`force_expansion`**: scrape expansion EN tertentu (ID dari API; `0` = kartu promo)
   - **`force_expansion_jp`**: scrape expansion JP tertentu (ID dari API JP, mis. `296` = DZ-BT15; `0` = promo)
   - **`dry_run`**: preview saja, tidak commit

---

## 🌐 Web Viewer

Live web viewer untuk verifikasi database: **[nerif7.github.io/vanguard-library-db](https://nerif7.github.io/vanguard-library-db/)**

**Features:**
- 🔍 Browse + filter (set, nation, unit type, trigger, search)
- 🎴 Preview kartu dengan gambar + semua field
- 📊 Stats per set (coverage % untuk 6 field: image, unitType, nations, rarity, clan, races)
- ⚡ Virtualized list (handle 26k–30k+ kartu tanpa lag)
- 🕒 Last update info dari GitHub commit API

Auto-deploy via GitHub Actions setiap push ke `viewer/`.

---

## 🛠️ Tools

| Script | Fungsi |
|---|---|
| [`scrape_en.js`](scrape_en.js) | EN scraper, memakai API resmi en.cf-vanguard.com (`/manage/en-api`) |
| [`scrape_jp.js`](scrape_jp.js) | JP scraper, memakai API resmi cf-vanguard.com (`/manage`) |
| [`update.js`](update.js) | EN auto-update orchestrator: scrape, validasi, diagnose, `version.json` |
| [`update_jp.js`](update_jp.js) | JP auto-update orchestrator (cara kerja sama) |
| [`tools/api_lib.js`](tools/api_lib.js) | Modul EN: akses API (retry + back-off), pemetaan ke skema, `parseCardCode()` |
| [`tools/diagnose.js`](tools/diagnose.js) | Quality checker: coverage report per field, per set |
| [`tools/fix_data.js`](tools/fix_data.js) | In-place fixer untuk data yang sudah ada (no re-scrape) |
| [`tools/verify_update.js`](tools/verify_update.js) | Bandingkan isi `cards*.json` dengan versi di git: kartu hilang, berubah, ganda, urutan |
| [`tools/verify_mapping.js`](tools/verify_mapping.js) | Cocokkan pemetaan API ke `cards.json` pada sampel acak |
| [`tools/audit_fill.js`](tools/audit_fill.js) | Audit field kosong terhadap data API (hanya membaca; menyimpan cache di `cache/`) |
| [`tools/fill_empty.js`](tools/fill_empty.js) | Isi field `trigger` (EN & JP) dan `races` (EN) yang kosong dari cache audit; dry-run secara default |
| [`tools/common.js`](tools/common.js) | Helper bersama EN + JP: `makeApiGet()`, `clean()`, guard `canHaveTrigger()` |

### Usage

#### EN: Auto-update (incremental)

```bash
node update.js                        # promo + expansion rilis ≤ 180 hari
node update.js --dry-run              # preview, tidak menulis apa pun
node update.js --check-only           # exit 0 = up-to-date, 1 = ada kartu baru, 2 = error
node update.js --all                  # semua expansion (sinkronisasi penuh)
node update.js --force-expansion 248  # satu expansion (0 = promo)
node update.js --delay 1500           # jeda ms antar request (default 1500; jangan di bawah ±1000)
node update.js --recent-days 180      # jendela "terbaru" (default 180 hari)
node update.js --max-new 5000         # batas total kartu baru per run
node update.js --max-existing 100     # batas kartu baru per expansion yang masuk ke set lama
node update.js --force                # abaikan batas di atas
node update.js --skip-image-check     # lewati pemeriksaan format URL gambar
```

#### JP: Auto-update (incremental)

```bash
node update_jp.js                        # expansion rilis ≤ 180 hari + promo
node update_jp.js --dry-run              # preview, tidak menulis apa pun
node update_jp.js --check-only           # exit 0 = up-to-date, 1 = ada kartu baru, 2 = error
node update_jp.js --all                  # semua expansion + promo
node update_jp.js --force-expansion 296  # satu expansion (ID dari API JP; 0 = promo)
node update_jp.js --max-promo 600        # batas kartu promo baru per run
# Opsi lain sama seperti EN. --no-pull diterima tapi diabaikan.
```

#### Scraper langsung (tanpa validasi & version.json)

```bash
node scrape_en.js --expansion 248 --dry-run   # 1 expansion EN (0 = promo)
node scrape_en.js --promo                     # hanya promo EN
node scrape_en.js --all                       # semua expansion EN (±15–20 menit)

node scrape_jp.js --expansion 296 --dry-run   # 1 expansion JP
node scrape_jp.js --promo                     # hanya promo JP (alias: --pr-only)
node scrape_jp.js --all                       # semua expansion JP + promo (±20 menit, + 1,5 detik per kartu baru)
```

Scraper hanya **menambah** ke file yang sudah ada dan tidak bisa membangun database dari nol. Tidak ada `--resume` dan tidak ada `--retry-failed`: prosesnya idempotent dan kemajuan disimpan berkala, jadi cukup jalankan perintah yang sama lagi kalau terputus.

#### Maintenance (EN + JP)

```bash
# Diagnose
node tools/diagnose.js                          # coverage seluruh EN DB
node tools/diagnose.js --region jp              # coverage seluruh JP DB
node tools/diagnose.js --set DZ-BT12            # filter per set (EN)
node tools/diagnose.js --region jp --set DZ-BT12
node tools/diagnose.js --list                   # list semua setCode

# Fix data in-place
node tools/fix_data.js --dry-run                # preview EN (tanpa write)
node tools/fix_data.js                          # apply fix EN
node tools/fix_data.js --region jp --dry-run    # preview JP
node tools/fix_data.js --region jp              # apply fix JP

# Fix 1: hapus duplikat clan dari nations[]
# Fix 2: re-parse setCode + cardNumber
# Fix 3: hapus duplikat _N suffix (TD copies bug)
# Fix 4: strip Unicode-dash entries dari nations[] (nationless normalization)
```

#### Verifikasi hasil update

```bash
node tools/verify_update.js cards.json origin/main      # ref bisa HEAD, INDEX, origin/main, hash commit
node tools/verify_update.js cards_jp.json origin/main
node tools/verify_mapping.js 60 1500                    # sampel acak vs API: jumlah kartu, jeda ms
git diff --stat                                         # update normal hanya menambah baris, tidak menulis ulang file
```

`verify_update.js` dibuat untuk update yang hanya menambah. Kalau ada kartu yang berubah (mis. setelah `fill_empty.js`), ia akan memperingatkan; itu wajar, periksa daftar `BERUBAH`-nya.

#### Test

```bash
node --test                                  # unit test + invarian data (tanpa jaringan, ±1 detik)
```

`test/data.test.js` memeriksa `cards*.json`: primary key unik, field wajib terisi, dan tidak ada trigger di kartu grade 1+ di luar set yang sudah diketahui sah (Bug A/C/D di [`bug-audit.md`](bug-audit.md)). Workflow `test.yml` menjalankannya di setiap push/PR; workflow auto-update juga menjalankannya (tidak memblokir commit).

#### Isi field kosong

```bash
node tools/audit_fill.js en                  # ambil daftar API ke cache/ + laporan (±17 menit, hanya membaca)
node tools/audit_fill.js jp
node tools/fill_empty.js en                  # dry-run
node tools/fill_empty.js en --stand --write  # tulis (termasuk trigger Stand)
node tools/fill_empty.js jp --stand
```

Aturan `fill_empty.js`: hanya mengisi field yang kosong, tidak pernah menimpa. `nations`, `clan`, dan `grade` tidak disentuh. Trigger untuk kartu grade 1+ tidak diisi otomatis (teks gift di API, Bug A); kartu itu hanya dilaporkan untuk dicek manual. `races` hanya untuk EN dan hanya kartu unit non-kolaborasi (daftar kartu API JP tidak memuat `tribe`). Hasil tulis diverifikasi sebelum menggantikan file asli, dan file asli disalin ke `<file>.bak` (hapus sebelum commit).

#### Debug satu kartu (langsung ke API)

```bash
# EN
curl "https://en.cf-vanguard.com/manage/en-api/card?cardno=DZ-BT12%2F001EN"

# JP
curl "https://cf-vanguard.com/manage/card-list-user/detail?cardno=DZ-BT15%2F001&defer_nav=1"
```

---

## 📋 Card Code Format

### EN

Parser: [`parseCardCode()`](tools/api_lib.js)

| Format | Contoh | setCode | cardNumber |
|---|---|---|---|
| Regular | `DZ-BT12/001EN` | `DZ-BT12` | `001` |
| EX cards | `DZ-BT12/EX01EN` | `DZ-BT12` | `EX01` |
| B/W variant (pre-V Bermuda Duo) | `EB10/001EN-B` | `EB10` | `001` |
| Special variant | `D-BT11/EX01EN-S` | `D-BT11` | `EX01` |
| BCS Imaginary Gift | `BCS2022/V-GM-01EN` | `BCS2022` | `01` |
| 10th Anniversary | `D-BT05/10thSEC01EN` | `D-BT05` | `SEC01` |
| Sneak preview | `D-PR/805-SEN` | `D-PR` | `805` |
| DZ Special enhanced | `DZ-BT06/SER＋01EN` | `DZ-BT06` | `SER01` |
| G era Reborn | `G-BT08/Re:01EN` | `G-BT08` | `01` |
| G era Special | `G-CB03/S01EN WSP` | `G-CB03` | `S01` |
| Alt rarity | `G-BT01/088EN PR` | `G-BT01` | `088` |
| Hot-stamped | `V-EB11/001EN (Hot-stamped ver.)` | `V-EB11` | `001` |

### JP

Parser: `parseJpCardCode()` di [`scrape_jp.js`](scrape_jp.js)

| Format | Contoh | setCode | cardNumber |
|---|---|---|---|
| Regular | `DZ-BT15/001` | `DZ-BT15` | `001` |
| Alt / SP | `DZ-BT15/15thSP01` | `DZ-BT15` | `SP01` |
| Promo lama (API memakai spasi) | `D-PR/ 999` → `D-PR/999` | `D-PR` | `999` |

---

## 📂 Repo Structure

```
vanguard-library-db/
├── cards.json                 # 📦 Output EN (~12 MB, 26k+ kartu)
├── cards_jp.json              # 📦 Output JP (~14 MB, 30k+ kartu)
├── version.json               # 🏷️ Metadata update (lastUpdate, cardCount, newSets; field JP terpisah)
│
├── scrape_en.js               # 🌐 EN scraper (API en.cf-vanguard.com)
├── scrape_jp.js               # 🌐 JP scraper (API cf-vanguard.com)
├── update.js                  # 🤖 EN auto-update orchestrator
├── update_jp.js               # 🤖 JP auto-update orchestrator
│
├── tools/
│   ├── api_lib.js             # 🔌 Akses API + pemetaan EN (dipakai scrape_en.js)
│   ├── diagnose.js            # 📊 Quality checker (EN + JP via --region jp)
│   ├── fix_data.js            # 🔧 In-place fixer (EN + JP via --region jp)
│   ├── verify_update.js       # ✅ Bandingkan isi dengan versi di git
│   ├── verify_mapping.js      # ✅ Cocokkan pemetaan API ↔ cards.json
│   ├── audit_fill.js          # 🔍 Audit field kosong (cache di cache/)
│   ├── fill_empty.js          # 🩹 Isi trigger/races yang kosong
│   └── common.js              # 🧩 Helper bersama EN + JP (API, clean, guard trigger)
│
├── test/                      # 🧪 node --test: unit test + invarian data
│
├── viewer/                    # 🌐 Web DB viewer (GitHub Pages)
│   ├── index.html
│   ├── viewer.css
│   ├── viewer.js              # EN viewer
│   ├── viewer_jp.js           # JP viewer
│   └── .nojekyll
│
├── .github/workflows/
│   ├── auto-update.yml        # ⏰ Weekly cron (EN + JP jobs)
│   └── deploy-viewer.yml      # 🚀 Deploy viewer to Pages
│
├── cache/                     # (di-gitignore) hasil audit_fill.js
└── README.md
```

---

## 🔌 Konsumsi Data

### Browser / Web App

```js
// EN cards
const enCards = await fetch(
  "https://raw.githubusercontent.com/nerif7/vanguard-library-db/main/cards.json"
).then(r => r.json());

// JP cards
const jpCards = await fetch(
  "https://raw.githubusercontent.com/nerif7/vanguard-library-db/main/cards_jp.json"
).then(r => r.json());

console.log(`EN: ${enCards.length} cards, JP: ${jpCards.length} cards`);
```

### Cek Update Tersedia

Cara ringan: baca `version.json` (beberapa baris, tanpa mengunduh 12+ MB):

```js
const v = await fetch(
  "https://raw.githubusercontent.com/nerif7/vanguard-library-db/main/version.json"
).then(r => r.json());
// v.cardCount, v.cardCountJp, v.newSets, v.newSetsJp, v.lastUpdate
```

Atau lewat commit API:

```js
const res = await fetch(
  "https://api.github.com/repos/nerif7/vanguard-library-db/commits?path=cards.json&per_page=1",
  { headers: { Accept: "application/vnd.github+json" } }
);
const data = await res.json();
const lastSha  = data[0]?.sha;
const lastDate = data[0]?.commit?.committer?.date;
```

Bandingkan `lastSha` dengan SHA yang disimpan lokal untuk tahu apakah ada update.

### Filter Nationless Cards

```js
// Cards tanpa nation (Elemental, Order, collab, dll)
const nationless = cards.filter(c => c.nations.length === 0);

// Kartu dengan nation tertentu
const dragEmpire = cards.filter(c => c.nations.includes("Dragon Empire"));
```

> **Penting:** Nationless cards disimpan sebagai `nations: []` (array kosong), bukan `null` atau `["-"]`. Semua Unicode-dash variants (`‐`, `–`, `—`, `−`) dinormalisasi ke array kosong.

### Aplikasi yang Menggunakan DB Ini

- **[vg_collection_tauri](https://github.com/nerif7/vg_collection_tauri)**: Cardfight!! Vanguard collection manager (Tauri + TypeScript). Support EN + JP databases, hybrid offline-first loader, virtualized list 27k+ cards. Filter trigger dibangun dari data, jadi nilai baru seperti `Stand` muncul otomatis.
- **[tcg_library](https://github.com/nerif7/tcg_library)**: Electron version (stable). Collection tracker dengan autocomplete dan multi-nation support.

---

## ⚠️ Batasan yang Diketahui

- **Jendela 180 hari**: update normal hanya mengecek expansion yang dirilis 180 hari terakhir dan promo. Kartu yang ditambahkan belakangan ke set yang lebih lama baru terdeteksi lewat `--all`.
- **`races` JP**: daftar kartu API JP tidak memuat `tribe`, jadi `races` hanya terisi untuk kartu baru (lewat endpoint detail). Kartu lama dengan `races` kosong tidak dilengkapi otomatis.
- **Kartu kolaborasi**: nama grup kadang berada di `clan`, kadang di `races`, dan tidak diseragamkan.
- **Trigger bernilai `P`** di API EN (kartu grade 3 bertanda Persona Ride, mis. `D-PR/274EN`) bukan jenis trigger dan dibiarkan `null`.
- **Pembatasan laju**: API dibuat untuk situs resmi sendiri. Jangan paralel dan jangan menurunkan jeda di bawah ±1 detik.

---

## 🔄 Catatan Migrasi API (Des 2026)

Situs resmi EN dan JP memuat daftar kartunya lewat API (halaman HTML hanya kerangka), sehingga scraper berbasis HTML lama tidak lagi menangkap promo dan set terbaru. Seluruh scraper ditulis ulang untuk memakai API:

- deteksi kartu baru berdasarkan nomor kartu, bukan lagi membandingkan `setCode` atau jumlah kartu;
- promo diambil lewat expansion `0` (EN) dan `card-pr-user/list` (JP);
- semua perubahan hanya menambah data dan mempertahankan format file.

---

## ⚙️ Tech Stack

- **Node.js 22+** (memakai `fetch` dan `node --test` bawaan; tidak ada NPM dependency). CI memakai Node 24.
- **GitHub Actions** untuk automation (EN + JP weekly jobs)
- **GitHub Pages** untuk hosting viewer
- **Vanilla JS + CSS** untuk viewer (no frameworks)

---

## 🤝 Contributing

Repo ini personal project, tapi feedback / bug report welcome via [Issues](https://github.com/nerif7/vanguard-library-db/issues).

Kalau menemukan kartu dengan field kosong yang mencurigakan, cek data mentah dari API dan sertakan hasilnya di issue:

```bash
curl "https://en.cf-vanguard.com/manage/en-api/card?cardno=CARD-CODE%2FHERE"
node tools/diagnose.js --set SET-CODE
```

---

## 📝 Lisensi & Atribusi

Data kartu (nama, gambar, efek) adalah **milik Bushiroad**. Repo ini hanya menyediakan database untuk keperluan personal: collection tracker, deck builder reference, dll.

Source data:
- EN: [en.cf-vanguard.com](https://en.cf-vanguard.com) — official Cardfight!! Vanguard English website
- JP: [cf-vanguard.com](https://cf-vanguard.com) — official Cardfight!! Vanguard JP website

Code di repo ini (scraper, tools, viewer) MIT licensed, lihat [LICENSE](LICENSE).

---

<p align="center">
<sub>Built with ❤️ for the Vanguard community · Auto-maintained since May 2026</sub>
</p>
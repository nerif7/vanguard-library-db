# CLAUDE.md — Vanguard Library DB

## Project Overview

A self-maintaining **Cardfight!! Vanguard card database** built from the official EN and JP sites' JSON APIs. Card data is stored as two public JSON files and browsed with a viewer on GitHub Pages. `README.md` is the full reference (in Indonesian); this file is the short version for working on the code.

- **Live viewer:** https://nerif7.github.io/vanguard-library-db/
- **Data:** `cards.json` (EN, ~26.9k cards) and `cards_jp.json` (JP, ~30.1k cards) in the repo root; `version.json` holds counts and the last update
- **Auto-update:** weekly via GitHub Actions (Sunday 23:00 UTC), EN job then JP job

---

## Tech Stack

| Layer | Tech | Notes |
|-------|------|-------|
| Runtime | Node.js 22+ (CI: 24) | Zero NPM dependencies; built-in `fetch` and `node --test` |
| Source | Official JSON APIs | EN `en.cf-vanguard.com/manage/en-api/`, JP `cf-vanguard.com/manage/` |
| Storage | Flat JSON arrays | No database |
| Viewer | Vanilla HTML/CSS/JS | `viewer/`, deployed to GitHub Pages |
| Automation | GitHub Actions | `auto-update.yml`, `deploy-viewer.yml`, `test.yml` |

---

## Repository Structure

```
vanguard-library-db/
├── cards.json / cards_jp.json / version.json   # Data (only scrapers and tools write these)
├── scrape_en.js        # EN scraper (append-only), uses tools/api_lib.js
├── scrape_jp.js        # JP scraper (append-only)
├── update.js           # EN orchestrator: scrape → validate → diagnose → version.json
├── update_jp.js        # JP orchestrator (same flow)
├── tools/
│   ├── common.js       # Shared EN+JP helpers: makeApiGet(), clean(), canHaveTrigger()
│   ├── api_lib.js      # EN API access + mapCard() / parseCardCode()
│   ├── diagnose.js     # Coverage + anomaly report (--region jp, --set, --list)
│   ├── fix_data.js     # In-place fixes, no network (--dry-run, --region jp)
│   ├── audit_fill.js   # Read-only audit of empty fields vs API (cache/ is gitignored)
│   ├── fill_empty.js   # Fill empty trigger/races from the audit cache (dry-run by default)
│   ├── verify_update.js / verify_mapping.js   # Compare against git / sample API
├── test/               # node --test: unit tests + data invariants
├── bug-audit.md        # Known data bugs (A–F), causes and status — read before touching triggers
└── viewer/             # index.html, index_jp.html, viewer.js, viewer_jp.js, viewer.css
```

---

## Card Schema (EN)

```jsonc
{
  "enCardNo":   "DZ-BT12/001EN",   // Primary key (JP: jpCardNo, no "EN" suffix)
  "setCode":    "DZ-BT12",
  "cardNumber": "001",
  "name":       "Enma Stealth Rogue, Mujinlord",   // JP: nameJp
  "unitType":   "G Unit",          // Normal Unit | G Unit | Normal Order | Set Order | Blitz Order | Trigger Order | Token | Ride Deck Crest | Others
  "nations":    ["Dragon Empire"], // Array; [] = nationless
  "clan":       ["Nubatama"],      // Array; mostly empty for V+ era
  "races":      ["Demon"],         // Array; "A/B" kept as one string
  "grade":      4,                 // Int 0–10, or null (Orders/Tokens)
  "trigger":    null,              // Critical | Draw | Heal | Front | Over | Stand | null (JP: Japanese names)
  "rarity":     "RRR",
  "imageUrlEn": "https://..."      // JP: imageUrlJp
}
```

"Trigger Unit" from the API is stored as `Normal Unit` (`ノーマルユニット`). Sentinel is not stored (Bug E). EN tokens: the API files most of them as "Others"; `resolveUnitType()` in `tools/common.js` stores an "Others" card as `Token` when its number is `T##`/`T＋##` or its name is already a Token in the DB, except `Energy` (stays `Others`). JP is left as the official site has it: tokens stay `その他`. Primary keys that contain spaces (`G-BT07/001EN SGR`, `DZ-TB02/TRR 01`) are kept as they are; never rewrite a primary key.

---

## Rules That Matter

- **Append-only scrapers.** Existing cards are never changed or removed by `scrape_*.js`. A card is new when its key (number without `_N` copy suffix and whitespace) is not in the file. File format (indentation, EOL, BOM, trailing newline) is preserved.
- **Trigger guard (Bug A).** The API's `card_trigger` also carries "gift" text of grade 1+ non-trigger units. Use `canHaveTrigger(grade, kind, trigger)` from `tools/common.js`: trigger only for grade 0/null, an explicit Trigger Unit (grade 3 Trigger Units are real, Bug C), or Sentinel.
- **Safety gates.** Writes are refused below 20,000 cards; `--max-new` / `--max-existing` stop suspicious runs; minimum request delay is 1000 ms.
- **Failure handling.** Scrapers checkpoint per expansion (EN) / every 100 cards (JP). If a run fails, valid progress is kept and the backup is restored only if the file is invalid.
- **Data edits.** Change data with a script that preserves format, in its own commit, and record the reason in `bug-audit.md`. Run `node --test` afterwards.

---

## Common Commands

```bash
node update.js                          # EN: promo + expansions from the last 180 days
node update.js --dry-run | --check-only # preview / exit 1 if new cards exist
node update.js --force-expansion 248    # one expansion (0 = promo)
node update_jp.js ...                   # same options for JP

node scrape_en.js --expansion 248       # scraper directly; also --promo, --all, --delay, --force
node scrape_jp.js --all

node tools/diagnose.js [--region jp] [--set DZ-BT12] [--list]
node tools/fix_data.js --dry-run [--region jp]
node tools/audit_fill.js en && node tools/fill_empty.js en [--write]
node tools/verify_update.js cards.json origin/main

node --test                             # all tests, no network
```

---

## GitHub Actions

- **`auto-update.yml`**: weekly + manual (`force_expansion`, `force_expansion_jp`, `dry_run`). EN job, then JP job (runs even if EN fails). Each captures the script's exit code, runs tests (non-blocking), commits valid progress with `[skip ci]`, and fails the job at the end if the script reported errors.
- **`deploy-viewer.yml`**: deploys `viewer/` to GitHub Pages on pushes that touch it.
- **`test.yml`**: `node --test` on push to `main` and on pull requests.

Step outputs that come from API data are passed to scripts via `env:`, never interpolated with `${{ }}` inside `run:`.

---

## Data Source

Card data comes from the official Bushiroad sites (en.cf-vanguard.com, cf-vanguard.com) and belongs to **Bushiroad Inc.** Code is MIT licensed (see `LICENSE`).

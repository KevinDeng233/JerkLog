# JerkLog

Habits · Training · Nutrition. A privacy-first, local-first app for adult self-management.

**Phase 3B: installable PWA, offline startup and explicit safe updates**, retaining Habits, Training, Nutrition and privacy tools. [简体中文](README.zh-CN.md)

## Development

Node.js >=22.18 and npm; CI uses Node 22.18.0.

```sh
npm ci
npm run dev
npm run lint
npm run typecheck
npm run test
npm run build
npm run preview
```

After building, `npm run test:e2e` uses installed Google Chrome with desktop/mobile viewports and owns a preview on an OS-assigned free loopback port. Tests use isolated synthetic data. For your own records, keep using the same browser, scheme, host and port.

## Production preview, installation and offline use

```sh
npm run build
npm run preview -- --port 8777 --strictPort
```

Open http://127.0.0.1:8777/ in a separate test profile. This is a local production preview, not a deployment. Dev mode does not register a service worker; keep dev/preview ports or profiles separate so an existing production worker cannot control a dev page. Initial online loading must finish and show “离线资源已准备完成” before relying on offline startup. Browser cache/storage eviction can still remove availability; back up regularly.

For a GitHub Pages-compatible artifact, run `npm run build:pages`, then preview with `npm run preview -- --base /JerkLog/ --port 8777 --strictPort` at http://127.0.0.1:8777/JerkLog/. This only builds/previews; it does not configure or deploy Pages. Run the normal `npm run build` again before the combined root/subpath E2E suite. `npm run icons` reproducibly renders committed PNGs from the original SVG using installed Chrome.

Settings shows an install button only after a real browser install-capability event. On iOS, use Safari → Share → Add to Home Screen; options/storage behavior vary by version. Native Windows/Android/iOS installation and physical Safari are not claimed as verified. Automated iOS guidance/standalone checks simulate capabilities in Chrome, not an iPhone.

Only build-listed public shell/assets/icons/manifest are precached in an application-path/build-specific namespace. There is no runtime caching of records, backups, API or external responses. Private data stays in IndexedDB (schema 5 unchanged). Hash routes, local preview and /JerkLog/ scope are tested, including true offline browser restart in an isolated persistent profile. Path scope is not a storage boundary: same-origin projects can share the existing JerkLog database. Changing browser/protocol/host/port or moving to Pages needs manual export and restore; no automatic data migration is provided.

Updates wait with “Later” and explicit confirmation. Finish or abandon unfinished/paused training, complete data operations, save all drafts and close other app windows. The app cannot prove every draft is saved; the confirmation makes that limitation explicit. It rejects active operations/other clients, then activates and reloads only the consenting page. Other controller changes never auto-reload. Old public caches remain while other clients/installations need them; cleanup is limited to this scope's own namespace. There is no background sync, push or telemetry.

See the [Phase 3B acceptance report](docs/ACCEPTANCE_PHASE_3B.md) for exact dependency pins/overrides, local and CI results, update behavior, file inventory and limitations.

## Backup and privacy

Settings offers explicit plaintext JSON export, local validation/preview followed by whole-database replacement restore, and confirmed clearing of all user data. Export requires acknowledging plaintext risk; restore requires typing RESTORE, clearing requires DELETE. Canceling or failing an operation preserves existing data. Exported files are generated locally as jerklog-backup.json, with no upload or automatic sharing.

The first backup format supports only app JerkLog, backupFormatVersion 1, schemaVersion 5, at most 5 MiB UTF-8 / 50,000 records. Unknown versions are rejected; there was no official backup format in earlier phases. It includes all 14 prior stores, history snapshots, nullable values, preferences, undo and deduplication/catalog state. The device-local privacy generation is not exported or replayed. Import never merges or recomputes history. See [data policy and table inventory](docs/ACCEPTANCE_PHASE_3A.md).

Schema v5 adds only privacyState, preserving every old row. Atomic restore/clear checks that no table changed since preview, then advances the local generation. All module writes check that generation in their transaction, so stale tabs cannot resurrect data; other tabs show a reload screen. Clear empties all business/control stores and settings, returning to default theme/copy; public catalogs rebuild on entry. It leaves other applications and downloaded backup files untouched and makes no forensic-erasure claim.

## Nutrition Lab

- Six small, independently verified USDA SR Legacy food rows, with visible identifiers, source URLs, publication date and CC0 provenance. Search/filter by preparation state; no implicit raw/cooked conversion. Custom foods support create/edit/archive/restore/delete, explicit label/user provenance and optional defined serving grams.
- Breakfast/lunch/dinner/snack diary with explicit grams or known servings, selected local calendar date, editing and confirmed deletion. Immutable food snapshots preserve history after food edits/deletion.
- Persisted entry → meal → daily kcal/protein/carbs/fat calculations. Missing values stay unknown; partial totals are labeled. Label kcal is retained independently of macro-derived energy.
- Optional manual daily goals, individually unsettable, with real progress. An optional adult Mifflin–St Jeor maintenance estimator fills only a draft after explicit action; saving is separate. Parameters stay transient.
- Optional, explainable meal ideas based on explicit direction, preferences/restrictions and known diary values. No Habits/Training inputs or medical inference.
- Existing responsive dark/light shell, serious/humorous copy, keyboard-accessible dialogs, safe errors, local persistence, revision conflict checks and transactional duplicate protection.

See [food sources and exact rows](FOOD_SOURCES.md), [Phase 1C acceptance report](docs/ACCEPTANCE_PHASE_1C.md), [architecture](docs/ARCHITECTURE.md), [privacy](docs/PRIVACY.md) and [task](JERKLOG_PHASE_1C_CODEX.md).

## Existing modules and storage

Habits retains timestamped logging/backfill/edit/delete/undo, actual statistics, trends and calendar. Training retains its offline exercise catalog, editable plans/templates, planned/ad-hoc sessions, kg/bodyweight sets, pause/resume, history snapshots and descriptive statistics. Completed workouts remain read-only. [Phase 1B report](docs/ACCEPTANCE_PHASE_1B.md) documents its behavior and limitations.

Schema v4 introduced Nutrition migration and preferences/control stores; v5 adds the shared privacy generation guard. Tests verify populated v3 and v4 preservation, exact JSON backup round-trips, failed-operation rollback and concurrent/stale writes. Existing module changes are limited to routing writes through the generation guard.

No backend, accounts, analytics, ads, telemetry, runtime food API or sensitive console logging. IndexedDB and JSON backups are unencrypted; clearing browser data may erase records. Offline cold startup is verified in Chrome after cache preparation. Physical phones, Safari and large-history performance remain unverified.

This host's Kaspersky HTTP injection is blocked only inside isolated browser tests; system protection remains enabled. MIT; existing LICENSE retained. The independent Training week view remains a Phase 2 gap. Phase 3B ends at a Draft PR: no automatic merge, Pages deployment, Release or next-phase work.

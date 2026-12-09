# Architecture / Phase 3B

## PWA build and scoped public caching

vite-plugin-pwa 2.0.0 injectManifest builds the handwritten src/pwa/sw.ts with Workbox precaching 7.4.1. The existing Vite 7.3.8 / Node >=22.18 / HashRouter architecture stays intact; schema and backup versions stay at 5 and 1. pwa.config.ts validates an absolute local base, fingerprints public/source/config/lock contents into a build ID, and creates a stable manifest identity per scope. Root is local-preview default; build:pages sets /JerkLog/. No deployment workflow or Pages settings are added.

Only index.html, all generated JS/CSS chunks, the local icon set and Manifest enter the precache. The current build has nine unique public entries. Every worker revalidates its injected list with policy.ts; entries use null revisions because each build owns a distinct cache. This also neutralizes the plugin's additional Manifest revision query, keeping cache keys as exact public URLs. No runtime cache writes exist. Only shell navigation at scope root/index.html is handled (HashRouter holds routes in fragments); API, query-bearing URLs, non-GET, external resources and other paths do not get a shell fallback.

Cache names include the normalized scope and content-derived build ID. Old code can read exact old hashed public assets in this namespace while needed; private responses are never added. First installation may claim clients after complete precaching. Updates never call clients.claim or auto-reload old pages. skipWaiting is reachable only via an explicit confirmed message from the sole scoped client after readiness verification. Default worker activation when all old pages close remains standard browser behavior. TRIM checks the current caller/build, one scoped client and no installing/waiting worker before deleting older caches; no global Workbox cleanup or origin-wide storage clear is used.

runtime.ts uses MessageChannel status checks to verify every precache entry before announcing offline readiness. navigator.onLine is only a hint; explicit update additionally asks the browser to update the script over the network. No controllerchange handler auto-reloads. The global update dialog explains unsaved-state limitations and requires confirmation/closing other windows. operations.ts counts UI actions, database writes and backup reads/commits; an update lock excludes new operations during the switch. An unfinished/paused persisted workout or another scoped client rejects the switch. Existing privacyState generation and record revisions remain unchanged.

The update lock is per page; sole-client checks are repeated in the worker. Browser/client lifecycle races cannot establish that arbitrary drafts elsewhere are saved, so the UX remains conservative rather than making that claim. Retained old hashed assets avoid mixing new filenames into old code, and schema stays compatible in this phase. Future schema-changing updates must reassess coordination. Registration/check/activation errors show recoverable static messages and never reset user data.

Original vector icons render to 192/512 PNG, a separate 512 maskable asset and 180 Apple icon without fonts/CDNs. Critical marks fit inside the maskable safe circle. PWA runtime registration is production-only and requires a secure context; dev does not unregister another existing production worker, so ports/profiles should remain separate.

scripts/build.mjs provides a task-local temporary directory for build tools (Windows temp-dir otherwise traverses restricted AppData), typechecks, builds and verifies actual manifest/icon/path/whitelist artifacts. The E2E runner builds two genuine /JerkLog/ versions and serves them from a switchable isolated loopback server alongside the root production build. Persistent Chrome tests use a disposable OS-temp profile, survive browser shutdown/restart offline, and clean only that profile. Existing private-request assertions exempt only actual build-listed service-worker public fetches; all prior safety assertions remain.

## Privacy schema v5, backups and concurrency

Phase 3A adds only privacyState (id, generation) in schema v5; v1–v4 definitions and all existing records remain unchanged. The new store contains a non-personal monotonically increasing device-local generation, defaults to zero when absent, and is neither exported nor replayed. A populated actual-v4 fixture verifies every prior table exactly after upgrade.

services/backup/format.ts owns independent backup format version 1 / schema 5, strict allowlists, bounded JSON validation, canonical comparison and relationship validation. Files are checked against 5 MiB before reading; total records are bounded at 50,000. JSON-only metadata and all 14 prior tables are required. Unknown versions/tables/fields, dangerous keys, invalid IDs/enums/dates/numbers, duplicate IDs, hard dangling references and invalid weight conversions are rejected. Historical deleted plan/exercise/food references are valid only as soft source references backed by independently validated snapshots. Existing migration metadata and repairable legacy local dates are retained explicitly. No HTML is executed or raw input included in error text.

services/backup/service.ts exports all fourteen tables in a read transaction that also observes privacyState. It validates its own serialized output, so it never silently generates an unsupported backup. The format preserves JSON semantics (undefined optional properties are omitted; null and snapshot values stay exact), not arbitrary non-JSON objects. This is the first shipped backup format: old/new unknown schema/format combinations are rejected, not guessed or silently migrated. Existing v4 databases upgrade locally before export.

Restore and clear previews capture every table plus the generation under a consistent read transaction. A private, cancelable, one-use handle retains that baseline; the UI gets only counts and export time. Commit acquires a single read-write transaction over all 15 tables and compares canonical current data to the baseline before any clear/add. Any intervening write, including catalog/control changes, invalidates preview. All replacement and final generation updates share the transaction; any error rolls back every table. No asynchronous network, file reads or cryptographic work occurs inside that transaction.

JerkLogDB.write adds privacyState to every application write transaction and verifies the connection's generation captured at open. Habits/Training/Nutrition and Settings reuse this small common guard without changing their calculations, record transitions or snapshot logic. If an old transaction wins first, the destructive preview becomes stale; if restore/clear wins first, the old writer rejects. This also prevents old forms whose restored IDs/revisions happen to match from overwriting restored data. The Shell observes privacyState and unmounts stale pages/drafts, showing a reload screen; the initiating page reloads after success. New page loads adopt the new generation. Already-open pre-v5 code closes on schema version change through Dexie's version handling.

Clear empties all fourteen stores, including public catalog rows, undo and signature state; defaults apply when settings are absent. Catalogs rebuild on module entry. Only the incremented generation remains, without personal content. No database deletion, origin-wide storage clear, cookie/cache clear or other-app mutation is used. Downloaded files are outside the application's control and remain the user's responsibility. This is logical deletion, not forensic erasure or encryption.

The Phase 3A browser test runner introduced an OS-assigned loopback port to avoid Windows-reserved 4173 without changing system protection. PWA support is introduced by Phase 3B above; no deployment feature is added.

The existing React/TypeScript/Vite shell, HashRouter, UI tokens, theme settings, useAction feedback, safe errors and local-calendar utilities are reused. Habits and Training business logic is unchanged in Phase 1C. Nutrition owns pure calculators, a transactional repository, indexed reads, foods/diary/goals/recommendations folders and reactive views. No framework or runtime dependency was added.

## Nutrition schema v4 and preservation

Version 4 retains every prior store and the v1/v2/v3 definitions. It adds nutritionMeta and nutritionPreferences; foods indexes name/state, and mealEntries indexes localDate, mealType, foodId, createdAt and localDate/mealType. The old date index remains for legacy compatibility. The upgrade writes only foods, mealEntries and nutritionGoals. It never resets/deletes a database or writes Habits, habitState, Training or Settings. Real populated-v3 tests compare all those unrelated records exactly, then verify they remain unchanged after catalog initialization; an injected upgrade error proves rollback to the original v3 records/version.

Legacy scalar food nutrients become per100g; absent values stay null. String provenance is retained as legacySource and displayed as user/legacy provenance. Legacy meal snapshots held consumed nutrients, so they are converted to per100g using the original recorded grams, not today's food library. Original snapshot/fields remain retained for inspection. Unknown preparation/source remain explicit, and unavailable timestamps use an internal epoch sentinel rather than an invented meal time. The stored local date is preserved without UTC conversion; absent/invalid old dates remain reachable in a repair list. Missing goal fields become null.

The compact public catalog has stable FDC IDs and a version marker, initializes only on Nutrition entry, adds no private meals/goals/preferences, and never overwrites existing same-ID foods. Built-ins remain immutable. Source rows and reuse terms are documented in FOOD_SOURCES.md.

## Nutrition writes, calculations and dates

NutritionRepository owns write transactions over its five stores only. Revision checks reject stale food/meal/goal/preference edits. Stable meal IDs and a persisted 1500ms same-content signature serialize accidental duplicate writes across connections; failure rolls back entry/control changes together. History snapshots include name/state/per100g/provenance and optional brand/serving metadata. Editing grams/date/meal category changes the record while retaining its original food snapshot; food deletion never cascades to diary history.

All nutrients are number or null. Per100g × grams/100 is calculated independently for each field, preserving label kcal even when it differs from 4/4/9. Numeric bounds/precision and finite checks run before persistence; aggregation tracks known subtotal and missing entry count without per-entry rounding. Unknown totals and partial progress are visibly distinguished. Goals are independently optional and never inferred from zero or absent values.

Explicit Gregorian localDate is the diary grouping key; UTC createdAt is an audit timestamp. Calendar validation uses date components, including leap years, without interpreting dates as UTC instants. The date picker defaults to local today using the existing clock hook; an explicitly chosen day stays chosen across refresh/date changes within that view. No diary day is derived from slicing an ISO timestamp.

Read/seed failures show safe errors instead of invented counters. Reactive reads recalculate from persisted records. Recommendation rules read only explicit Nutrition preferences, selected-day known totals and goals, never Habits or Training. Adult estimation is pure, opt-in and transient; only an explicit draft application followed by save changes goals.

At the Phase 1C milestone, the project had no service worker or backup feature. Phase 3A/3B sections above supersede those historical limitations; real Safari/device behavior and large-history performance remain unverified. Test data is synthetic. Kaspersky injection is blocked only within isolated Playwright contexts; system protection remains enabled.

## Schema v3

Versions 1 and 2 remain intact. Version 3 adds planDays (`id`, `planId`, compound planId/order) and trainingMeta (`id`); extends exercise, plan and session indexes; and adds explicit training creation/update timestamps and revisions. No Habits, habitState, settings or Nutrition table is written by the upgrade. Dexie executes the upgrade atomically; failure leaves the old version and data intact. Tests use an actual populated v2 database and a deliberately failed migration.

Legacy plan day strings are preserved as named, initially empty rest days: the old schema contained no exercise scheduling detail, so users can edit them into training days rather than inventing old programming. Legacy session/set names are captured from the currently available legacy catalog/plan; unavailable names are explicitly marked. Old sessions with endedAt become completed, those without become paused. Old numeric kg values (including 0) remain numeric weighted sets because their original intent cannot be inferred. Missing exercise/set timestamps use an internal epoch sentinel and are not presented as measured workout dates. Old completed-session duration reflects its available start/end; missing historical pauses cannot be reconstructed. These rules preserve existing facts without claiming unrecorded history.

The public exercise catalog has stable builtin IDs and an idempotent catalogVersion marker. Seeding runs when entering Training and never creates private workout records. Existing same-ID data is not overwritten.

## Plans and snapshots

WorkoutPlan retains ordered day IDs, name, goal and archive flag. PlanDay holds an ordered array of planned exercise IDs, sets, rep range and notes, and is either training or rest. Templates are independent drafts copied before save; duplicated plans get new plan/day/exercise-row IDs. Deleting plans cascades only to their current planDays. Referenced custom exercises must be removed from plans before catalog deletion; history is rendered from snapshots.

Starting a session captures plan/day names and planned exercise names/targets/notes. Ad-hoc exercises are snapshotted when first logged. Each set also retains its exercise name. Editing or deleting a source plan/exercise cannot rewrite already started/completed session context.

## Session transitions and writes

A session is active, paused or completed. Activity intervals persist start/end instants and exclude pauses from effective duration. New sessions require no other unfinished session. Empty sessions can be abandoned; at least one completed set is required to finish. Completed sessions are read-only in the current UI.

Repository writes run read-write transactions over Training tables only. Numeric and text validation precede persistence. Revision checks reject stale edits, deletes and state transitions. Stable set IDs and a persisted 1500ms identical-set signature guard reject accidental duplicates; rapid plan copies have a similar guard. Failed control writes roll back their set/session changes. Multi-connection tests verify start/dedup serialization.

The UI accepts kg with up to three decimals, storing kg and integer grams. Weighted volume sums integer grams × integer repetitions then divides by 1000; bodyweight/loadless loads are null and excluded. There is no pounds conversion or guessed body mass. Volume is descriptive only. RPE and RIR are optional and mutually exclusive.

## Reading and dates

Training read queries are separated and schema-index tested. Read/seed failures show usable errors instead of fabricated empty success. Weekly counts use completion timestamps from local Monday midnight through now; display uses local dates but persistence uses UTC instants. Existing clock/focus refresh behavior is reused. No Habits data enters Training calculations.

Plan/history screens paginate or scroll where appropriate; current implementation loads local collections for aggregation and has not been performance-qualified for large histories. Browser tests cover the task's full acceptance flow in desktop and mobile viewports, both themes/copy modes, private request assertions and a Habits regression. System security tools are not disabled.

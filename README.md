# Photography app

Runs a small photography business: contacts, shoots, contracts, payments, tips, expenses, mileage, saved locations, time, Arizona sales tax, reports, exports, backup and restore.

Every client, payment and expense in this repository is made up. Never commit real client details, contracts, exports or backups.

## Run it on your computer

Needs [Node](https://nodejs.org) 24 or newer.

```bash
npm install
cp .dev.vars.example .dev.vars
npm run sample
npm run dev
```

Then open http://localhost:5180. `npm run sample` adds the made-up clients and shoots, 2022 to 2027. Skip it to start empty.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Starts the app at http://localhost:5180 |
| `npm run sample` | Adds the made-up clients and shoots (safe to repeat) |
| `npm run empty-copy` | Starts a separate, empty copy at http://localhost:5181, for trying a restore |
| `npm run backup` | Saves a backup zip in `~/Photography Backups` now |
| `npm run daily-backup on` | Saves one every day by itself (`off` stops it). Keeps 30 daily and one a month |
| `npm test` | Runs every automatic test |

- `shared/` money, tax, mileage and hourly rules (`books.ts`), exports and zips, used by the screens, the server and the backup job
- `worker/` the server (Cloudflare Workers)
- `migrations/` the database layout (D1). Never edit one that has been used; add a new file
- `src/` the screens (React)
- `scripts/` sample data and the backup job
- `test/` automatic tests, run against a real local database and file store

Local data lives in `.wrangler/`. The server refuses every request unless `.dev.vars` sets `LOCAL_USER` (copy `.dev.vars.example`). Logins for running it online are not built yet.

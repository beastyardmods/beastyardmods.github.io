# Tests

```
npm run typecheck
npm test
npm run build
```

`npm test` skips the database tests unless `BEASTYARD_TEST_DB=1` and `DATABASE_URL` points at a migrated throwaway database. Stop the worker while they run.

## Browser tests

These create real accounts and uploads, so never point them at a live site.

Start the Compose stack with an empty database, run `npx playwright install chromium`, set `BEASTYARD_TEST_DB=1`, `DATABASE_URL`, `E2E_BASE_URL` and `MAILPIT_URL`, then `npm run test:e2e`.

Scanner outage case: stop the scanner container, run the command below, then start it again.

```
BEASTYARD_SCANNER_OUTAGE=1 npm run test:e2e -- --grep "scanner outage"
```

## GitHub Pages test

Set `BEASTYARD_PAGES_ORIGIN` on the backend, build with `PAGES_BACKEND_URL`, and serve `dist/pages` from a different loopback hostname than the backend (`localhost` and `127.0.0.1`). Set `PAGES_E2E_BASE_URL` too, then run `npm run test:e2e -- tests/e2e/pages.spec.ts`.

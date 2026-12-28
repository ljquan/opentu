# Validation

- `OPENSPEC_TELEMETRY=0 openspec validate add-tuzi-gallery-opentu-integration --strict` passed.
- `node_modules/.bin/tsc -p packages/drawnix/tsconfig.lib.json --noEmit` passed.
- `packages/drawnix` focused Vitest run passed with 64 tests across 7 files.
- `NX_DAEMON=false node_modules/.bin/nx build web --skip-nx-cache` passed. The build emitted existing chunk-size and dynamic-import warnings.
- `web && bun test src/components/table/model-pricing/layout/gallery/GalleryPage.test.jsx src/helpers/chat.test.js` passed with 24 tests.
- `web && bun run i18n:lint` passed.
- `go test ./router ./middleware ./controller ./service ./model -run 'Gallery|SystemToken' -count=1` passed. The new router test uses an in-memory SQLite database and an HTTP storage fixture. Production MySQL and real object storage were not exercised.
- The built OpenTu page passed a browser smoke test with a mocked published case. It imported the editable prompt, warned about an unavailable model, made no generation request, and removed the launch parameter.
- Manual deployment, real account binding, real media upload, and production proxy verification remain unchecked. Nginx syntax validation was unavailable in the local environment.

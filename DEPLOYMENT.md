# Deployment and Release QA

## Build and runtime baseline

- **Node / npm**: Node 24 (`v24.24.0` verified), `npm ci`, `npm test`, `npm run build`.
- **Framework preset**: Vercel Next.js preset at repository root (`vercel.json` sets `"framework": "nextjs"`).
- **Security audit**: `npm audit --omit=dev` passed with `0` vulnerabilities on commit `3b6b1c5`.

## Vercel asset and header audit

- **Static asset budget**: `public/` at the original baseline totals `20,329,100` bytes (`19.39 MiB`), well within the 100 MB [Vercel Hobby CLI source upload limit](https://vercel.com/docs/limits). No server-side video upload endpoint (`POST`) or build-time model download is used.
- **Bundled inference asset integrity (SHA-256)**:
  - `public/nano.onnx` (`3.5 MiB`): `c789161ed43c8269fcd4e67c67eeeb4e80c622da2eb296a20bc6007bd18a0b7d` (verified at worker load in `public/worker.mjs` and in `tests/agents/15/matrix.test.ts`)
  - `public/ort-wasm-simd-threaded.wasm` (`15 MiB`): `4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d`
- **Configured `vercel.json` headers**:
  - `/(.*)` -> `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Content-Security-Policy: connect-src 'self'; object-src 'none'; base-uri 'self'; media-src 'self' blob:`
  - `/nano.onnx` -> `Cache-Control: public, max-age=86400, must-revalidate`
  - `/ort-wasm-simd-threaded.wasm` -> `Content-Type: application/wasm`
- **Licenses present**: `public/LICENSE-ORT`, `public/LICENSE-YOLOX`, `ASSET_LICENSES.md`.

## Configuration notes for Integrator (Agent 00)

The following shared-file improvements were identified during QA audit (not edited by Agent 15 to respect ownership boundaries):

1. `src/app/layout.tsx`: `npm run build` warns that `metadataBase` is not set for Open Graph / Twitter images and falls back to `http://localhost:3000`. Set `metadataBase` once the canonical production origin is configured.
2. `next.config.js`: `vercel.json` headers (`X-Content-Type-Options`, `Referrer-Policy`, `Content-Security-Policy`) are applied by Vercel edge, not by local `next start`. Mirroring them in `next.config.js` `headers()` is optional if local header parity is desired.
3. `package.json`: Dev/test tooling (`playwright`, `vitest`, `prettier`, `typescript`, `@types/*`) is currently listed under `dependencies` rather than `devDependencies`. Moving non-runtime tooling to `devDependencies` will tighten production dependency audits (`npm audit --omit=dev`).

## Pre-production preview verification workflow

The repository is `https://github.com/alireza-taheriF/recrash-ai` (`main`). Before promoting any release to production:

1. Authenticate with Vercel (`vercel login` or GitHub integration) and link only this repository.
2. Deploy an authorized **Preview** URL (do not deploy directly to production).
3. Run the executable E2E matrix against the preview origin with a disposable output directory (never overwrite tracked `docs/` artifacts):

```sh
BASE_URL=https://<your-preview-url>.vercel.app OUT_DIR=/tmp/recrash-preview-qa node tests/e2e/matrix.mjs
BASE_URL=https://<your-preview-url>.vercel.app OUT_DIR=/tmp/recrash-preview-legacy node tests/browser.mjs
BASE_URL=https://<your-preview-url>.vercel.app OUT_DIR=/tmp/recrash-preview-legacy node tests/check.mjs
```

> When `BASE_URL` is a non-loopback origin, `tests/e2e/matrix.mjs` (`AT-26`) automatically enforces live HTTP `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Content-Security-Policy` containing `connect-src 'self'`, `Content-Type: application/wasm` on `/ort-wasm-simd-threaded.wasm`, and live SHA-256 verification of `/nano.onnx`.

4. Inspect `/tmp/recrash-preview-qa/qa-report.json` and the 5 viewport screenshots (`390`, `768`, `1280`, `1440`, `1920` px). Promote to production only after all preview checks pass, then re-run `tests/e2e/matrix.mjs` against the production origin before reporting it.

## Current deployment status

- **Local production build (`next build` + `next start`)**: Verified (`17/17` in `tests/e2e/matrix.mjs`, plus `tests/browser.mjs` and `tests/check.mjs`).
- **Vercel Preview / Production**: The GitHub repository is connected to Vercel project `recrash-ai`. A push to main triggers production. Check the deployed SHA before attributing results. The initial public build served https://recrash-ai.vercel.app/demo. The npm prebuild hook copies the locked WebGPU runtime to public, including the additional 28,747,738-byte asyncify WASM file. Run `BASE_URL=https://recrash-ai.vercel.app node tests/e2e/release.mjs` for the release smoke test.

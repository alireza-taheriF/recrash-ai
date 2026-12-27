# Deployment
Use Node 24, npm ci and npm run build. Vercel Next.js preset with the repository root. [Vercel limits](https://vercel.com/docs/limits) lists 100 MB Hobby CLI source upload. Static assets here are about 20 MB. No video POST endpoint or model download at build time. Test the supplied WASM MIME and same-origin security headers on preview.

The repository is https://github.com/alireza-taheriF/recrash-ai on main. Authenticate with Vercel via vercel login or the Vercel integration. Link only this repository, create a preview, run Chromium checks against its origin after adapting the base URL, then promote if all pass. No Vercel deployment was performed.

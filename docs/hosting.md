# Public hosting

PLUCO is a server-rendered Next.js app (no static export) and is live on Cloudflare Workers via [OpenNext](https://opennext.js.org/cloudflare) at [pluco.vectolith.workers.dev](https://pluco.vectolith.workers.dev).

## Cloudflare Workers (live)

- Worker: `pluco` (see `wrangler.jsonc`), served at `pluco.vectolith.workers.dev`
- Build: `npm run build:workers` (`opennextjs-cloudflare build`)
- Local preview of the actual Workers runtime: `npm run preview` (http://localhost:8787)
- Deploy: `npm run deploy:workers` — requires `CLOUDFLARE_API_TOKEN` (with Workers Scripts edit) and `CLOUDFLARE_ACCOUNT_ID` in the environment
- Node.js: `26` (matches `.nvmrc`); the Worker runs with `nodejs_compat`
- `NEXT_PUBLIC_BASE_PATH`: empty string

The Workers bundle is built from `main` on every push (CI runs the OpenNext build as a gate). Production is not considered released until the deployment for the latest `main` commit is live and the homepage, routes, JavaScript and CSS assets are checked on the public hostname.

## Migration note (Pages → Workers, done)

The app previously deployed to Cloudflare Pages as a static export (`output: "export"`, published directory `out/`). That export was removed to enable server rendering, ISR and dynamic routes, and the Workers deployment above is the live one. The old Pages setup no longer builds from `main` and is retired; do not point a hostname back at it. A custom domain, if added later, attaches to the Worker via a Workers route.

The GitHub Pages fallback (`gh-pages` branch, `NEXT_PUBLIC_BASE_PATH=/pluco`) was removed with the static export: a server-rendered app cannot be published as static files. The workflow and `scripts/deploy.sh` are gone.

## Runtime constraints

Wallet connections and signing happen browser-side; public Base RPC/API requests work from both the Worker and the client. Do not put private keys, seed phrases, Supabase service-role keys, paid API secrets or other server credentials in `NEXT_PUBLIC_*` variables — anything `NEXT_PUBLIC_*` is served to browsers. Non-secret runtime config belongs in `wrangler.jsonc` `vars`; anything secret that must stay server-side belongs in Cloudflare secrets (`wrangler secret put NAME`), never in `vars` or `NEXT_PUBLIC_*`.

A successful build or deployment does not verify a wallet-signed transaction. Quote, approval, swap and confirmed-receipt checks require a real connected wallet and explicit user confirmation.

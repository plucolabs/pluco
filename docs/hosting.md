# Public hosting

PLUCO is a server-rendered Next.js app (no static export) and runs on Cloudflare Workers via [OpenNext](https://opennext.js.org/cloudflare).

## Cloudflare Workers (primary)

- Worker: `pluco` (see `wrangler.jsonc`)
- Build: `npm run build:workers` (`opennextjs-cloudflare build`)
- Local preview of the actual Workers runtime: `npm run preview` (http://localhost:8787)
- Deploy: `npm run deploy:workers` — requires `CLOUDFLARE_API_TOKEN` (with Workers Scripts edit) and `CLOUDFLARE_ACCOUNT_ID` in the environment
- Node.js: `26` (matches `.nvmrc`); the Worker runs with `nodejs_compat`
- `NEXT_PUBLIC_BASE_PATH`: empty string

The Workers bundle is built from `main` on every push (CI runs the OpenNext build as a gate). Production is not considered released until the deployment for the latest `main` commit is live and the homepage, routes, JavaScript and CSS assets are checked on the public hostname.

## Migration note (Pages → Workers)

The app previously deployed to Cloudflare Pages as a static export (`output: "export"`, published directory `out/`). That export was removed to enable server rendering, ISR and dynamic routes. The old Pages project will fail to build from `main` once this change lands — point the hostname at the Worker (`pluco.<account>.workers.dev` or the existing custom domain via a Workers route) and retire the Pages project.

The GitHub Pages fallback (`gh-pages` branch, `NEXT_PUBLIC_BASE_PATH=/pluco`) was removed with the static export: a server-rendered app cannot be published as static files. The workflow and `scripts/deploy.sh` are gone.

## Runtime constraints

Wallet connections and signing happen browser-side; public Base RPC/API requests work from both the Worker and the client. Do not put private keys, seed phrases, Supabase service-role keys, paid API secrets or other server credentials in `NEXT_PUBLIC_*` variables — anything `NEXT_PUBLIC_*` is served to browsers. Secrets that must stay server-side belong in `wrangler.jsonc` `vars` non-secret config or Cloudflare secrets (`wrangler secret put NAME`).

A successful build or deployment does not verify a wallet-signed transaction. Quote, approval, swap and confirmed-receipt checks require a real connected wallet and explicit user confirmation.

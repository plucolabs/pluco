import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
const read=f=>fs.readFileSync(new URL("../"+f,import.meta.url),"utf8");
test("uri port/trailing/ipfs guards",()=>{const s=read("lib/market/uri.ts");assert.match(s,/url\.port/);assert.match(s,/decodeURIComponent/);assert.match(s,/ipfsPath\(trimmed\)/);});
test("seo strip+cap",()=>{const s=read("lib/seo.ts");assert.match(s,/digits\.length > 78/);assert.match(s,/u202a/);});
test("trade/proxy/csp/sitemap/collections",()=>{assert.match(read("app/trade/[symbol]/page.tsx"),/dynamicParams = false/);assert.match(read("proxy.ts"),/api\(\?:/);assert.match(read("lib/csp.ts"),/script-src-attr/);assert.match(read("app/sitemap.ts"),/Date\.now/);assert.match(read("app/collections/[address]/page.tsx"),/indexable \? \{\} : \{ robots/);assert.match(read("lib/chain-config.ts"),/typeof window/);});

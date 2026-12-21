import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
const require = createRequire(process.cwd() + "/package.json");
const { chromium } = require("playwright");
const [, , who, src, needle] = process.argv;
const BASE = process.env.BASE_URL || "http://localhost:3000";
// Compte d'un autre restaurant (attaquant) : ISO_EMAIL + ISO_PASSWORD ; sinon le compte de démonstration `demo.<who>`.
const EMAIL = process.env.ISO_EMAIL || `demo.${who}@altair.local`;
const PASSWORD = process.env.ISO_PASSWORD || process.env.DEMO_PASSWORD;
const d = JSON.parse(readFileSync(src, "utf8"));
const paths = [...new Set(d.results.map((r) => r.path).concat(d.downloads.map((x) => x.u)))];
const b = await chromium.launch();
const ctx = await b.newContext({ locale: "fr-FR" });
const p = await ctx.newPage();
await p.goto(BASE + "/login");
await p.fill("#email", EMAIL);
await p.fill("#password", PASSWORD);
await Promise.all([p.waitForURL((u) => !u.pathname.startsWith("/login")), p.click("button[type=submit]")]);
const out = [];
for (const u of paths) {
  try {
    const r = await ctx.request.get(BASE + u, { maxRedirects: 0, timeout: 60000 });
    const ct = r.headers()["content-type"] || "";
    const body = ct.includes("text") || ct.includes("json") ? await r.text() : "";
    const hits = (body.match(new RegExp(needle, "g")) || []).length;
    out.push({ u, status: r.status(), loc: r.headers()["location"] || "", hits, ct, len: body.length });
  } catch (e) {
    out.push({ u, error: String(e.message).split("\n")[0] });
  }
}
writeFileSync(`${process.env.AUDIT_DIR || "/tmp/audit-bugs"}/iso-${who}.json`, JSON.stringify(out, null, 1));
console.log(out.filter((x) => x.hits).length, "réponses contenant", needle, "sur", out.length);
await b.close();

import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
const require = createRequire(process.cwd() + "/package.json");
const { chromium } = require("playwright");
const BASE = "http://localhost:3000";
const d = JSON.parse(readFileSync((process.env.AUDIT_DIR || "/tmp/audit-bugs") + "/out-direction.json", "utf8"));
const urls = [...new Set(d.results.map((r) => r.path).concat(d.downloads.map((x) => x.u)))];
const b = await chromium.launch();
const ctx = await b.newContext({ locale: "fr-FR" });
const p = await ctx.newPage();
await p.goto(BASE + "/login");
await p.fill("#email", "demo.direction@altair.local");
await p.fill("#password", process.env.DEMO_PASSWORD);
await Promise.all([p.waitForURL((u) => !u.pathname.startsWith("/login")), p.click("button[type=submit]")]);
const JUNK = [
  "abc",
  "-1",
  "99999999999999999999",
  "2026-13-45",
  "",
  "%00",
  "'\"<x>",
  "1e309",
  "00000000-0000-0000-0000-000000000000",
  "a".repeat(3000),
];
const tried = new Set();
const out = [];
const jobs = [];
for (const u of urls) {
  const url = new URL(BASE + u);
  // segments uuid du chemin → uuid inconnu et texte
  const segs = url.pathname.split("/");
  segs.forEach((s, i) => {
    if (/^[0-9a-f-]{36}$/i.test(s))
      for (const j of ["00000000-0000-0000-0000-000000000000", "abc"]) {
        const c = [...segs];
        c[i] = j;
        jobs.push(c.join("/") + url.search);
      }
  });
  for (const k of url.searchParams.keys())
    for (const j of JUNK) {
      const v = new URL(url);
      v.searchParams.set(k, j);
      jobs.push(v.pathname + v.search);
    }
}
const uniq = [...new Set(jobs)].filter((j) => {
  const key = j.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ":id");
  if (tried.has(key)) return false;
  tried.add(key);
  return true;
});
console.error(uniq.length, "requêtes");
let i = 0;
const worker = async () => {
  while (uniq.length) {
    const u = uniq.shift();
    i++;
    try {
      const r = await ctx.request.get(BASE + u, { maxRedirects: 0, timeout: 60000 });
      if (r.status() >= 500) out.push({ u, status: r.status() });
    } catch (e) {
      out.push({ u, error: String(e.message).split("\n")[0] });
    }
  }
};
await Promise.all(Array.from({ length: 6 }, worker));
writeFileSync((process.env.AUDIT_DIR || "/tmp/audit-bugs") + "/qfuzz.json", JSON.stringify(out, null, 1));
console.error("fini", i, "requêtes,", out.length, "en 500");
await b.close();

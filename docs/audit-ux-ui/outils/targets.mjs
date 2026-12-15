import { createRequire } from "node:module"; const { chromium } = createRequire("/opt/node22/lib/node_modules/")("playwright");
import { readFileSync, writeFileSync } from "node:fs";
const BASE = "http://localhost:3000"; const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "fr-FR" }); const p = await ctx.newPage();
await p.goto(BASE + "/login"); await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", process.env.DEMO_PASSWORD);
await Promise.all([p.waitForURL((u) => !u.pathname.startsWith("/login")), p.click("button[type=submit]")]);
const urls = JSON.parse(readFileSync("/tmp/ux/crawl-phone.json")).filter((x) => x.status).map((x) => x.url);
const out = []; let tot = { inter: 0, lt24: 0, lt44: 0 };
for (const u of urls) {
  await p.goto(BASE + u, { waitUntil: "networkidle" }).catch(() => {});
  const m = await p.evaluate(() => {
    const vw = innerWidth; const els = [...document.querySelectorAll("main a[href],main button,main input:not([type=hidden]),main select,main textarea,main summary,nav[aria-label=Raccourcis] a, header a, header button")];
    let inter = 0, lt24 = 0, lt44 = 0; const sm = {};
    for (const el of els) { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); if (r.width === 0 || r.height === 0 || s.visibility === "hidden" || r.right < 0 || r.left > vw) continue;
      if (el.tagName === "A" && s.display === "inline" && el.closest("p,li,td")) continue;
      inter++; const mn = Math.min(r.width, r.height); if (mn < 24) lt24++; if (mn < 44) { lt44++; const k = Math.round(r.height); sm[k] = (sm[k] || 0) + 1; } }
    return { inter, lt24, lt44, sm };
  });
  tot.inter += m.inter; tot.lt24 += m.lt24; tot.lt44 += m.lt44; out.push({ u, ...m });
}
writeFileSync("/tmp/ux/targets.json", JSON.stringify(out)); console.log(JSON.stringify(tot));
const hist = {}; for (const o of out) for (const [k, v] of Object.entries(o.sm)) hist[k] = (hist[k] || 0) + v; console.log(JSON.stringify(Object.entries(hist).sort((a, b) => b[1] - a[1]).slice(0, 12)));
await browser.close();

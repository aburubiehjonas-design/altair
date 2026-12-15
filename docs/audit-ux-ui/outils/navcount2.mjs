import { createRequire } from "node:module"; const { chromium } = createRequire("/opt/node22/lib/node_modules/")("playwright");
const BASE = "http://localhost:3000"; const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "fr-FR" }); const p = await ctx.newPage();
await p.goto(BASE + "/login"); await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", process.env.DEMO_PASSWORD);
await Promise.all([p.waitForURL((u) => !u.pathname.startsWith("/login")), p.click("button[type=submit]")]);
await p.waitForLoadState("networkidle");
const side = await p.$$eval("aside a", (as) => [...new Set(as.map((a) => a.getAttribute("href")))].filter((h) => h?.startsWith("/")));
const res = {};
for (const s of side) { await p.goto(BASE + s, { waitUntil: "networkidle" }); res[s] = await p.$$eval("main nav a", (as) => as.map((a) => a.textContent.trim())); }
console.log(JSON.stringify(res, null, 0));
await browser.close();

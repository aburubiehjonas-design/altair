import { createRequire } from "node:module"; const { chromium } = createRequire("/opt/node22/lib/node_modules/")("playwright");
const BASE = "http://localhost:3000"; const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "fr-FR" }); const p = await ctx.newPage();
await p.goto(BASE + "/login"); await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", process.env.DEMO_PASSWORD);
await Promise.all([p.waitForURL((u) => !u.pathname.startsWith("/login")), p.click("button[type=submit]")]);
const cdp = await ctx.newCDPSession(p);
for (const net of [null, { latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 }]) {
  if (net) await cdp.send("Network.emulateNetworkConditions", { offline: false, ...net });
  for (const u of ["/", "/haccp", "/planning", "/achats/catalogue", "/finance/mon-argent", "/equipe"]) {
    await p.addInitScript(() => { window.__v = { lcp: 0, cls: 0 }; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__v.lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true }); new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__v.cls += e.value; }).observe({ type: "layout-shift", buffered: true }); });
    await p.goto(BASE + u, { waitUntil: "networkidle" }); await p.waitForTimeout(500);
    const v = await p.evaluate(() => { const n = performance.getEntriesByType("navigation")[0]; const fcp = performance.getEntriesByName("first-contentful-paint")[0]; return { ttfb: Math.round(n.responseStart), fcp: Math.round(fcp?.startTime ?? 0), lcp: Math.round(window.__v.lcp), cls: +window.__v.cls.toFixed(3), kb: Math.round(performance.getEntriesByType("resource").reduce((a, r) => a + (r.transferSize || 0), 0) / 1024 + n.transferSize / 1024) }; });
    console.log(net ? "4G lente" : "local", u, JSON.stringify(v));
  }
}
await browser.close();

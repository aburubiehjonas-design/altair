import { createRequire } from "node:module"; const { chromium } = createRequire("/opt/node22/lib/node_modules/")("playwright");
import { writeFileSync, mkdirSync } from "node:fs";
const BASE = "http://localhost:3000";
const PAGES = ["/", "/haccp", "/haccp/releves", "/planning", "/equipe", "/pointeuse", "/rh", "/achats/accueil", "/achats/catalogue", "/achats/receptions", "/stocks/inventaires", "/menus", "/finance/mon-argent", "/finance/factures", "/affichage", "/ma-carte", "/reputation", "/administration", "/notifications"];
const SIZES = [[320, 640, true], [430, 932, true], [1024, 768, true], [1280, 800, false], [1920, 1080, false]];
const browser = await chromium.launch(); const res = [];
for (const [w, h, touch] of SIZES) {
  mkdirSync(`/tmp/ux/shots/w${w}`, { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: touch, hasTouch: touch, locale: "fr-FR" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login"); await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", process.env.DEMO_PASSWORD);
  await Promise.all([p.waitForURL((u) => !u.pathname.startsWith("/login")), p.click("button[type=submit]")]);
  for (const u of PAGES) {
    await p.goto(BASE + u); await p.waitForLoadState("networkidle").catch(() => {});
    const m = await p.evaluate(() => {
      const ov = document.documentElement.scrollWidth - innerWidth;
      // elements clipped horizontally (text overflow) count
      let clipped = 0; for (const el of document.querySelectorAll("main *")) { if (el.children.length === 0 && el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflow !== "visible") clipped++; }
      const tab = document.querySelector("nav[aria-label=Raccourcis]"); const tabH = tab && getComputedStyle(tab).display !== "none" ? tab.getBoundingClientRect().height : 0;
      const hdr = document.querySelector("header"); const hdrH = hdr ? hdr.getBoundingClientRect().height : 0;
      const h1 = document.querySelector("h1"); const h1y = h1 ? Math.round(h1.getBoundingClientRect().top) : null;
      return { ov, clipped, tabH, hdrH, h1y, sidebar: !!document.querySelector("aside") && getComputedStyle(document.querySelector("aside")).transform === "none" };
    });
    res.push({ w, u, ...m });
    await p.screenshot({ path: `/tmp/ux/shots/w${w}/${u.replace(/\//g, "_") || "_"}.jpg`, type: "jpeg", quality: 60 });
  }
  await ctx.close();
}
writeFileSync("/tmp/ux/sizes.json", JSON.stringify(res)); await browser.close(); console.log("ok");

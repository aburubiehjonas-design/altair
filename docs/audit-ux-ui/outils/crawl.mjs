import { createRequire } from "node:module"; const { chromium } = createRequire("/opt/node22/lib/node_modules/")("playwright");
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const BASE = "http://localhost:3000";
const AXE = "/home/user/altair/node_modules/axe-core/axe.min.js";
const inv = JSON.parse(readFileSync("/tmp/ux/inventory.json", "utf8"));
const only = process.argv[2]; // "desktop" | "phone" | "tablet"
const VP = { desktop: { viewport: { width: 1440, height: 900 } }, phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }, tablet: { viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true } }[only];
const routes = inv.filter((r) => r.group === "app" && !r.hidden).map((r) => r.route);
mkdirSync(`/tmp/ux/shots/${only}`, { recursive: true });
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...VP, locale: "fr-FR", timezoneId: "Europe/Paris" });
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 200)); });
page.on("pageerror", (e) => errors.push("PAGEERROR " + String(e).slice(0, 200)));
await page.goto(BASE + "/login");
await page.fill("#email", "demo.direction@altair.local");
await page.fill("#password", process.env.DEMO_PASSWORD);
await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }), page.click("button[type=submit]")]);
const seenLinks = new Set();
const resolve = (r) => {
  if (!r.includes("[")) return r;
  const re = new RegExp("^" + r.replace(/\[\.\.\.[^\]]+\]/g, ".+").replace(/\[[^\]]+\]/g, "[^/?#]+") + "$");
  for (const l of seenLinks) if (re.test(l)) return l;
  return null;
};
// static first so dynamic links get discovered
const ordered = [...routes.filter((r) => !r.includes("[")), ...routes.filter((r) => r.includes("["))];
const out = [];
for (const r of ordered) {
  const url = resolve(r);
  if (!url) { out.push({ route: r, skipped: "no link found" }); continue; }
  errors.length = 0;
  const t0 = Date.now();
  let status = 0;
  try { const resp = await page.goto(BASE + url, { waitUntil: "load", timeout: 45000 }); status = resp?.status() ?? 0; } catch (e) { out.push({ route: r, url, error: String(e).slice(0, 120) }); continue; }
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  const ms = Date.now() - t0;
  for (const h of await page.$$eval("a[href^='/']", (as) => as.map((a) => a.getAttribute("href").split("#")[0]))) seenLinks.add(h.split("?")[0]);
  const m = await page.evaluate(() => {
    const zoom = parseFloat(getComputedStyle(document.documentElement).zoom || "1") || 1;
    const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
    const inter = [...document.querySelectorAll("a[href],button,input:not([type=hidden]),select,textarea,[role=button],summary")].filter(vis);
    let lt24 = 0, lt44 = 0, noname = 0; const smallSamples = [];
    for (const el of inter) {
      const r = el.getBoundingClientRect(); const mn = Math.min(r.width, r.height) * zoom;
      if (el.tagName === "INPUT" && (el.type === "checkbox" || el.type === "radio")) { if (mn < 24) lt24++; continue; }
      // inline text links inside paragraphs are exempt from 2.5.8
      if (el.tagName === "A" && getComputedStyle(el).display === "inline" && el.closest("p,li,td")) continue;
      if (mn < 24) { lt24++; if (smallSamples.length < 4) smallSamples.push((el.getAttribute("aria-label") || el.textContent || el.tagName).trim().slice(0, 30) + ` ${Math.round(r.width*zoom)}x${Math.round(r.height*zoom)}`); }
      if (mn < 44) lt44++;
      const name = (el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent || el.getAttribute("placeholder") || el.value || "").trim();
      if (!name && !el.labels?.length && !el.querySelector("img[alt]:not([alt=''])")) noname++;
    }
    let tiny = 0; const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set();
    while (tw.nextNode()) { const n = tw.currentNode; if (!n.textContent.trim()) continue; const el = n.parentElement; if (!el || seen.has(el)) continue; seen.add(el); if (!vis(el)) continue; const fs = parseFloat(getComputedStyle(el).fontSize) * zoom; if (fs < 12) tiny++; }
    const h1 = document.querySelectorAll("h1").length;
    const main = document.querySelector("main");
    return {
      zoom, title: document.title, h1, h1text: document.querySelector("h1")?.textContent?.trim().slice(0, 60) ?? "",
      overflowX: document.documentElement.scrollWidth - window.innerWidth, height: document.documentElement.scrollHeight,
      dom: document.getElementsByTagName("*").length, inter: inter.length, lt24, lt44, noname, tiny, textEls: seen.size, smallSamples,
      emoji: (main?.innerText.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu) || []).length,
      words: (main?.innerText || "").split(/\s+/).length, buttons: document.querySelectorAll("main button, main a[class*=btn], main [class*=button]").length,
      details: document.querySelectorAll("main details").length, tables: document.querySelectorAll("main table").length,
      missing: (document.body.innerText.match(/Donnée manquante/g) || []).length,
    };
  });
  let axe = [];
  if (only !== "tablet") {
    await page.addScriptTag({ path: AXE }).catch(() => {});
    axe = await page.evaluate(async () => { try { const r = await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }, resultTypes: ["violations"] }); return r.violations.map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, t: v.nodes[0]?.target?.join(" ") })); } catch (e) { return [{ id: "axe-error", impact: "", n: 0, t: String(e) }]; } }).catch(() => []);
  }
  const shot = `/tmp/ux/shots/${only}/${(url.replace(/\//g, "_") || "_root").slice(0, 120)}.jpg`;
  await page.screenshot({ path: shot, type: "jpeg", quality: 60, fullPage: only !== "desktop" ? false : false }).catch(() => {});
  out.push({ route: r, url, final: new URL(page.url()).pathname, status, ms, ...m, axe, errors: [...errors].slice(0, 5), shot });
  process.stdout.write(".");
}
writeFileSync(`/tmp/ux/crawl-${only}.json`, JSON.stringify(out, null, 1));
await browser.close();
console.log("\ndone", out.length);

// Crawler d'audit : visite toutes les pages accessibles par lien, pour un compte donné, et note chaque anomalie.
import { createRequire } from "node:module";
import { writeFileSync, readFileSync } from "node:fs";
const require = createRequire(process.cwd() + "/package.json");
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://localhost:3000";
const PW = process.env.DEMO_PASSWORD;
const [, , who = "direction", out = (process.env.AUDIT_DIR || "/tmp/audit-bugs") + "/out-direction.json", vw = "1440"] =
  process.argv;
const width = Number(vw);
const mobile = width < 600;
const seedRoutes = JSON.parse(readFileSync((process.env.AUDIT_DIR || "/tmp/audit-bugs") + "/routes.json", "utf8"));
const MAX = Number(process.env.MAX || 1500);

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width, height: mobile ? 844 : 900 },
  locale: "fr-FR",
  // La CSP « upgrade-insecure-requests » casse les images en http://localhost.
  bypassCSP: true,
  timezoneId: "Europe/Paris",
  ...(mobile ? { isMobile: true, hasTouch: true, deviceScaleFactor: 1 } : {}),
});
if (who !== "anon") {
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", process.env.AUDIT_EMAIL || `demo.${who}@altair.local`);
  await p.fill("#password", PW);
  await Promise.all([
    p.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }),
    p.click("button[type=submit]"),
  ]);
  console.error("connecté :", p.url());
  await p.close();
}

const norm = (path) =>
  path
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id")
    .replace(/\/\d+(?=\/|$)/g, "/:n")
    .replace(/\/[A-Za-z0-9_-]{20,}(?=\/|$)/g, "/:tok");
const seen = new Set();
const perPattern = new Map();
const queue = [];
// ONLY=/achats,/stocks : ne suivre que ces préfixes (audit d'un module).
const ONLY = (process.env.ONLY || "").split(",").filter(Boolean);
const push = (path, from) => {
  if (seen.has(path)) return;
  if (ONLY.length && !ONLY.some((o) => path === o || path.startsWith(o + "/") || path.startsWith(o + "?"))) return;
  const pat = norm(path.split("?")[0]) + (path.includes("?") ? "?" : "");
  const n = perPattern.get(pat) || 0;
  if (n >= (path.includes("?") ? 3 : 2)) return;
  perPattern.set(pat, n + 1);
  seen.add(path);
  queue.push({ path, from });
};
for (const r of seedRoutes) push(r, "seed");

const BAD_TEXT = [
  [/\bNaN\b/, "NaN"],
  [/\bundefined\b/, "undefined"],
  [/\[object Object\]/, "[object Object]"],
  [/Invalid Date/, "Invalid Date"],
  [/\bInfinity\b/, "Infinity"],
  [/\bnull\b(?! ?(?:et|ou) )/, "null"],
  [/\{\{|\}\}/, "accolades de gabarit"],
  [/TODO|FIXME|lorem ipsum/i, "texte de chantier"],
];
const results = [];
const skip = (p) =>
  /\/(logout|deconnexion)\b|\/api\/|\.(pdf|csv|xlsx|ics|zip|png|jpe?g|webp|svg)(\?|$)|\/export|\/pdf|\/telecharger|\/fichier|\/photo\/|\/signature\/|\/document\/|\/modele$|\/trame|\/ouvrir\//.test(
    p,
  );

async function visit({ path, from }) {
  const page = await ctx.newPage();
  const rec = { path, from, console: [], pageErrors: [], failed: [], bad: [] };
  page.on("console", (m) => {
    if (m.type() === "error") rec.console.push(m.text().slice(0, 300));
  });
  page.on("pageerror", (e) => rec.pageErrors.push(String(e.message).slice(0, 300)));
  page.on("response", (r) => {
    const u = r.url();
    if (u.startsWith(BASE) && r.status() >= 400 && r.request().resourceType() !== "document")
      rec.failed.push(`${r.status()} ${u.slice(BASE.length, BASE.length + 150)}`);
  });
  const t0 = Date.now();
  try {
    const resp = await page.goto(BASE + path, { waitUntil: "load", timeout: 45000 });
    rec.status = resp?.status();
    await page.waitForTimeout(600);
    rec.ms = Date.now() - t0;
    rec.final = page.url().slice(BASE.length);
    const info = await page.evaluate(() => {
      const main = document.querySelector("main") || document.body;
      const text = main.innerText || "";
      const links = [...document.querySelectorAll("a[href]")]
        .map((a) => a.getAttribute("href"))
        .filter((h) => h && h.startsWith("/") && !h.startsWith("//"));
      return {
        text,
        title: document.title,
        h1: document.querySelector("h1")?.innerText?.slice(0, 120) || "",
        moduleError: !!document.querySelector("[data-module-error]"),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        links,
        emptyButtons: [...document.querySelectorAll("button, a")].filter(
          (b) =>
            b.offsetParent &&
            !(b.innerText || "").trim() &&
            !b.getAttribute("aria-label") &&
            !b.getAttribute("title") &&
            !b.querySelector("img[alt]:not([alt=''])"),
        ).length,
        imgsBroken: [...document.images]
          .filter((i) => i.complete && i.naturalWidth === 0 && i.src)
          .map((i) => i.src.slice(0, 120)),
        dupIds: (() => {
          const c = {};
          document.querySelectorAll("[id]").forEach((e) => (c[e.id] = (c[e.id] || 0) + 1));
          return Object.keys(c)
            .filter((k) => c[k] > 1)
            .slice(0, 5);
        })(),
      };
    });
    rec.title = info.title;
    rec.h1 = info.h1;
    rec.moduleError = info.moduleError;
    rec.notFound = /Page introuvable/.test(info.text);
    rec.overflow = info.overflow;
    rec.emptyButtons = info.emptyButtons;
    rec.imgsBroken = info.imgsBroken;
    rec.dupIds = info.dupIds;
    for (const [re, label] of BAD_TEXT) {
      const m = info.text.match(re);
      if (m) {
        const i = m.index;
        rec.bad.push(`${label} : «${info.text.slice(Math.max(0, i - 60), i + 40).replace(/\s+/g, " ")}»`);
      }
    }
    for (const h of info.links) {
      const clean = h.split("#")[0];
      if (clean && !skip(clean)) push(clean, path);
      else if (clean && /\/(export|pdf|telecharger)|\.(pdf|csv|xlsx|ics)/.test(clean))
        rec.downloads = [...(rec.downloads || []), clean];
    }
  } catch (e) {
    rec.error = String(e.message).split("\n")[0];
  }
  await page.close();
  results.push(rec);
}

let i = 0;
const worker = async () => {
  while (queue.length && i < MAX) {
    const job = queue.shift();
    i++;
    if (i % 25 === 0) console.error(`${i} pages, file ${queue.length}`);
    await visit(job);
  }
};
while (queue.length && i < MAX) await Promise.all(Array.from({ length: Number(process.env.CONC || 4) }, worker));

// Téléchargements : statut seulement
const dl = [...new Set(results.flatMap((r) => (r.downloads || []).map((d) => d + "\t" + r.path)))].slice(0, 200);
const downloads = [];
for (const line of dl) {
  const [u, from] = line.split("\t");
  try {
    const r = await ctx.request.get(BASE + u, { timeout: 60000, maxRedirects: 0 });
    downloads.push({ u, from, status: r.status(), type: r.headers()["content-type"], len: (await r.body()).length });
  } catch (e) {
    downloads.push({ u, from, error: String(e.message).split("\n")[0] });
  }
}
writeFileSync(out, JSON.stringify({ who, width, results, downloads }, null, 1));
console.error(`fini : ${results.length} pages, ${downloads.length} téléchargements`);
await browser.close();

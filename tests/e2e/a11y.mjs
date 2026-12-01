/**
 * Contrôle d'accessibilité automatique (P0 §23, ADR-186) : axe-core (règles WCAG 2.1 niveaux A et AA) sur les pages
 * principales, en mode clair (thème unique), sur l'application lancée avec la base de démonstration.
 * Usage : BASE_URL=http://localhost:3000 DEMO_PASSWORD=... pnpm test:a11y
 * Échoue sur toute violation « critique » ou « sérieuse » ; les autres sont listées (à corriger au fil de l'eau).
 */
import { chromium } from "playwright";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const AXE = require.resolve("axe-core/axe.min.js");
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PW = process.env.DEMO_PASSWORD;
if (!PW) { console.error("DEMO_PASSWORD requis"); process.exit(2); }

/** Pages publiques puis pages connectées (direction de la démonstration). */
const PUBLIC = ["/login", "/mot-de-passe-oublie", "/inscription"];
const PAGES = [
  "/", "/finance/resultat", "/ventes", "/achats", "/stocks", "/planning", "/equipe", "/haccp", "/reservations",
  "/clients", "/banque", "/connect", "/conformite", "/documents", "/administration", "/profil", "/notifications", "/aide",
];
const BLOCKING = new Set(["critical", "serious"]);

const browser = await chromium.launch();
const report = [];
let blocking = 0;

async function audit(page, url, scheme) {
  await page.goto(BASE + url);
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.addScriptTag({ path: AXE });
  const res = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] }, resultTypes: ["violations"] });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length, target: v.nodes[0]?.target?.join(" ") ?? "" }));
  });
  for (const v of res) {
    const bad = BLOCKING.has(v.impact);
    if (bad) blocking++;
    report.push(`${bad ? "✗" : "·"} [${scheme}] ${url}  ${v.impact}  ${v.id} (${v.nodes} élément(s)) : ${v.help} — ${v.target}`);
  }
  if (!res.length) report.push(`✓ [${scheme}] ${url}`);
}

for (const scheme of ["light"]) { // thème clair unique depuis le 01/12/2026
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "fr-FR", colorScheme: scheme });
  const page = await ctx.newPage();
  for (const url of PUBLIC) await audit(page, url, scheme);
  await page.goto(BASE + "/login");
  await page.fill("#email", "demo.direction@altair.local");
  await page.fill("#password", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(BASE + "/");
  for (const url of PAGES) await audit(page, url, scheme);
  await ctx.close();
}
await browser.close();
for (const l of report) console.log(l);
console.log(`\n${blocking} violation(s) critique(s) ou sérieuse(s)`);
process.exit(blocking ? 1 : 0);

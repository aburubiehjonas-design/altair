/**
 * Contrôle d'accessibilité automatique (P0 §23, ADR-186) : axe-core (règles WCAG 2.1 niveaux A et AA) sur les pages
 * principales, en mode clair (thème unique), sur l'application lancée avec la base de démonstration.
 * Usage : BASE_URL=http://localhost:3000 DEMO_PASSWORD=... pnpm test:a11y
 * Échoue sur toute violation « critique » ou « sérieuse » ; les autres sont listées (à corriger au fil de l'eau).
 * Lisible et touchable (UX-11/12/36, audit UX v0.462) : échoue aussi sur un texte affiché sous 12 px (zoom de densité
 * de l'ordinateur compris) et, au téléphone, sur une cible tactile sous 24 px (WCAG 2.2 2.5.8 ; lien dans une phrase exempté).
 * A11Y_FULL=1 (contrôle de nuit, .github/workflows/ux-nuit.yml) : toutes les pages atteintes par les liens de l'application,
 * à l'ordinateur et au téléphone, au lieu de la liste ci-dessous.
 */
import { chromium } from "playwright";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const AXE = require.resolve("axe-core/axe.min.js");
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PW = process.env.DEMO_PASSWORD;
if (!PW) {
  console.error("DEMO_PASSWORD requis");
  process.exit(2);
}

/** Pages publiques puis pages connectées (direction de la démonstration). */
const PUBLIC = ["/login", "/mot-de-passe-oublie", "/inscription"];
const PAGES = [
  "/",
  "/finance/resultat",
  "/ventes",
  "/achats",
  "/stocks",
  "/planning",
  "/equipe",
  "/haccp",
  "/clients",
  "/banque",
  "/connect",
  "/administration",
  "/profil",
  "/notifications",
  "/mon-planning/notifications",
  "/mon-planning/notifications/reglages",
  "/aide",
  "/idees",
  "/ialtair",
  // Pages visibles où l'audit UX v0.462 a mesuré le plus de petits textes, de petites cibles ou une violation axe.
  "/haccp/releves",
  "/haccp/pms",
  "/haccp/historique",
  "/haccp/visite-blanche",
  "/haccp/receptions/nouvelle",
  "/achats/catalogue",
  "/rh",
  "/administratif",
  "/administratif/controles",
  "/administratif/controles/hygiene",
  "/administratif/documents",
  "/administratif/affichage",
  "/administratif/annuaire",
  "/administratif/postes",
  "/administratif/postes/nouvelle?modele=serveur",
  "/administratif/ventes",
  "/administratif/ventes/qcm",
  "/administratif/ventes/resultats",
  "/administratif/objectif",
  "/administratif/objectif/semaine",
  "/administratif/objectif/bilan",
  "/rh/masse-salariale",
  "/pointeuse/emargement",
  "/finance/mon-argent",
  "/finance/simulations",
  "/menus",
  "/mes-fichiers",
  "/notifications/preferences",
  "/aide/applications",
  "/aide?depuis=/planning",
  "/aide?q=frigo",
  "/aide/lexique",
  "/aide/relever-les-temperatures",
  "/ventes/analyse",
];
/** Format téléphone (UX-007) : écrans de terrain, direction puis gérant. */
const PHONE_PAGES = [
  "/haccp",
  "/haccp/registres",
  "/service/caisse",
  "/planning",
  "/stocks",
  "/acces-refuse?permission=finance.view",
  "/achats/catalogue",
  "/haccp/receptions/nouvelle",
  "/pointeuse/paie",
  "/finance/resultat",
  "/rh/masse-salariale",
  "/notifications/preferences",
];
const FULL = process.env.A11Y_FULL === "1";
const MAX_PAGES = 400;
const BLOCKING = new Set(["critical", "serious"]);

const browser = await chromium.launch();
const report = [];
let blocking = 0;

/** Textes affichés sous 12 px et, au doigt, cibles sous 24 px (mêmes mesures que l'audit UX, docs/audit-ux-ui/outils). */
async function measure(page) {
  return page.evaluate(() => {
    const zoom = parseFloat(getComputedStyle(document.documentElement).zoom || "1") || 1;
    const touch = matchMedia("(pointer: coarse)").matches;
    const vis = (el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && s.display !== "none" && s.opacity !== "0";
    };
    const tiny = [];
    const seen = new Set();
    const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (tw.nextNode()) {
      const el = tw.currentNode.parentElement;
      if (!tw.currentNode.textContent.trim() || !el || seen.has(el)) continue;
      seen.add(el);
      // Hors mesure : texte pour lecteurs d'écran, graphiques SVG (mis à l'échelle de leur boîte), aperçu d'un document imprimé.
      if (el.closest(".sr-only, svg, [data-print-preview], script, style, noscript") || !vis(el)) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize) * zoom;
      if (fs < 11.95) tiny.push(`${el.textContent.trim().slice(0, 30)} ${fs.toFixed(1)}px`);
    }
    const small = [];
    if (touch) {
      for (const el of document.querySelectorAll(
        "main a[href], main button, main input:not([type=hidden]), main select, main textarea, main summary, header a, header button",
      )) {
        if (!vis(el)) continue;
        if (el.tagName === "A" && getComputedStyle(el).display === "inline" && el.closest("p, li, td, dd, label, span"))
          continue;
        const r = el.getBoundingClientRect();
        if (r.right < 0 || r.left > innerWidth) continue;
        // Zone de toucher étendue par un pseudo-élément (pastille « ? ») : la cible réelle fait 44 px.
        if (el.hasAttribute("data-touch-halo")) continue;
        if (Math.min(r.width, r.height) * zoom < 24)
          small.push(
            `${(el.getAttribute("aria-label") || el.textContent || el.tagName).trim().slice(0, 30)} ${Math.round(r.width)}×${Math.round(r.height)}`,
          );
      }
    }
    return { tiny, small };
  });
}

async function audit(page, url, scheme) {
  let resp;
  try {
    resp = await page.goto(BASE + url);
  } catch (e) {
    // Lien vers un fichier (ex. /equipe/registre, registre du personnel en CSV) trouvé par le contrôle de nuit : ce n'est pas
    // une page, rien à mesurer (avant : tout le contrôle s'arrêtait sur « Download is starting », depuis le 16/12).
    if (String(e).includes("Download is starting")) {
      report.push(`↓ [${scheme}] ${url} (téléchargement, ignoré)`);
      return;
    }
    throw e;
  }
  // Route de fichier (PDF, ZIP, tableur) ouverte sans ses paramètres : réponse texte, pas une page à mesurer.
  if (resp && !(resp.headers()["content-type"] ?? "").includes("text/html")) {
    report.push(`↓ [${scheme}] ${url} (pas une page : ${resp.headers()["content-type"] ?? "?"}, ignoré)`);
    return;
  }
  await page.waitForLoadState("networkidle").catch(() => {});
  const m = await measure(page);
  if (m.tiny.length) {
    blocking++;
    report.push(
      `✗ [${scheme}] ${url}  lisibilité : ${m.tiny.length} texte(s) sous 12 px affichés — ${m.tiny.slice(0, 3).join(" ; ")}`,
    );
  }
  if (m.small.length) {
    blocking++;
    report.push(
      `✗ [${scheme}] ${url}  cibles : ${m.small.length} cible(s) tactile(s) sous 24 px — ${m.small.slice(0, 3).join(" ; ")}`,
    );
  }
  await page.addScriptTag({ path: AXE });
  const res = await page.evaluate(async () => {
    // Toutes les règles WCAG sont bloquantes, « meta-viewport » compris depuis UX-14 (zoom rendu au site le 15/12/2026 ;
    // il ne reste bloqué que sur les tablettes appairées et dans les applications des stores, hors de ce contrôle).
    // « target-size » d'axe est remplacé par la mesure des cibles ci-dessus : axe compte comme trop petite une cible
    // momentanément cachée par une barre collante (« Enregistrer les relevés »), selon la hauteur des données de la page.
    const r = await axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
      rules: { "target-size": { enabled: false } },
      resultTypes: ["violations"],
    });
    return r.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.length,
      target: v.nodes[0]?.target?.join(" ") ?? "",
    }));
  });
  for (const v of res) {
    const bad = BLOCKING.has(v.impact);
    if (bad) blocking++;
    report.push(
      `${bad ? "✗" : "·"} [${scheme}] ${url}  ${v.impact}  ${v.id} (${v.nodes} élément(s)) : ${v.help} — ${v.target}`,
    );
  }
  if (!res.length && !m.tiny.length && !m.small.length) report.push(`✓ [${scheme}] ${url}`);
}

/** Toutes les pages de l'application atteintes par ses liens (contrôle de nuit), sans téléchargement ni déconnexion. */
async function discover(page) {
  const seen = new Set(["/"]);
  const queue = ["/"];
  while (queue.length && seen.size < MAX_PAGES) {
    const url = queue.shift();
    await page.goto(BASE + url).catch(() => {});
    const links = await page
      .evaluate(() => [...document.querySelectorAll("a[href^='/']")].map((a) => a.getAttribute("href")))
      .catch(() => []);
    for (const raw of links) {
      const path = raw.split("#")[0].split("?")[0];
      if (
        !path ||
        seen.has(path) ||
        /\/(pdf|csv|export|telecharger|api|logout|deconnexion)(\/|$)|\.(pdf|csv|xlsx|zip|png|jpg)$/.test(path)
      )
        continue;
      if (/^\/(decouvrir|login|inscription|tablette|carte|mon-planning|plateforme)/.test(path)) continue;
      seen.add(path);
      queue.push(path);
    }
  }
  return [...seen];
}

for (const scheme of ["light"]) {
  // thème clair unique depuis le 01/12/2026
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "fr-FR",
    colorScheme: scheme,
  });
  const page = await ctx.newPage();
  for (const url of PUBLIC) await audit(page, url, scheme);
  await page.goto(BASE + "/login");
  await page.fill("#email", "demo.direction@altair.local");
  await page.fill("#password", PW);
  await page.click("button[type=submit]");
  await page.waitForURL(BASE + "/");
  const all = FULL ? await discover(page) : null;
  for (const url of all ?? PAGES) await audit(page, url, scheme);
  await ctx.close();
  for (const email of ["demo.direction@altair.local", "demo.gerant@altair.local"]) {
    const phone = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      locale: "fr-FR",
      colorScheme: scheme,
    });
    const p = await phone.newPage();
    await p.goto(BASE + "/login");
    await p.fill("#email", email);
    await p.fill("#password", PW);
    await p.click("button[type=submit]");
    await p.waitForURL((u) => !u.pathname.startsWith("/login"));
    if (all && email !== "demo.direction@altair.local") {
      await phone.close();
      continue;
    }
    for (const url of all ?? PHONE_PAGES) await audit(p, url, `${scheme} téléphone ${email.split("@")[0]}`);
    await phone.close();
  }
}
await browser.close();
for (const l of report) console.log(l);
console.log(`\n${blocking} violation(s) critique(s) ou sérieuse(s)`);
process.exit(blocking ? 1 : 0);

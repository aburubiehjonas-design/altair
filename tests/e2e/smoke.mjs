/**
 * Parcours de bout en bout sur l'application lancée (pnpm build && pnpm start, base de démo).
 * Usage : BASE_URL=http://localhost:3000 DEMO_PASSWORD=... pnpm test:e2e
 *
 * Les scénarios sont rangés par module dans tests/e2e/parcours/ (lot 6 de l'audit du code, v0.488) et passent dans
 * l'ordre des fichiers : certains réutilisent ce qu'un module précédent a créé (fournisseur, salarié), voir `state`.
 * - Relance ciblée : `E2E_ONLY=06-haccp,11-droits pnpm test:e2e` (préfixe ou nom de fichier ; les modules dont il dépend
 *   sont ajoutés tout seuls). `E2E_SKIP=03-achats,04-equipe` retire des modules (morceaux parallèles de la CI).
 * - Rapport : un tableau par module dans la console et dans le résumé de la CI (GITHUB_STEP_SUMMARY), et un fichier
 *   JUnit (E2E_JUNIT=chemin) lisible par les outils de CI.
 * - SCREENSHOTS=dossier enregistre les captures (et celles des échecs).
 */
import { chromium } from "playwright";
import { appendFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BASE, PW, SHOTS, selectModules, setCentralPurchasing } from "./lib.mjs";

if (!PW) {
  console.error("DEMO_PASSWORD requis");
  process.exit(2);
}

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "parcours");
const modules = selectModules(
  readdirSync(DIR)
    .filter((f) => f.endsWith(".mjs"))
    .map((f) => f.replace(/\.mjs$/, ""))
    .sort(),
  process.env.E2E_ONLY,
  process.env.E2E_SKIP,
);
if (!modules.length) {
  console.error(`Aucun module ne correspond à E2E_ONLY=${process.env.E2E_ONLY} E2E_SKIP=${process.env.E2E_SKIP}`);
  process.exit(2);
}

/** [module, ✓|✗, scénario, durée ms, message d'erreur] */
const results = [];
let current = "";

// Caméra simulée : la borne de pointage prend une photo (réglage « À chaque pointage » choisi plus loin).
const browser = await chromium.launch({
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});

const step = async (name, fn) => {
  const t0 = Date.now();
  try {
    await fn();
    results.push([current, "✓", name, Date.now() - t0]);
  } catch (e) {
    results.push([current, "✗", name, Date.now() - t0, e.message.split("\n")[0]]);
    // Détail pour la CI : sélecteur attendu (journal d'appel de Playwright) et adresse de chaque page ouverte.
    console.error(`✗ [${current}] ${name}\n${e.message.split("\n").slice(0, 12).join("\n")}`);
    for (const c of browser.contexts())
      for (const pg of c.pages()) {
        // Avec le refus affiché et le bouton d'envoi : l'adresse seule ne disait pas si le geste était parti ou refusé.
        const vu = await pg
          .locator('[role="alert"]:visible, form button[type="submit"]:visible')
          .evaluateAll((es) =>
            es
              .slice(0, 6)
              .map((x) => `${x.disabled ? "(bloqué) " : ""}${x.textContent.trim().replace(/\s+/g, " ").slice(0, 120)}`),
          )
          .catch(() => []);
        console.error(`  page ouverte : ${pg.url()}${vu.length ? `\n    à l'écran : ${vu.join(" | ")}` : ""}`);
      }
    if (SHOTS)
      for (const c of browser.contexts())
        for (const pg of c.pages())
          await pg
            .screenshot({ path: path.join(SHOTS, `echec-${results.length}.png`), fullPage: true })
            .catch(() => {});
  }
};
const shot = async (page, name) => {
  if (!SHOTS) return;
  const take = () => page.screenshot({ path: path.join(SHOTS, name + ".png"), fullPage: true });
  // Image d'illustration, prise après les vérifications. Chromium échoue parfois (« Unable to capture screenshot », machine de CI
  // chargée, 23/12) : une seconde prise, et une seconde seulement.
  await take().catch(async () => {
    await page.waitForTimeout(500);
    await take();
  });
};

async function loginAs(email, password = PW) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "fr-FR",
    colorScheme: "dark",
  });
  const page = await ctx.newPage();
  await page.goto(BASE + "/login");
  await page.fill("#email", email);
  await page.fill("#password", password);
  await page.click("button[type=submit]");
  return { ctx, page };
}

await setCentralPurchasing(true);
const owner = await loginAs("demo.direction@altair.local");
const state = { e2eSupplier: "", first: "", lastPunchAt: 0 };

for (const m of modules) {
  current = m;
  const { default: run } = await import(pathToFileURL(path.join(DIR, `${m}.mjs`)).href);
  const before = results.length;
  try {
    await run({ browser, step, shot, loginAs, owner, state });
  } catch (e) {
    results.push([m, "✗", "module interrompu", 0, e.message.split("\n")[0]]);
    console.error(`✗ [${m}] module interrompu : ${e.message}`);
  }
  const mine = results.slice(before);
  console.log(
    `${mine.every((r) => r[1] === "✓") ? "✓" : "✗"} ${m} : ${mine.filter((r) => r[1] === "✓").length}/${mine.length}`,
  );
}

await browser.close();

const failed = results.filter((r) => r[1] === "✗");
for (const r of results) console.log(`${r[1]}  [${r[0]}] ${r[2]}${r[4] ? `  ${r[4]}` : ""}`);
console.log(`\n${results.length - failed.length}/${results.length} scénarios réussis`);

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
if (process.env.E2E_JUNIT) {
  const suites = modules.map((m) => {
    const rs = results.filter((r) => r[0] === m);
    const cases = rs.map(
      (r) =>
        `    <testcase classname="e2e.${m}" name="${esc(r[2])}" time="${(r[3] / 1000).toFixed(1)}">${r[1] === "✗" ? `<failure message="${esc(r[4] ?? "")}"/>` : ""}</testcase>`,
    );
    return `  <testsuite name="${m}" tests="${rs.length}" failures="${rs.filter((r) => r[1] === "✗").length}">\n${cases.join("\n")}\n  </testsuite>`;
  });
  writeFileSync(
    process.env.E2E_JUNIT,
    `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="ALTAIR e2e">\n${suites.join("\n")}\n</testsuites>\n`,
  );
}
if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = modules.map((m) => {
    const rs = results.filter((r) => r[0] === m);
    const ko = rs.filter((r) => r[1] === "✗").length;
    return `| ${ko ? "✗" : "✓"} | ${m} | ${rs.length - ko}/${rs.length} | ${Math.round(rs.reduce((n, r) => n + r[3], 0) / 1000)} s |`;
  });
  const fails = failed.map((r) => `- **${r[0]}** › ${r[2]} : ${r[4] ?? ""}`);
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    [
      `### Parcours e2e : ${results.length - failed.length}/${results.length}`,
      "",
      "| | Module | Réussis | Durée |",
      "|---|---|---|---|",
      ...rows,
      "",
      ...fails,
      "",
    ].join("\n"),
  );
}
process.exit(failed.length ? 1 : 0);

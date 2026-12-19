/**
 * Outils communs aux parcours de bout en bout (tests/e2e/parcours/*.mjs), lancés par tests/e2e/smoke.mjs.
 */
import assert from "node:assert/strict";
import pg from "pg";

export const BASE = process.env.BASE_URL ?? "http://localhost:3000";
export const PW = process.env.DEMO_PASSWORD;
export const SHOTS = process.env.SCREENSHOTS;

/** Établissement « Brasserie Démo » sur une page HACCP (le choix s'applique sans bouton depuis H-05) : ouvert par l'adresse. */
export async function pickBrasserie(p) {
  if (!(await p.locator("#h-e").count())) return;
  const v = await p.locator("#h-e option", { hasText: "Brasserie Démo" }).getAttribute("value");
  const u = new URL(p.url());
  if (u.searchParams.get("e") === v) return;
  u.searchParams.set("e", v);
  await p.goto(u.toString());
}

// v0.233 : Fournisseurs, Mercuriales et Meilleur prix sont réservés à la centrale d'achat ALTAIR
// (super-administrateur ou responsable des achats). Les comptes de démonstration qui créent
// fournisseurs et tarifs dans ce parcours reçoivent donc le rôle « responsable des achats ».
export async function setCentralPurchasing(on) {
  const sql = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await sql.connect();
  try {
    await sql.query(
      "UPDATE users SET platform_purchasing = $1 WHERE email IN ('demo.direction@altair.local', 'demo.gerant@altair.local')",
      [on],
    );
  } finally {
    await sql.end();
  }
}

/** Cases d'accès salarié cochées exactement (une case décochée pendant l'hydratation pouvait revenir cochée sur la CI). */
export async function setAccessParts(p, wanted) {
  // v0.337 : cases par module ; seules les cases affichées sont vérifiées (l'ancien « Espace salarié » n'est plus proposé).
  // On attend les cases (le clic sur l'onglet « Accès à ALTAIR » n'a peut-être pas fini de charger la page).
  await p.locator("input[name=parts][value=haccp]").first().waitFor();
  await p.waitForLoadState("networkidle");
  const all = await p.locator("input[name=parts]").evaluateAll((els) => els.map((e) => e.value));
  const ok = async () => {
    for (const v of all)
      if ((await p.locator(`input[name=parts][value=${v}]`).isChecked()) !== wanted.includes(v)) return false;
    return true;
  };
  for (let i = 0; i < 5 && !(await ok()); i++) {
    for (const v of all) {
      const box = p.locator(`input[name=parts][value=${v}]`);
      if (wanted.includes(v)) await box.check();
      else await box.uncheck();
    }
    await p.waitForTimeout(200);
  }
  assert.equal(await ok(), true, `cases d'accès ${wanted.join("+")}`);
}

/** Modules qui réutilisent des données créées par un module précédent (le fournisseur E2E, le salarié E2E). */
const NEEDS = {
  "05-inscription-appareils": ["03-achats-stocks"],
  // Photo « À chaque pointage » réglée au parcours 04 (borne du parcours 06).
  "06-haccp": ["04-equipe-planning"],
  // Plat « Salade E2E » créé au parcours 03 (affichage des prix du parcours 12).
  "12-studio-conformite": ["03-achats-stocks"],
  "13-service-rh-mobile": ["04-equipe-planning"],
};

/**
 * Modules à lancer pour `E2E_ONLY` (nom, préfixe ou morceau de nom, séparés par des virgules), dépendances comprises.
 * `E2E_SKIP` (mêmes règles) retire des modules ; un module gardé qui en a besoin les remet (morceaux parallèles de la CI).
 */
export function selectModules(all, only, skip) {
  const list = (v) =>
    (v ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  const match = (m, ws) => ws.some((w) => m === w || m.startsWith(w) || m.includes(w));
  const wanted = list(only);
  const skipped = list(skip);
  const picked = new Set(all.filter((m) => (!wanted.length || match(m, wanted)) && !match(m, skipped)));
  for (const m of [...picked]) for (const dep of NEEDS[m] ?? []) picked.add(dep);
  return all.filter((m) => picked.has(m));
}

/**
 * Accepte la prochaine confirmation (UX-19, v0.502) : la fenêtre ALTAIR (« Confirmer ») et, par sécurité, une boîte du
 * navigateur. À appeler juste avant le clic qui la déclenche, comme `page.once("dialog")` avant.
 */
export function acceptNextConfirm(page) {
  page.once("dialog", (d) => void d.accept().catch(() => {}));
  page
    .locator("dialog[data-confirm-dialog] [data-confirm-ok]")
    .click({ timeout: 20000 })
    .catch(() => {});
}

/**
 * Choisit une valeur dans un filtre qui s'applique tout seul (SubmitOnChange, lot 3 UX) et attend la nouvelle adresse.
 * Si le choix est fait avant l'hydratation de la page (écouteur pas encore posé), on envoie le formulaire nous-mêmes.
 */
export async function pickFilter(page, selector, option, urlPattern) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.selectOption(selector, option);
  if (
    await page.waitForURL(urlPattern, { timeout: 8000 }).then(
      () => true,
      () => false,
    )
  )
    return;
  await page.locator(selector).evaluate((el) => el.form?.requestSubmit());
  await page.waitForURL(urlPattern);
}

/** Même chose pour un champ date d'un filtre automatique. */
export async function fillFilter(page, selector, value, urlPattern) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.fill(selector, value);
  if (
    await page.waitForURL(urlPattern, { timeout: 8000 }).then(
      () => true,
      () => false,
    )
  )
    return;
  await page.locator(selector).evaluate((el) => el.form?.requestSubmit());
  await page.waitForURL(urlPattern);
}

/** Trace une signature au doigt dans un SignaturePad (cadre `role="img"` au nom donné). */
export async function signPad(page, name = "Signez pour pointer", scope = page) {
  const pad = scope.getByRole("img", { name });
  await pad.waitFor();
  const b = await pad.boundingBox();
  await page.mouse.move(b.x + 30, b.y + b.height * 0.6);
  await page.mouse.down();
  await page.mouse.move(b.x + 120, b.y + b.height * 0.3, { steps: 8 });
  await page.mouse.move(b.x + 220, b.y + b.height * 0.7, { steps: 8 });
  await page.mouse.up();
}

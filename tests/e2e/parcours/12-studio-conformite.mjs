import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BASE, acceptNextConfirm, pickFilter, fillFilter } from "../lib.mjs";

/** Parcours e2e › Studio et conformité : charte, réseaux sociaux, conformité, masse salariale, ventes, DUERP, affichages, contrôleur. Lancé par tests/e2e/smoke.mjs. */
export default async function parcours({ step, shot, loginAs }) {
  await step(
    "Mes fichiers : un menu PDF rangé, retrouvé, ouvert et téléchargé ; les anciennes adresses Ma carte et Affichage y mènent",
    async () => {
      const g = await loginAs("demo.direction@altair.local");
      await g.page.waitForURL(BASE + "/");
      await g.page.goto(BASE + "/affichage");
      await g.page.waitForURL(/\/mes-fichiers/);
      const pdf = Buffer.from(
        "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
      );
      await g.page
        .locator("#mf-files")
        .setInputFiles({ name: "menu-brunch-e2e.pdf", mimeType: "application/pdf", buffer: pdf });
      await g.page.locator("[data-files-upload] button[type=submit]").click();
      await g.page.getByText("Fichier rangé dans « Menus ».").waitFor();
      const file = g.page.locator("[data-file]", { hasText: "menu brunch e2e" });
      await file.waitFor();
      assert.match(await file.innerText(), /Menu/);
      const [dl] = await Promise.all([g.page.waitForEvent("download"), file.locator("[data-file-download]").click()]);
      assert.equal(dl.suggestedFilename(), "menu-brunch-e2e.pdf");
      await g.page.locator('[data-files-kind="affiche"]').click();
      await g.page.getByText("Aucun fichier ne correspond").waitFor();
      await shot(g.page, "68b-mes-fichiers");
      await g.ctx.close();
    },
  );

  await step(
    "réseaux sociaux : une publication part d'une photo (plus du Studio), en attente d'accès Meta, plus de bloc Automatique",
    async () => {
      const g = await loginAs("demo.direction@altair.local");
      await g.page.waitForURL(BASE + "/");
      // MKT-03 (choix de Jonas du 17/12/2026, « Partir d'une photo ») : l'ancienne adresse mène à « Programmer » d'Instagram.
      await g.page.goto(BASE + "/reseaux-sociaux/nouveau");
      await g.page.waitForURL(/\/instagram\/programmer/);
      await g.page.getByText("Aucune photo").or(g.page.locator("[data-pick-photos]")).first().waitFor();
      await shot(g.page, "69-reseaux-sociaux-programmer");
      // v0.449 : Instagram et Facebook dans le menu Marketing ; les anciennes adresses redirigent.
      await g.page.goto(BASE + "/reseaux-sociaux/reglages");
      // v0.569 : connexions et réglages des réseaux dans Réglages › Connexions ; statistiques réunies.
      await g.page.waitForURL(/\/administration\/connexions/);
      // v0.634.2 : une ligne par compte, le détail s'ouvre au clic.
      await g.page.locator('[data-connection="meta"] > summary').click();
      await g.page.locator('[data-meta-state="awaiting"]').waitFor();
      // v0.582 (Jonas, 18/12) : plus de bloc « Automatique » ; réseaux et hashtags se choisissent dans « Programmer ».
      assert.equal(await g.page.locator('input[name="autoEvents"], input[name="autoReviews"]').count(), 0);
      await g.page.goto(BASE + "/facebook/statistiques");
      await g.page.waitForURL(/\/reseaux-sociaux\/statistiques/);
      // Audit Marketing MKA-02 (v0.705) : sans publication ni chiffre lu, un seul encadré au lieu des tuiles vides.
      await g.page
        .locator("[data-social-empty]")
        .or(g.page.locator("[data-social-figures]").getByText("Donnée manquante").first())
        .first()
        .waitFor();
      await g.ctx.close();
    },
  );

  await step("Administratif : la pièce choisie tient après la lecture du fichier, Entrée envoie l'e-mail", async () => {
    const g = await loginAs("demo.direction@altair.local");
    await g.page.waitForURL(BASE + "/");
    await g.page.goto(BASE + "/administratif/documents?piece=assur", { waitUntil: "networkidle" });
    const file = {
      name: "bail commercial.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(`%PDF-1.4\n% ${Date.now()}\n`),
    };
    await g.page.locator("#deposer input[name=file]").setInputFiles(file);
    await g.page.locator("[data-deposit-confirm]").waitFor();
    assert.equal(await g.page.locator("#d-piece").inputValue(), "assur", "C05-076 : la pièce demandée est gardée");
    // C05-079 : la pièce devinée pour un fichier ne reste pas quand on en choisit un autre que rien ne désigne.
    await g.page.goto(BASE + "/administratif/documents", { waitUntil: "networkidle" });
    await g.page.locator("#deposer input[name=file]").setInputFiles(file);
    await g.page.waitForFunction(() => document.querySelector("#d-piece")?.value === "bail");
    await g.page.locator("#deposer input[name=file]").setInputFiles({ ...file, name: "scan 12.pdf" });
    await g.page.waitForFunction(() => document.querySelector("#d-piece")?.value === "");
    await g.page.goto(BASE + "/administratif/controles/hygiene", { waitUntil: "networkidle" });
    await g.page.locator("#give-mail").fill("controle@exemple.test");
    await g.page.locator("#give-mail").press("Enter");
    // Avec ou sans boîte d'envoi, la réponse parle de l'e-mail (C05-077) : avant, un QR code se créait sans rien dire.
    await g.page
      .locator("[data-give]")
      .getByText(/Lien envoyé à|Aucune boîte d'envoi/)
      .waitFor();
    await g.ctx.close();
  });
  await step("contrôle : tout décocher le dit, le dossier entier ne revient pas (C05-111)", async () => {
    const g = await loginAs("demo.direction@altair.local");
    await g.page.waitForURL(BASE + "/");
    await g.page.goto(BASE + "/administratif/controles/hygiene?choisir=1", { waitUntil: "networkidle" });
    await g.page.locator("[data-choose] input[name=pieces]").evaluateAll((l) => l.forEach((x) => (x.checked = false)));
    await g.page.getByRole("button", { name: "Préparer ce dossier" }).click();
    await g.page.locator("[data-no-piece]").waitFor();
    assert.equal(await g.page.locator("[data-give]").count(), 0);
    await g.ctx.close();
  });
  await step("registre de sécurité : une liste modifiée garde son nouveau choix après l'enregistrement", async () => {
    const g = await loginAs("demo.direction@altair.local");
    await g.page.waitForURL(BASE + "/");
    await g.page.goto(BASE + "/administratif/securite", { waitUntil: "networkidle" });
    const card = g.page.locator("[data-safety-devices]");
    const place = `Bar e2e ${Date.now() % 100000}`;
    await card.locator("summary", { hasText: "Ajouter un moyen de secours" }).click();
    const add = card.locator("form").last();
    await add.locator("[name=kind]").selectOption("extincteur");
    await add.locator("[name=location]").fill(place);
    await add.locator("button[type=submit]").click();
    const row = card.locator("[data-device]", { hasText: place });
    await row.waitFor();
    await row.locator("summary").click();
    await row.locator("[name=kind]").selectOption("couverture");
    await row.locator("button", { hasText: "Enregistrer" }).click();
    await card.locator('[data-device="couverture"]', { hasText: place }).waitFor();
    await row.getByText("Moyen de secours corrigé.").waitFor();
    // C06-071 : la liste revenait à « Extincteur », et un second envoi le remettait.
    assert.equal(await row.locator("[name=kind]").inputValue(), "couverture");
    await row.locator("button", { hasText: "Enregistrer" }).click();
    await g.page.waitForLoadState("networkidle");
    await g.page.reload();
    await card.locator('[data-device="couverture"]', { hasText: place }).waitFor();
    await g.ctx.close();
  });

  await step("masse salariale : prévu, réel, ratio et détail par jour", async () => {
    const g = await loginAs("demo.direction@altair.local");
    await g.page.waitForURL(BASE + "/");
    await g.page.goto(BASE + "/finance/masse-salariale?p=mois");
    await g.page.locator("[data-section=payroll-tracking]").waitFor();
    for (const k of [
      "payroll_planned_loaded",
      "payroll_actual_loaded",
      "payroll_variance",
      "payroll_projection",
      "labor_ratio_actual",
    ])
      await g.page.locator(`[data-figure=${k}]`).waitFor();
    await g.page.locator("[data-section=payroll-days]").waitFor();
    await g.page.getByText("Semaine prochaine").click();
    await g.page.waitForURL(/p=semaine-suivante/);
    await g.page.locator("[data-section=payroll-tracking]").waitFor();
    await shot(g.page, "masse-salariale");
    // Primes (FIN-PAYROLL-014) : ajout puis suppression avec motif.
    await g.page.locator("[data-section=payroll-bonuses]").waitFor();
    await g.page.selectOption("#pb-emp", { index: 1 });
    await g.page.fill("#pb-label", "Prime e2e");
    await g.page.fill("#pb-amount", "120");
    await g.page.click("button:has-text('Ajouter la prime')");
    await g.page.getByText("Prime ajoutée :").waitFor();
    const row = g.page.locator("[data-bonus='Prime e2e']");
    await row.waitFor();
    await row.locator("input[name=reason]").fill("Test e2e");
    acceptNextConfirm(g.page);
    await row.locator("button:has-text('Supprimer')").click();
    await row.waitFor({ state: "detached" });
    await g.ctx.close();
  });

  await step("ventes détaillées : produits, grille jours × heures, services, tickets et fiche ticket", async () => {
    const g = await loginAs("demo.direction@altair.local");
    await g.page.waitForURL(BASE + "/");
    await g.page.goto(BASE + "/ventes/analyse");
    await pickFilter(g.page, "#d-e", { label: "Café Démo" }, /[?&]e=/);
    const from = new Date(Date.now() - 40 * 86400000).toISOString().slice(0, 10);
    await fillFilter(g.page, "#d-from", from, new RegExp("from=" + from)); // les filtres s'appliquent dès qu'on les change (lot 3 UX)
    await g.page.locator("[data-section=products] [data-product='Formule midi']").waitFor();
    await g.page.locator("[data-section=heatmap] td[data-cell]").first().waitFor();
    await g.page.locator("[data-section=services]").getByText("Midi", { exact: true }).first().waitFor();
    await g.page.locator("[data-section=servers]").getByText("Lou", { exact: true }).first().waitFor();
    await shot(g.page, "73-ventes-detaillees");
    await g.page.click("[data-testid=link-servers]");
    await g.page.waitForURL(/\/ventes\/serveurs\?/);
    const lou = g.page.locator("[data-section=server-ranking] tr[data-server=lou]");
    await lou.getByText("Lou Essai", { exact: true }).first().waitFor();
    await lou.getByText("Automatique", { exact: true }).first().waitFor();
    await shot(g.page, "76-serveurs-productivite");
    await g.page.goBack();
    await g.page.locator("[data-section=servers]").waitFor();
    await pickFilter(g.page, "#d-service", { label: "Soir" }, /service=Soir/);
    assert.equal(
      await g.page.locator("[data-section=products] [data-product='Formule midi']").count(),
      0,
      "filtre service appliqué",
    );
    await g.page.locator("a", { hasText: "Tickets" }).first().click();
    await g.page.waitForURL(/\/ventes\/tickets\?/);
    await g.page.fill("#t-q", "DEMO-CAF");
    await g.page.click("form[aria-label='Filtres des ventes détaillées'] button[type=submit]");
    await g.page.locator("tr[data-ticket] a").first().click();
    await g.page.waitForURL(/\/ventes\/tickets\/detail\?/);
    await g.page.locator("[data-section=ticket-lines]").getByText("Plat du soir").waitFor();
    await shot(g.page, "74-fiche-ticket");
    await g.ctx.close();
  });

  await step("import automatique : export de caisse inconnu associé une fois, puis importé sans saisie", async () => {
    const g = await loginAs("demo.direction@altair.local");
    await g.page.waitForURL(BASE + "/");
    await g.page.goto(BASE + "/ventes");
    const fr = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10).split("-").reverse().join("/");
    const stamp = Date.now();
    const dir = mkdtempSync(path.join(tmpdir(), "altair-e2e-"));
    const f1 = path.join(dir, "caisse-j1.csv"),
      f2 = path.join(dir, "caisse-j2.csv");
    writeFileSync(
      f1,
      `Horodatage,N° addition,Libellé,Qté,Prix unitaire TTC,Taux TVA,Employé\n${fr(3)} 12:10,X${stamp}-1,Plat e2e,2,"14,50",10%,Lou\n`,
    );
    writeFileSync(
      f2,
      `Horodatage,N° addition,Libellé,Qté,Prix unitaire TTC,Taux TVA,Employé\n${fr(2)} 20:15,X${stamp}-2,Plat e2e,1,"14,50",10%,Lou\n`,
    );
    await g.page.setInputFiles("#file", f1);
    await g.page.click("text=Vérifier et importer");
    await g.page.locator("[data-testid=mapping-step]").waitFor();
    assert.equal(await g.page.inputValue("#map_reference"), "N° addition");
    assert.equal(await g.page.inputValue("#montant_mode"), "unit_price");
    await g.page.fill("#profile_name", "Caisse e2e");
    await shot(g.page, "75-import-association");
    await g.page.click("text=Convertir et importer");
    await g.page.getByText("1 ligne importée depuis caisse-j1.csv avec le profil « Caisse e2e »").waitFor();
    await g.page.setInputFiles("#file", f2);
    await g.page.click("text=Vérifier et importer");
    await g.page.getByText("1 ligne importée depuis caisse-j2.csv avec le profil « Caisse e2e »").waitFor();
    await g.page.reload();
    await g.page.locator("[data-profile='Caisse e2e']").waitFor();
    await g.ctx.close();
  });

  await step("DUERP : modèle restaurant, cotation, version publiée en PDF", async () => {
    const g = await loginAs("demo.direction@altair.local");
    await g.page.waitForURL(BASE + "/");
    await g.page.goto(BASE + "/rh/duerp");
    await g.page.waitForLoadState("networkidle");
    await g.page
      .locator("[data-duerp-disclaimer]")
      .getByText(/à valider par un professionnel/)
      .waitFor();
    await g.page.click("button:has-text('Charger le modèle restaurant')");
    // La carte « Démarrer » disparaît dès que la page se met à jour : on attend les unités chargées, pas le message.
    await g.page.locator("[data-unit='Cuisine']").waitFor();
    await g.page.reload();
    await g.page.waitForLoadState("networkidle");
    const risk = g.page.locator("[data-unit='Cuisine'] li[data-risk]").first();
    await risk.locator("summary", { hasText: "Évaluer ou modifier" }).click();
    await risk.locator("select[name=gravity]").selectOption("3");
    await risk.locator("select[name=probability]").selectOption("3");
    await risk.locator("button:has-text('Enregistrer')").click();
    await risk.getByText("Risque enregistré.").waitFor();
    // Un par un : deux réponses, le risque suivant arrive tout seul (C06-184).
    const guide = g.page.locator("[data-duerp-evaluate]");
    await guide.getByRole("button", { name: "Évaluer un par un" }).click();
    const first = guide.locator("[data-evaluate-risk]");
    const situation = await first.getAttribute("data-evaluate-risk");
    await first.locator("input[name=gravity]").first().check();
    await first.locator("input[name=probability]").first().check();
    await first.getByRole("button", { name: "Enregistrer et continuer" }).click();
    await g.page.waitForFunction(
      (s) => document.querySelector("[data-evaluate-risk]")?.getAttribute("data-evaluate-risk") !== s,
      situation,
    );
    await g.page.fill("#pub-note", "Création (e2e)");
    await g.page.click("button:has-text('Publier une nouvelle version')");
    await g.page.getByText("Version 1 publiée et figée.").waitFor();
    await g.page.reload();
    await g.page
      .locator("[data-unit='Cuisine']")
      .getByText(/Priorité élevée \(3×3\)/)
      .waitFor();
    await shot(g.page, "70-duerp");
    const [dl] = await Promise.all([
      g.page.waitForEvent("download"),
      g.page.locator("[data-testid=duerp-versions] a", { hasText: "PDF" }).first().click(),
    ]);
    assert.match(dl.suggestedFilename(), /^duerp-v1\.pdf$/);
    const pdf = await import("node:fs").then((fs) => dl.path().then((f) => fs.readFileSync(f)));
    assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
    await g.ctx.close();
  });

  await step("planning : bandeau de coût par jour et semaine, ventes budgétées", async () => {
    const g = await loginAs("demo.direction@altair.local");
    await g.page.waitForURL(BASE + "/");
    await g.page.goto(BASE + "/planning");
    await g.page.waitForLoadState("networkidle");
    // v0.361 : le panneau heures, coûts et productivité s'ouvre EN BAS du planning (à côté de la grille, plus de fenêtre).
    await g.page.locator("[data-stats-toggle]").click();
    const strip = g.page.locator("[data-stats-dock]");
    await strip.waitFor();
    await g.page.locator("[data-planning-grid]").waitFor();
    await strip.getByText("Coût estimé des shifts").waitFor();
    const first = strip.locator("input[data-budget-input]").first();
    await first.fill("1234");
    await first.press("Enter");
    await g.page.waitForFunction(() => {
      const i = document.querySelector("input[data-budget-input]");
      return i && !i.disabled && i.value === "1234";
    });
    await g.page.reload();
    await g.page.waitForLoadState("networkidle");
    await strip.waitFor(); // le panneau reste ouvert d'une page à l'autre
    await g.page.waitForFunction(() => document.querySelector("input[data-budget-input]")?.value === "1234");
    // Objectifs modifiables sur place.
    // v0.690 : « / objectif max » à côté de la valeur ; un clic ouvre la case, enregistrée à la sortie du champ.
    for (const [field, value, shown] of [
      ["maxCostPct", "25", /\/ 25/],
      ["maxWeeklyCost", "9000", /\/ 9\s?000/],
    ]) {
      await strip.locator(`[data-goal-edit=${field}]`).click();
      await strip.locator(`[data-goal=${field}]`).fill(value);
      await strip.locator(`[data-goal=${field}]`).press("Enter");
      await strip.locator(`[data-goal-edit=${field}]`).filter({ hasText: shown }).waitFor();
    }
    // Objectifs au mois : totaux du mois entier dans la colonne de gauche, cases du mois.
    await strip.locator("[data-period-set=mois]").click();
    await strip.locator("[data-period=mois]").waitFor();
    await strip.locator("[data-goal-edit=maxMonthlyHours]").waitFor();
    await strip.locator("[data-period-set=semaine]").click();
    await strip.locator("[data-period=semaine]").waitFor();
    // Vue Réel.
    await strip.locator("[data-dock-mode=reel]").click();
    await strip.getByText("Heures travaillées").waitFor();
    await shot(g.page, "planning-bandeau");
    // C02-202 : une case vidée dans RH › Objectifs retire l'objectif, l'historique le dit.
    await g.page.goto(`${BASE}/rh/objectifs`);
    const cout = g.page.locator("#ob-maxWeeklyCost");
    if (!(await cout.inputValue())) await cout.fill("9000");
    await g.page.getByRole("button", { name: "Enregistrer les objectifs" }).click();
    await g.page.getByText(/^Objectifs enregistrés/).waitFor();
    await g.page.goto(`${BASE}/rh/objectifs`);
    await cout.fill("");
    await g.page.getByRole("button", { name: "Enregistrer les objectifs" }).click();
    await g.page.getByText("Objectifs enregistrés, les cases vidées sont retirées.").waitFor();
    await g.page.goto(`${BASE}/rh/objectifs`);
    if (await cout.inputValue()) throw new Error("L'objectif retiré est encore affiché");
    await g.page.locator("[data-objectives-history]").getByText("Retiré", { exact: true }).first().waitFor();
    await g.ctx.close();
  });
}

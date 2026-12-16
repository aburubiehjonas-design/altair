import { devices } from "playwright";
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { BASE, acceptNextConfirm } from "../lib.mjs";

/** Parcours e2e › Studio et conformité : charte, réseaux sociaux, conformité, masse salariale, ventes, DUERP, affichages, contrôleur. Lancé par tests/e2e/smoke.mjs. */
export default async function parcours({ browser, step, shot, loginAs }) {
  await step("studio : charte graphique, plat à la une, export PNG au format Instagram, visuel enregistré", async () => {
    const g = await loginAs("demo.direction@altair.local");
    await g.page.waitForURL(BASE + "/");
    // v0.405 : la charte du Studio est Ma charte (Marketing › Affichage).
    await g.page.goto(BASE + "/studio/charte");
    await g.page.waitForURL(/\/affichage\/charte/);
    await g.page.getByRole("button", { name: "Bleu nuit" }).click();
    await g.page.locator("#br-handle").fill("lesoleildor");
    await g.page.locator("[data-brand-save]").click();
    await g.page.getByText("Charte enregistrée.").waitFor();
    await g.page.goto(BASE + "/studio");
    await g.page.locator('[data-studio-new="plat"]').click();
    await g.page.waitForURL(/\/studio\/nouveau\?m=plat/);
    await g.page.getByText(/À compléter avant l'export : le nom du plat/).waitFor();
    assert.ok(await g.page.locator("[data-studio-download]").isDisabled(), "export bloqué tant que le plat n'a pas de nom");
    await g.page.locator("#st-name").fill("Tartare de bœuf e2e");
    await g.page.locator("#st-desc").fill("Frites maison et salade de saison");
    await g.page.locator("#st-price").fill("19,50");
    assert.equal(await g.page.locator("[data-studio-canvas]").evaluate((c) => `${c.width}x${c.height}`), "1080x1080");
    await g.page.locator('[data-format="story"]').click();
    assert.equal(await g.page.locator("[data-studio-canvas]").evaluate((c) => `${c.width}x${c.height}`), "1080x1920");
    const [dl] = await Promise.all([g.page.waitForEvent("download"), g.page.locator("[data-studio-download]").click()]);
    assert.match(dl.suggestedFilename(), /^tartare-de-boeuf-e2e-story-\d{4}-\d{2}-\d{2}\.png$/);
    const file = await dl.path();
    const { readFileSync } = await import("node:fs");
    const png = readFileSync(file);
    assert.equal(png.subarray(1, 4).toString(), "PNG");
    assert.equal(png.readUInt32BE(16), 1080); assert.equal(png.readUInt32BE(20), 1920);
    assert.match(await g.page.getByLabel("Légende").inputValue(), /Tartare de bœuf e2e \(19,50\s€\)[\s\S]*@lesoleildor/);
    await shot(g.page, "68-studio-plat");
    await g.page.getByRole("button", { name: "Enregistrer le visuel" }).click();
    await g.page.waitForURL(/\/studio\/[0-9a-f-]+\?ok=1/);
    await g.page.getByText("Visuel enregistré.").waitFor();
    assert.equal(await g.page.locator("[data-studio-canvas]").evaluate((c) => c.height), 1920);
    await g.page.goto(BASE + "/studio");
    await g.page.locator('[data-visual="Tartare de bœuf e2e"]').waitFor();
    await g.ctx.close();
  });

  await step("Ma charte : affiche créée aux couleurs de la charte, tous les formats d'un clic (story au pixel près)", async () => {
    const g = await loginAs("demo.direction@altair.local");
    await g.page.waitForURL(BASE + "/");
    await g.page.goto(BASE + "/affichage");
    await g.page.locator("[data-brand-link]").waitFor();
    await g.page.locator('[data-template-thumb="brunch"]').click();
    await g.page.waitForURL(/\/affichage\/[0-9a-f-]+$/);
    await g.page.locator('[data-poster-tab="style"]').click();
    assert.equal(await g.page.locator("#aff-police").inputValue() !== "", true);
    // L'affiche suit déjà la charte (« Bleu nuit » enregistrée à l'étape Studio) : pas de bouton « Ma charte ».
    assert.equal(await g.page.locator("[data-poster-apply-brand]").count(), 0, "affiche déjà à la charte");
    assert.equal(await g.page.locator('input[type="color"]').first().inputValue(), "#14213d");
    await g.page.locator("[data-poster-formats]").click();
    await g.page.waitForURL(/\/formats$/);
    await g.page.locator('[data-format-canvas="story"]').waitFor();
    assert.equal(await g.page.locator("[data-format-card]").count(), 7);
    const [dl] = await Promise.all([g.page.waitForEvent("download"), g.page.locator('[data-format-png="story"]').click()]);
    assert.match(dl.suggestedFilename(), /^brunch-story\.png$/);
    const { readFileSync } = await import("node:fs");
    const png = readFileSync(await dl.path());
    assert.equal(png.readUInt32BE(16), 1080); assert.equal(png.readUInt32BE(20), 1920);
    await shot(g.page, "68b-affiche-tous-formats");
    await g.ctx.close();
  });

  await step("réseaux sociaux : programmer un visuel du Studio, image dessinée, en attente d'accès Meta, réglages automatiques", async () => {
    const g = await loginAs("demo.direction@altair.local");
    await g.page.waitForURL(BASE + "/");
    await g.page.goto(BASE + "/studio");
    await g.page.locator('[data-studio-new="plat"]').click();
    await g.page.waitForURL(/\/studio\/nouveau\?m=plat/);
    await g.page.locator("#st-name").fill("Burger social e2e");
    await g.page.locator("#st-desc").fill("Pain brioché, cheddar affiné");
    await g.page.getByRole("button", { name: "Enregistrer le visuel" }).click();
    await g.page.waitForURL(/\/studio\/[0-9a-f-]+\?ok=1/);
    await g.page.locator("[data-schedule-visual]").click();
    await g.page.waitForURL(/\/reseaux-sociaux\/nouveau\?visual=/);
    assert.match(await g.page.getByLabel("Légende").inputValue(), /Burger social e2e/);
    const when = await g.page.locator("#scheduledAt").inputValue();
    await g.page.getByRole("button", { name: "Programmer", exact: true }).click();
    await g.page.waitForURL(/\/instagram\?ok=1/);
    await g.page.goto(`${BASE}/instagram?w=${when.slice(0, 10)}`);
    await g.page.locator("[data-meta-awaiting]").waitFor();
    const card = g.page.locator('[data-post="Burger social e2e"]');
    await card.waitFor();
    assert.equal(await card.getAttribute("data-post-status"), "planifie");
    // L'image est dessinée par le navigateur puis enregistrée : la carte affiche alors la miniature.
    await card.locator("img").waitFor({ timeout: 20_000 });
    // v0.449 : la carte entière est le lien vers la publication.
    await card.click();
    await g.page.waitForURL(/\/reseaux-sociaux\/[0-9a-f-]+$/);
    const size = await g.page.locator("[data-post-image]").evaluate(async (img) => { await img.decode(); return `${img.naturalWidth}x${img.naturalHeight}`; });
    assert.equal(size, "1080x1080");
    await shot(g.page, "69-reseaux-sociaux-publication");
    // v0.449 : Instagram et Facebook dans le menu Marketing ; les anciennes adresses redirigent.
    await g.page.goto(BASE + "/reseaux-sociaux/reglages");
    await g.page.waitForURL(/\/instagram\/connexion/);
    await g.page.locator('[data-meta-state="awaiting"]').waitFor();
    await g.page.locator('input[name="autoMenu"]').check();
    await g.page.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await g.page.getByText("Réglages enregistrés.").waitFor();
    await g.page.goto(BASE + "/facebook/statistiques");
    await g.page.locator("[data-social-figures]").getByText("Donnée manquante").first().waitFor();
    await g.ctx.close();
  });

  await step("conformité : score non vérifiable, mode S.O.S. et dossier ZIP de la commission de sécurité", async () => {
    const g = await loginAs("demo.direction@altair.local");
    await g.page.waitForURL(BASE + "/");
    await g.page.goto(BASE + "/conformite");
    await g.page.locator("[data-testid=readiness]").first().getByText("Non vérifiable", { exact: true }).waitFor();
    await g.page.locator("[data-testid=sos-button]").click();
    await g.page.waitForURL(/\/conformite\/sos/);
    await g.page.locator("[data-testid=sos-inspectors] a", { hasText: "Commission de sécurité" }).click();
    await g.page.waitForURL(/\/conformite\/sos\/commission_securite\?e=/);
    await g.page.getByText("À documenter et à valider par un professionnel").first().waitFor();
    await shot(g.page, "69-sos-controle");
    const [dl] = await Promise.all([g.page.waitForEvent("download"), g.page.click("button:has-text('Télécharger le dossier (ZIP)')")]);
    assert.match(dl.suggestedFilename(), /^altair-dossier-controle-commission_securite-.*\.zip$/);
    const zip = await import("node:fs").then((fs) => dl.path().then((f) => fs.readFileSync(f)));
    assert.equal(zip.subarray(0, 2).toString(), "PK");
    assert.ok(zip.includes(Buffer.from("00-sommaire.pdf")), "sommaire présent");
    await g.ctx.close();
  });

  await step("masse salariale : prévu, réel, ratio et détail par jour", async () => {
    const g = await loginAs("demo.direction@altair.local");
    await g.page.waitForURL(BASE + "/");
    await g.page.goto(BASE + "/finance/masse-salariale?p=mois");
    await g.page.locator("[data-section=payroll-tracking]").waitFor();
    for (const k of ["payroll_planned_loaded", "payroll_actual_loaded", "payroll_variance", "payroll_projection", "labor_ratio_actual"]) await g.page.locator(`[data-figure=${k}]`).waitFor();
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
    await g.page.getByText("Prime ajoutée.").waitFor();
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
    await g.page.selectOption("#d-e", { label: "Café Démo" });
    await g.page.waitForURL(/[?&]e=/, { timeout: 8000 }).catch(() => {}); // rien ne change si Café Démo était déjà choisi
    const from = new Date(Date.now() - 40 * 86400000).toISOString().slice(0, 10);
    await g.page.fill("#d-from", from); // les filtres s'appliquent dès qu'on les change (lot 3 UX)
    await g.page.waitForURL(new RegExp("from=" + from));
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
    await g.page.selectOption("#d-service", { label: "Soir" });
    await g.page.waitForURL(/service=Soir/);
    assert.equal(await g.page.locator("[data-section=products] [data-product='Formule midi']").count(), 0, "filtre service appliqué");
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
    const f1 = path.join(dir, "caisse-j1.csv"), f2 = path.join(dir, "caisse-j2.csv");
    writeFileSync(f1, `Horodatage,N° addition,Libellé,Qté,Prix unitaire TTC,Taux TVA,Employé\n${fr(3)} 12:10,X${stamp}-1,Plat e2e,2,"14,50",10%,Lou\n`);
    writeFileSync(f2, `Horodatage,N° addition,Libellé,Qté,Prix unitaire TTC,Taux TVA,Employé\n${fr(2)} 20:15,X${stamp}-2,Plat e2e,1,"14,50",10%,Lou\n`);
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
    await g.page.goto(BASE + "/conformite/duerp");
    await g.page.waitForLoadState("networkidle");
    await g.page.getByText("Modèle à valider par un professionnel").first().waitFor();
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
    await g.page.fill("#pub-note", "Création (e2e)");
    await g.page.click("button:has-text('Publier une nouvelle version')");
    await g.page.getByText("Version 1 publiée et figée.").waitFor();
    await g.page.reload();
    await g.page.locator("[data-unit='Cuisine']").getByText(/Priorité élevée \(3×3\)/).waitFor();
    await shot(g.page, "70-duerp");
    const [dl] = await Promise.all([g.page.waitForEvent("download"), g.page.locator("[data-testid=duerp-versions] a", { hasText: "PDF" }).first().click()]);
    assert.match(dl.suggestedFilename(), /^duerp-v1\.pdf$/);
    const pdf = await import("node:fs").then((fs) => dl.path().then((f) => fs.readFileSync(f)));
    assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
    await g.ctx.close();
  });

  await step("affichages : licence et prix de la carte préremplis, PDF A3, tous les affichages en A4", async () => {
    const g = await loginAs("demo.direction@altair.local");
    await g.page.waitForURL(BASE + "/");
    await g.page.goto(BASE + "/conformite/affichages");
    await g.page.waitForLoadState("networkidle");
    await g.page.getByText("Modèles à valider par un professionnel").first().waitFor();
    // Prix tirés automatiquement des fiches techniques (fiche créée dans le scénario « menus »).
    await g.page.locator("li[data-posting=prix]").getByText(/Salade E2E \d+ : 11,00/).first().waitFor();
    const item = g.page.locator("li[data-posting=mediation]");
    await item.locator("summary").click();
    await item.locator("[name=v_mediateur]").fill("Médiateur (e2e)");
    await item.locator("[name=v_coordonnees]").fill("exemple.invalid");
    await item.locator("button:has-text('Enregistrer')").first().click();
    await item.getByText("Affiche enregistrée.").waitFor();
    await g.page.reload();
    await g.page.locator("li[data-posting=mediation]").getByText("Prête", { exact: true }).waitFor();
    await shot(g.page, "71-affichages");
    const [one] = await Promise.all([g.page.waitForEvent("download"), g.page.locator("li[data-posting=mediation] a", { hasText: "A3" }).click()]);
    assert.match(one.suggestedFilename(), /^affiche-mediation-A3\.pdf$/);
    const [all] = await Promise.all([g.page.waitForEvent("download"), g.page.locator("[data-testid=postings-download] a", { hasText: "Tout en A4" }).click()]);
    const pdf = await import("node:fs").then((fs) => all.path().then((f) => fs.readFileSync(f)));
    assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
    const doc = await PDFDocument.load(pdf);
    assert.ok(doc.getPageCount() >= 20, `une affiche par page (${doc.getPageCount()})`);
    await g.ctx.close();
  });

  await step("lien contrôleur : création, consultation sans compte sur téléphone, ZIP, révocation", async () => {
    const g = await loginAs("demo.direction@altair.local");
    await g.page.waitForURL(BASE + "/");
    await g.page.goto(BASE + "/conformite/sos");
    await g.page.locator("[data-testid=sos-inspectors] a", { hasText: "Commission de sécurité" }).click();
    await g.page.waitForURL(/\/conformite\/sos\/commission_securite\?e=/);
    await g.page.waitForLoadState("networkidle");
    const card = g.page.locator("[data-testid=sos-share]");
    await card.locator("#sh-hours").selectOption("1");
    await card.locator("#sh-label").fill("Commission (e2e)");
    await card.locator("button:has-text('Créer le lien')").click();
    const link = await card.getByLabel("Lien à copier").inputValue();
    assert.match(link, /\/controle#jeton=[A-Za-z0-9_-]{43}$/);
    const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
    const p = await ctx.newPage();
    await p.goto(BASE + new URL(link).pathname + new URL(link).hash);
    await p.locator("[data-testid=share-view]").getByText("Dossier de contrôle : Commission de sécurité").waitFor();
    await shot(p, "72-lien-controleur");
    const [dl] = await Promise.all([p.waitForEvent("download"), p.click("button:has-text('Télécharger le dossier (ZIP)')")]);
    assert.match(dl.suggestedFilename(), /^dossier-controle-commission_securite-.*\.zip$/);
    await g.page.reload();
    await g.page.waitForLoadState("networkidle");
    const row = card.locator("li[data-share=actif]", { hasText: "Commission (e2e)" });
    await row.getByText(/2 consultations/).waitFor();
    acceptNextConfirm(g.page);
    await row.locator("button:has-text('Révoquer')").click();
    await card.locator("li[data-share=revoque]", { hasText: "Commission (e2e)" }).waitFor();
    await p.reload();
    await p.getByText("Ce lien n'est plus valable").waitFor();
    await ctx.close();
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
    await strip.getByText("Coût des shifts").waitFor();
    const first = strip.locator("input[data-budget-input]").first();
    await first.fill("1234");
    await first.press("Enter");
    await g.page.waitForFunction(() => { const i = document.querySelector("input[data-budget-input]"); return i && !i.disabled && i.value === "1234"; });
    await g.page.reload();
    await g.page.waitForLoadState("networkidle");
    await strip.waitFor(); // le panneau reste ouvert d'une page à l'autre
    await g.page.waitForFunction(() => document.querySelector("input[data-budget-input]")?.value === "1234");
    // Objectifs modifiables sur place.
    // v0.375 : cases d'objectifs dans la colonne de la semaine, enregistrées à la sortie du champ.
    await strip.locator("[data-goal=maxCostPct]").fill("25");
    await strip.locator("[data-goal=maxCostPct]").press("Enter");
    await g.page.waitForFunction(() => { const i = document.querySelector("[data-goal=maxCostPct]"); return i && !i.disabled && i.value === "25"; });
    await strip.locator("[data-goal=maxWeeklyCost]").fill("9000");
    await strip.locator("[data-goal=maxWeeklyCost]").press("Enter");
    await g.page.waitForFunction(() => { const i = document.querySelector("[data-goal=maxWeeklyCost]"); return i && !i.disabled && i.value === "9000"; });
    // Objectifs au mois : totaux du mois entier dans la colonne de gauche, cases du mois.
    await strip.locator("[data-period-set=mois]").click();
    await strip.locator("[data-period=mois]").waitFor();
    await strip.locator("[data-goal=maxMonthlyHours]").waitFor();
    await strip.locator("[data-period-set=semaine]").click();
    await strip.locator("[data-period=semaine]").waitFor();
    // Vue Réel.
    await strip.locator("[data-dock-mode=reel]").click();
    await strip.getByText("Heures travaillées").waitFor();
    await shot(g.page, "planning-bandeau");
    await g.ctx.close();
  });
}

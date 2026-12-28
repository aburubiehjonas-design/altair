import { devices } from "playwright";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { BASE, PW, pickBrasserie, setAccessParts, acceptNextConfirm } from "../lib.mjs";

/** Parcours e2e › HACCP : nettoyage, étiquettes, sondes, tablette, compte Cuisine. Lancé par tests/e2e/smoke.mjs. */
export default async function parcours({ browser, step, shot, owner }) {
  await step(
    "HACCP sur téléphone : nettoyage, liste de contrôle avec un « Non », contrôle d'huile non conforme",
    async () => {
      const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(BASE + "/");
      const pick = () => pickBrasserie(p);
      await p.goto(BASE + "/haccp/nettoyage");
      await pick();
      await p.click("button:has-text('Plans de travail et planches')");
      await p.locator("button:has-text('Sols')").first().click();
      await p.click("button:has-text('Valider 2 postes nettoyés')");
      await p.getByText("2 postes nettoyés enregistrés.").waitFor();
      await shot(p, "42-haccp-nettoyage-mobile");
      await p.goto(BASE + "/haccp/checklists");
      await pick();
      await p.locator("a:has-text('Remplir')").first().click();
      await p.waitForURL(/\/haccp\/checklists\/[0-9a-f-]+$/);
      await p.click("button:has-text('Tout le reste en « Oui »')");
      await p.locator('[role="radiogroup"]').nth(1).getByRole("radio", { name: "Non", exact: true }).click();
      await p.getByPlaceholder("Ce qui a été fait (obligatoire)").fill("Frigo 2 relevé plus tard");
      // C12-279 : un doigt à côté, puis retour sur « Non » : le texte tapé est toujours là.
      await p.locator('[role="radiogroup"]').nth(1).getByRole("radio", { name: "Oui", exact: true }).click();
      await p.locator('[role="radiogroup"]').nth(1).getByRole("radio", { name: "Non", exact: true }).click();
      assert.equal(
        await p.getByPlaceholder("Ce qui a été fait (obligatoire)").inputValue(),
        "Frigo 2 relevé plus tard",
        "le texte déjà tapé reste",
      );
      await p.click("button:has-text('Valider la liste de contrôle')");
      await p.waitForURL(/resultats\/[0-9a-f-]+\?ok=1/);
      await p.getByText("Liste de contrôle enregistrée.").waitFor();
      await p.getByText("Frigo 2 relevé plus tard").waitFor();
      await shot(p, "43-haccp-checklist-mobile");
      await p.goto(BASE + "/haccp/huiles");
      await pick();
      await p.fill("#oil-p", "27");
      await p.fill("#oil-a", "Huile changée");
      await p.click("button:has-text('Enregistrer')");
      await p.getByText("Enregistré : non conforme, avec l'action corrective.").waitFor();
      const scrollW = await p.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(scrollW <= 392, `huiles : pas de défilement horizontal (${scrollW}px)`);
      await shot(p, "44-haccp-huiles-mobile");
      await ctx.close();
    },
  );

  await step("HACCP : importer l'historique d'un autre logiciel, le retrouver marqué « Importé »", async () => {
    const p = owner.page;
    await p.goto(BASE + "/haccp/importer");
    await pickBrasserie(p);
    const rows = [
      ["Relevé du", "Nom de l'équipement", "Température", "Conforme", "Employé"],
      ["03/02/2026 09:05", "Frigo importé E2E", "3.50", "ok", "Camille"],
      ["03/02/2026 22:05", "Frigo importé E2E", "9.00", "non", "Camille"],
    ];
    const file = {
      name: "releves.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("\uFEFF" + rows.map((r) => r.join(";")).join("\r\n")),
    };
    await p.setInputFiles("input[type=file]", file);
    await p.getByRole("button", { name: "Importer 2 enregistrements" }).click();
    await p.getByRole("link", { name: "Voir l'historique" }).click();
    await p.waitForURL(/\/haccp\/historique\?.*from=2026-02-03/);
    await p.locator("td", { hasText: "Frigo importé E2E" }).first().waitFor();
    await p.getByText("dont 2 importés d'un autre logiciel").waitFor();
    // Le même fichier une seconde fois : reconnu, rien à importer.
    await p.goto(BASE + "/haccp/importer");
    await pickBrasserie(p);
    await p.setInputFiles("input[type=file]", file);
    await p.getByText("Ce fichier est déjà dans ALTAIR.").waitFor();
    await shot(p, "44b-haccp-import");
  });

  await step(
    "HACCP sur téléphone : étiquette photographiée, recherche par lot, refroidissement, dossier PDF",
    async () => {
      const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(BASE + "/");
      const pick = () => pickBrasserie(p);
      await p.goto(BASE + "/haccp/tracabilite?mode=detaillee");
      await pick();
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGM4EWCAFTEMLQkAMKhSAe3LdZMAAAAASUVORK5CYII=",
        "base64",
      );
      // Le champ photo n'a d'effet qu'une fois la page hydratée : on attend qu'elle soit au repos, et on réessaie une fois.
      await p.waitForLoadState("networkidle");
      await p.setInputFiles("#tr-photo", { name: "etiquette.png", mimeType: "image/png", buffer: png });
      if (
        !(await p
          .getByText(/photos? prêtes?/)
          .waitFor({ timeout: 5000 })
          .then(
            () => true,
            () => false,
          ))
      ) {
        await p.setInputFiles("#tr-photo", []);
        await p.setInputFiles("#tr-photo", { name: "etiquette.png", mimeType: "image/png", buffer: png });
      }
      await p.getByText(/1 photo prête/).waitFor();
      // Plusieurs photos par étiquette (v0.249) : une deuxième depuis la galerie.
      await p.setInputFiles("#tr-gallery", { name: "etiquette-2.png", mimeType: "image/png", buffer: png });
      await p.getByText(/2 photos prêtes/).waitFor();
      await p.click("button:has-text('Utilisé en production')");
      await p.fill("#tr-p", "Lardons fumés (e2e)");
      await p.fill("#tr-l", "E2E-LOT-42");
      await p.fill("#tr-pr", "Quiche du jour");
      await p.click("label:has-text('Gluten')");
      await p.click("button:has-text('Enregistrer')");
      await p.getByText("Étiquette enregistrée avec 2 photos.").waitFor();
      await p.fill('main input[name="q"]', "e2e-lot");
      await p.click("button:has-text('Rechercher')");
      await p.waitForURL(/q=e2e-lot/);
      // Ajouter une photo après coup, puis en retirer une : il en reste deux.
      const photos = p.locator("[data-trace-photos]").first();
      await photos.locator("img").nth(1).waitFor();
      await photos
        .locator('input[type="file"]')
        .setInputFiles({ name: "etiquette-3.png", mimeType: "image/png", buffer: png });
      await photos.locator("img").nth(2).waitFor();
      acceptNextConfirm(p);
      await photos.getByRole("button", { name: /Retirer la photo 1/ }).click();
      await p.waitForFunction(() => document.querySelectorAll("[data-trace-photos] img").length === 2);
      await p.getByText("Lardons fumés (e2e)").waitFor();
      const src = await p.locator('img[alt^="Lardons fumés (e2e) : photo"]').first().getAttribute("src");
      const img = await p.request.get(BASE + src);
      assert.equal(img.status(), 200);
      assert.match(img.headers()["content-type"], /^image\//);
      let scrollW = await p.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(scrollW <= 392, `traçabilité : pas de défilement horizontal (${scrollW}px)`);
      await shot(p, "45-haccp-tracabilite-mobile");
      // Refroidissement rapide (v0.325) : départ, un point intermédiaire, fin ; la sortie de zone de danger est au registre.
      await p.goto(BASE + "/haccp/refroidissement");
      await pick();
      await p.fill("#cr-p", "Blanquette (e2e)");
      await p.fill("#cr-q", "6");
      await p.fill("#cr-t", "66");
      await p.click("button:has-text('Démarrer le refroidissement')");
      await p.getByText(/Refroidissement démarré à 66,0\s°C/).waitFor();
      await p.reload();
      await p.getByText("En cours (1)").waitFor();
      const measure = p.locator('[data-testid="cooling-measure"]');
      await measure.locator("[data-temp-input]").fill("30");
      await measure.locator('button[value="point"]').click();
      await p.getByText("Point ajouté : 30,0 °C.").waitFor();
      await measure.locator("[data-temp-input]").fill("8");
      await measure.locator('button[value="fin"]').click();
      await p.waitForURL(/fin=/);
      await p
        // Trois mesures en quelques secondes : le registre le signale (C01-279).
        .getByText(
          /Blanquette \(e2e\)\s: sous 10\s°C en \d+ min \(à \d\d:\d\d\), durée à vérifier, fin à 8,0\s°C\. Conforme\./,
        )
        .waitFor();
      await p.locator('[data-testid="cooling-register"]').getByText("Blanquette (e2e)").waitFor();
      scrollW = await p.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(scrollW <= 392, `refroidissement : pas de défilement horizontal (${scrollW}px)`);
      await shot(p, "45b-haccp-refroidissement-mobile");
      await p.goto(BASE + "/haccp/temperatures-produit");
      await pick();
      await p.click("button:has-text('Température à cœur (froid)')");
      await p.fill("#pt-p", "Taboulé (e2e)");
      await p.fill("#pt-t", "6");
      await p.fill("#pt-a", "Remis en chambre froide");
      await p.click("button:has-text('Enregistrer')");
      await p.getByText("Enregistré : non conforme, avec l'action corrective.").waitFor();
      scrollW = await p.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(scrollW <= 392, `températures produit : pas de défilement horizontal (${scrollW}px)`);
      await shot(p, "46-haccp-temperatures-produit-mobile");
      await p.goto(BASE + "/haccp/dossier");
      const [dl] = await Promise.all([p.waitForEvent("download"), p.click("button:has-text('Télécharger le PDF')")]);
      assert.match(dl.suggestedFilename(), /^dossier-haccp-.*\.pdf$/);
      const pdf = await import("node:fs").then((fs) => dl.path().then((f) => fs.readFileSync(f)));
      assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
      await ctx.close();
    },
  );

  await step(
    "HACCP automatique : sonde de démonstration hors plage, action corrective ouverte puis close, recherche d'un lot",
    async () => {
      const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(BASE + "/");
      const pick = () => pickBrasserie(p);
      await p.goto(BASE + "/haccp/sondes");
      await pick();
      // Tour 4 HACCP 100/100 (v0.784) : au téléphone, le formulaire d'ajout est replié sous la liste.
      await p.click("summary:has-text('Brancher une nouvelle sonde')");
      await p.fill("#sn-name", "Sonde e2e");
      await p.click("button:has-text('Créer la sonde et sa clé')");
      await p.getByText("Sonde « Sonde e2e » ajoutée.").waitFor();
      assert.match(await p.getByLabel("Lien à copier").inputValue(), /^alts_/);
      await p.reload();
      const row = p.locator("[data-sondes] li", { hasText: "Sonde e2e" });
      await row.getByLabel("Température de démonstration").fill("9");
      await row.locator("button:has-text('Envoyer une mesure de démonstration')").click();
      await row.getByText("Mesure hors plage enregistrée : action corrective ouverte au registre.").waitFor();
      let scrollW = await p.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(scrollW <= 392, `sondes : pas de défilement horizontal (${scrollW}px)`);
      await p.goto(BASE + "/haccp/actions-correctives");
      await pick();
      const card = p.locator("section", { hasText: "Mesure de la sonde « Sonde e2e »" });
      // v0.611 (HX-01) : mesure choisie en un geste ; une sonde hors plage se clôt après retour dans la plage ou produits déplacés/jetés.
      // C01-036 : seul le premier écart est déplié.
      if (await card.getByText("Dire ce qui a été fait").isVisible())
        await card.getByText("Dire ce qui a été fait").click();
      await card.getByText("Produits mis dans un autre froid").click();
      await card.getByLabel("En quelques mots").fill("Porte refermée, produits contrôlés à cœur (e2e)");
      await card.getByRole("button", { name: "Clore l'écart" }).click();
      // Close : elle quitte la liste « À traiter » et apparaît dans « Closes » avec l'action menée.
      await card.waitFor({ state: "detached" });
      await p.goto(p.url().replace(/#.*$/, "") + (p.url().includes("?") ? "&" : "?") + "vue=closes");
      await p.getByText("Porte refermée, produits contrôlés à cœur (e2e)").first().waitFor();
      scrollW = await p.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(scrollW <= 392, `actions correctives : pas de défilement horizontal (${scrollW}px)`);
      await shot(p, "47-haccp-actions-correctives-mobile");
      await p.goto(BASE + "/haccp/tracabilite/lot?q=E2E-LOT");
      await p.getByText("Lardons fumés (e2e)").waitFor();
      await ctx.close();
    },
  );

  await step(
    "HACCP comme sur tablette : étiquettes en rafale complétées, suivi jour par jour, historique et export Excel",
    async () => {
      const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(BASE + "/");
      const pick = () => pickBrasserie(p);
      await p.goto(BASE + "/haccp/tracabilite");
      await pick();
      await p.click("a:has-text('Rafale')");
      await p.waitForURL(/mode=rafale/);
      await p.waitForLoadState("networkidle");
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGM4EWCAFTEMLQkAMKhSAe3LdZMAAAAASUVORK5CYII=",
        "base64",
      );
      // v0.426 : chaque photo prise s'affiche en vignette, on retire une ratée, puis on enregistre la série.
      for (const n of ["a", "b", "c"])
        await p.setInputFiles("#tr-burst", [{ name: `${n}.png`, mimeType: "image/png", buffer: png }]);
      await p.getByText("3 photos à enregistrer").waitFor();
      await p.getByRole("button", { name: "Retirer la photo 2", exact: true }).click();
      await p.getByText("2 photos à enregistrer").waitFor();
      await p.click("button:has-text('Enregistrer les 2 étiquettes')");
      await p.getByText("2 étiquettes enregistrées.").waitFor();
      await p.reload();
      await p.locator("a:has-text('Compléter')").first().click();
      await p.waitForURL(/completer=/);
      await p.getByText("Compléter l'étiquette").waitFor();
      await p.waitForLoadState("networkidle");
      await p.fill("#tr-p", "Beurre doux (e2e rafale)");
      await p.fill("#tr-l", "E2E-RAFALE");
      await p.click('button:has-text("Enregistrer l\'étiquette complétée")');
      await p.getByText("Étiquette complétée.").waitFor();
      await p.goto(BASE + "/haccp/suivi");
      await pick();
      await p.getByRole("rowheader", { name: "Relevés de température" }).waitFor();
      await p.goto(BASE + "/haccp/historique?m=tracabilite");
      await pick();
      await p.fill("#h-q", "e2e-rafale");
      await p.click("button:has-text('Rechercher')");
      // v0.680 : liste au téléphone, tableau à partir de 640 px (une seule des deux est visible).
      await p.getByText("Beurre doux (e2e rafale)").filter({ visible: true }).first().waitFor();
      const href = await p.locator("a:has-text('Export Excel')").getAttribute("href");
      const res = await p.request.get(BASE + href);
      assert.equal(res.status(), 200);
      assert.match(await res.text(), /Beurre doux \(e2e rafale\)/);
      await ctx.close();
    },
  );

  await step("compte Cuisine sur téléphone : HACCP seulement, panne avec photo, réparée par la direction", async () => {
    const p = owner.page;
    await p.goto(BASE + "/equipe?q=Sacha");
    await p.getByRole("link", { name: "Sacha Fictif" }).click();
    await p.waitForURL(/\/equipe\/[0-9a-f-]+/);
    await p.waitForLoadState("networkidle");
    // HACCP seulement : case « HACCP » seule (v0.163, accès cumulables). Vérifié avant l'envoi : une case décochée
    // pendant l'hydratation pouvait revenir cochée sur la CI.
    await p
      .getByRole("navigation", { name: "Sections de la fiche" })
      .getByRole("link", { name: "Accès à ALTAIR" })
      .click();
    await setAccessParts(p, ["haccp"]);
    await p.getByRole("button", { name: "Ouvrir l'accès", exact: true }).click();
    const invite = await p.getByLabel("Lien à copier").inputValue();
    const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
    const m = await ctx.newPage();
    await m.goto(invite.replace(/^https?:\/\/[^/]+/, BASE));
    await m.fill("#password", "CuisineDemo-2026!");
    await m.fill("#confirm", "CuisineDemo-2026!");
    await m.click("button:has-text('Créer mon accès')");
    await m.waitForURL(/\/haccp$/);
    const tabs = m.getByRole("navigation", { name: "Raccourcis" });
    for (const t of ["HACCP", "Relevés", "Panne", "Pointer"]) await tabs.getByRole("link", { name: t }).waitFor();
    for (const url of ["/moi", "/stocks", "/equipe", "/finance/resultat", "/pointeuse", "/pointeuse/codes"]) {
      await m.goto(BASE + url);
      await m.waitForURL(/acces-refuse/);
    }
    await m.goto(BASE + "/maintenance/panne");
    await m.click("button:has-text('Lave-vaisselle (démo)')");
    await m.click("button:has-text('Bloquant (à l')");
    await m.fill("#is-t", "Ne chauffe plus au rinçage (e2e)");
    await m.setInputFiles("#is-photo", {
      name: "panne.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGM4EWCAFTEMLQkAMKhSAe3LdZMAAAAASUVORK5CYII=",
        "base64",
      ),
    });
    // Touché aussitôt : l'envoi attend la photo (C06-293).
    await m.click("button:has-text('Signaler la panne')");
    await m.waitForURL(/\/maintenance\/pannes\/[0-9a-f-]+\?ok=1/);
    await m.getByText("Panne signalée.", { exact: false }).waitFor();
    await m.locator('main img[alt="Photo de la panne"]').waitFor();
    const scrollW = await m.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(scrollW <= 392, `panne : pas de défilement horizontal (${scrollW}px)`);
    await shot(m, "48-cuisine-panne-mobile");
    const issueUrl = m.url().replace(/\?.*$/, "");
    // Borne « shifts du jour » (v0.176, sans code) : carte, détail du shift, « Commencer mon shift », photo 3-2-1 obligatoire puis signature.
    await ctx.grantPermissions(["camera"], { origin: BASE });
    // v0.248 : la caméra n'est ouverte qu'une fois (pas de nouvelle demande d'autorisation à chaque photo).
    await m.addInitScript(() => {
      const md = navigator.mediaDevices,
        orig = md.getUserMedia.bind(md);
      window.__gum = 0;
      md.getUserMedia = (c) => {
        window.__gum += 1;
        return orig(c);
      };
    });
    await m.goto(BASE + "/pointeuse/borne");
    const tile = m.locator("[data-kiosk-card]", { hasText: "Camille EXEMPLE" });
    await tile.getByRole("button").click();
    await m.getByRole("dialog").getByText("Détails du shift").waitFor();
    await m.getByRole("button", { name: "Commencer mon shift" }).click();
    await m.getByRole("dialog").getByText("Contrôle de photo").waitFor();
    const sigPad = m.getByRole("img", { name: "Signez dans le cadre" });
    await sigPad.waitFor({ timeout: 15000 });
    const sbox = await sigPad.boundingBox();
    await m.mouse.move(sbox.x + 30, sbox.y + 80);
    await m.mouse.down();
    await m.mouse.move(sbox.x + 120, sbox.y + 40, { steps: 8 });
    await m.mouse.move(sbox.x + 220, sbox.y + 90, { steps: 8 });
    await m.mouse.up();
    await m.getByRole("button", { name: "Signer" }).click();
    await m
      .getByRole("status")
      .filter({ hasText: /Bon service Camille : arrivée enregistrée à/ })
      .waitFor();
    await m.locator('[data-kiosk-card="en_cours"]', { hasText: "Camille EXEMPLE" }).waitFor();
    await shot(m, "50-pointeuse-borne-mobile");
    // Deuxième photo (pause, abandonnée à la signature pour ne rien enregistrer) : même caméra, aucune nouvelle ouverture.
    await m.locator("[data-kiosk-card]", { hasText: "Camille EXEMPLE" }).getByRole("button").click();
    await m.getByRole("button", { name: "Commencer ma pause" }).click();
    await m.getByRole("img", { name: "Signez dans le cadre" }).waitFor({ timeout: 15000 });
    await m.getByRole("dialog").getByRole("button", { name: "Fermer" }).click();
    assert.equal(await m.evaluate(() => window.__gum), 1);
    await ctx.close();
    await p.goto(BASE + "/pointeuse");
    await p.locator("tr", { hasText: "Camille Exemple" }).getByText("Présent", { exact: true }).waitFor();
    await shot(p, "51-pointeuse-jour");
    // Émargement : la ligne de Camille montre l'heure pointée.
    await p.goto(BASE + "/pointeuse/emargement");
    await p
      .locator("tr", { hasText: "Camille EXEMPLE" })
      .getByText(/^en cours$/i)
      .first()
      .waitFor();
    await shot(p, "51b-emargement");
    await p.goto(BASE + "/pointeuse/semaine");
    await p.locator("tr", { hasText: "Camille Exemple" }).waitFor();
    // « Codes PIN » retirés (v0.431, audit R-03) : l'ancienne adresse mène aux réglages de la borne.
    await p.goto(BASE + "/pointeuse/codes");
    await p.waitForURL(/\/pointeuse\/reglages/);
    await p.locator("[data-photo-mode]").waitFor();
    // Préparation de la paie du mois et export pour le cabinet.
    // Paie : une semaine compte dans le mois de son lundi (le pointage du jour peut relever du mois précédent).
    const monday = new Date(Date.now() - ((new Date().getUTCDay() + 6) % 7) * 86400000);
    await p.goto(BASE + `/pointeuse/paie?m=${monday.toISOString().slice(0, 7)}`);
    await p.locator("[data-payroll]").waitFor();
    const href = await p.locator("[data-payroll-export]").getAttribute("href");
    const csv = await p.request.get(BASE + href);
    assert.equal(csv.status(), 200);
    assert.match(await csv.text(), /^\uFEFFSalarié;Équipe;Contrat;Heures hebdo contrat;Heures travaillées/);
    // Même tableau que l'export du mois pour la comptable, en PDF et en Excel.
    for (const [sel, type, magic] of [
      ["[data-payroll-month-pdf]", "application/pdf", "%PDF"],
      ["[data-payroll-month-xlsx]", "spreadsheetml", "PK"],
    ]) {
      const r = await p.request.get(BASE + (await p.locator(sel).getAttribute("href")));
      assert.equal(r.status(), 200);
      assert.match(r.headers()["content-type"], new RegExp(type));
      assert.equal((await r.body()).subarray(0, magic.length).toString("latin1"), magic);
    }
    // Devis du réparateur en PDF (lu automatiquement), validé par la direction ; étapes de la panne.
    await p.goto(issueUrl);
    const quotePdf = await (async () => {
      const d = await PDFDocument.create();
      const pg1 = d.addPage();
      const f = await d.embedFont(StandardFonts.Helvetica);
      ["LAVAGE PRO SERVICE", "Devis N° LP-204", "Total HT 210,00 EUR", "TVA 20% 42,00", "Total TTC 252,00 EUR"].forEach(
        (t, i) => pg1.drawText(t, { x: 50, y: 760 - i * 18, size: 11, font: f }),
      );
      return Buffer.from(await d.save());
    })();
    await p.getByText("Ajouter le devis du réparateur").click();
    await p.setInputFiles("#qf-doc", { name: "devis.pdf", mimeType: "application/pdf", buffer: quotePdf });
    await p.fill("#qf-r", "Lavage Pro Service");
    await p.getByRole("button", { name: "Ajouter le devis" }).click();
    await p.getByText(/Lu dans le PDF\s: 210,00\s€ HT, 252,00\s€ TTC/).waitFor();
    await p.getByRole("button", { name: "Valider le devis" }).click();
    await p.locator('[data-quote="valide"]').waitFor();
    await p.locator('[data-stage="valide"]').waitFor();
    await shot(p, "49b-maintenance-devis-valide");
    await p.getByText("Noter une intervention").click();
    await p.fill("#in-desc", "Résistance de rinçage remplacée");
    await p.fill("#in-c", "245,80");
    await p.getByRole("button", { name: "Enregistrer l'intervention" }).click();
    await p.getByText("Intervention enregistrée.").waitFor();
    // Réparée avec un coût noté : rien n'est plus réclamé (C06-253) ; la facture déposée ensuite se rattache quand même.
    await p.goto(issueUrl);
    await p.locator('[data-stage="reparee"]').waitFor();
    await p.getByText("Panne clôturée : réparée, coût noté avec l'intervention.").waitFor();
    await p.getByText("Déposer ou saisir la facture").click();
    await p.fill("#if-ht", "215,50");
    await p.getByRole("button", { name: "Rattacher la facture" }).click();
    await p.locator('[data-stage="cloturee"]').waitFor();
  });
}

import { devices } from "playwright";
import assert from "node:assert/strict";
import pg from "pg";
import { PDFDocument } from "pdf-lib";
import { BASE, setAccessParts, acceptNextConfirm, signPad } from "../lib.mjs";

/** Parcours e2e › Équipe et planning : fiche salarié, contrats, planning, documents RH, espace salarié, e-mails. Lancé par tests/e2e/smoke.mjs. */
export default async function parcours({ browser, step, shot, owner, state }) {
  let first = "";
  await step("équipe : fiche salarié, contrat CDI, NIR chiffré, avenant, registre du personnel", async () => {
    const p = owner.page;
    first = `E2E${Date.now().toString().slice(-6)}`;
    // Lancé seul, ce parcours suit de près l'envoi de la connexion : partir avant sa réponse la perdait.
    if (new URL(p.url()).pathname === "/login") await p.waitForURL((u) => u.pathname !== "/login");
    // Audit RH R-13 : embauche en 8 champs par défaut, fiche complète en un lien.
    await p.goto(BASE + "/equipe/nouveau");
    await p.waitForSelector("[data-quick-hire]");
    await p.goto(BASE + "/equipe/nouveau?complet=1");
    await p.selectOption("#e-team", "Cuisine");
    await p.fill("#e-firstName", first);
    await p.fill("#e-birthName", "Testeur");
    await p.fill("#e-ss", "2 90 02 2A 004 011 19");
    await p.fill("#e-birthDate", "1990-02-15");
    // v0.271 : le CDI rempli depuis la trame de l'avocat exige lieu, pays de naissance et nationalité.
    await p.fill("#e-birthPlace", "Ajaccio");
    await p.fill("#e-birthCountry", "France");
    // v0.623.2 : nationalité avec propositions pendant la frappe (le pays tapé suffit, enregistré au féminin).
    await p.fill("#e-nationality", "France");
    await p.fill("#e-addressLine", "2 avenue Fictive");
    await p.fill("#e-postalCode", "75000");
    await p.fill("#e-city", "Paris");
    await p.fill("#e-email", `${first.toLowerCase()}@exemple.test`);
    // v0.264 : poste choisi dans la liste HCR, classification remplie et verrouillée.
    await p.selectOption("#c_k-position", "Employé polyvalent");
    await p.locator("[data-position-locked]", { hasText: "I-2" }).waitFor();
    await p.fill("#c_k-startDate", "2026-01-05");
    await p.fill("#c_k-weeklyHours", "39");
    await p.fill("#c_k-hourlyRateGross", "12,50");
    assert.equal(
      await p.inputValue("#c_k-monthlyGross"),
      "2134,17",
      "salaire mensuel calculé (39 h, heures majorées HCR)",
    );
    await p.click("button:has-text('Créer le salarié')");
    await p.waitForURL(/\/equipe\/[0-9a-f-]{36}\?cree=1/);
    await p.getByText("Fiche salarié créée.").waitFor();
    await p.getByText(/^•+1119$/).waitFor();
    await p.click("text=Afficher en clair");
    await p.getByText("290022A00401119").waitFor();
    await shot(p, "21-fiche-salarie");
    // Erreur 2482472772 (v0.216) : l'onglet Congés plantait dès qu'un compteur s'affichait.
    await p
      .getByRole("navigation", { name: "Sections de la fiche" })
      .getByRole("link", { name: "Absences et congés", exact: true })
      .click();
    await p.locator("[data-leave-summary]").waitFor();
    assert.equal(await p.getByText("Une erreur est survenue").count(), 0, "onglet Congés de la fiche salarié affiché");
    await p
      .getByRole("navigation", { name: "Sections de la fiche" })
      .getByRole("link", { name: "Contrats", exact: true })
      .click();
    // Fiche v0.206 : Actions › Déclarer un changement › Créer un avenant › Suivant.
    await p.locator("[data-menu=contrat-actions] summary").click();
    await p.getByRole("menuitem", { name: "Déclarer un changement" }).click();
    await p.getByRole("button", { name: "Suivant" }).click();
    await p.fill("#k-startDate", "2026-06-01");
    await p.fill("#k-weeklyHours", "35");
    // Avenant daté dans le passé (FIN-013) : motif obligatoire, effet chiffré affiché après enregistrement.
    await p.fill('input[name="retroReason"]', "Passage à 35 h convenu en mai");
    await p.getByRole("button", { name: "Enregistrer l'avenant" }).click();
    await p.locator("[data-retro-impact]").waitFor();
    await p.getByText("Avenant n° 1").first().waitFor();
    await p
      .getByText(/^31 mai 2026/)
      .first()
      .waitFor();
    await p.goto(BASE + "/equipe?q=" + first);
    await p.getByRole("link", { name: `${first} Testeur` }).waitFor();
    await shot(p, "22-equipe");
    const csv = await p.request.get(BASE + "/equipe/registre");
    assert.equal(csv.status(), 200);
    const body = await csv.text();
    assert.ok(body.includes(`Testeur;;${first}`), "ligne du registre");
    assert.ok(!body.includes("290022A"), "pas de NIR dans le registre");
  });

  await step("planning : shift, repos, alerte HCR, publication, vue jour", async () => {
    const p = owner.page;
    await p.goto(BASE + "/planning?semaine=2026-11-23");
    await p.waitForLoadState("networkidle");
    // Bouton + d'une case : volet « Créer un shift » (v0.208), sans changer de page.
    const drawer = p.locator("[data-create-drawer]");
    await p.getByRole("button", { name: `Ajouter un shift pour ${first} Testeur le 23/11` }).click({ force: true });
    await drawer.locator("#ns-start").fill("10:00");
    await drawer.locator("#ns-end").fill("23:30");
    await drawer.getByRole("button", { name: "Ajouter une pause" }).click();
    await drawer.getByLabel("Nom du shift").fill("Fermeture");
    await drawer.getByRole("button", { name: "Ajouter", exact: true }).click();
    await drawer.waitFor({ state: "detached" });
    await p.getByText("10h00 - 23h30 (30mn)").first().waitFor();
    await p.getByText(`${first} Testeur : 13h le 23/11 : 11h maximum par jour`).waitFor();
    await p.getByRole("button", { name: `Ajouter un shift pour ${first} Testeur le 24/11` }).click({ force: true });
    await drawer.locator("#ns-start").fill("08:00");
    await drawer.locator("#ns-end").fill("12:00");
    await drawer.getByRole("button", { name: "Ajouter", exact: true }).click();
    await p.getByText(`${first} Testeur : Repos de 8h30 avant le 24/11 : 11 h minimum`).waitFor();
    const row = p.locator("tr", { has: p.getByRole("link", { name: `${first} Testeur` }) });
    // Repos hebdomadaire par le volet, onglet « Nouvelle absence ».
    await p.getByRole("button", { name: `Ajouter un shift pour ${first} Testeur le 25/11` }).click({ force: true });
    await drawer.getByRole("tab", { name: "Nouvelle absence" }).click();
    await drawer.locator("[data-absence-kind]").click();
    await drawer.getByRole("button", { name: "Repos hebdomadaire", exact: true }).click();
    await drawer.getByRole("button", { name: "Ajouter", exact: true }).click();
    await row.locator("td[data-drop$='|2026-11-25'] [data-absence=repos_hebdo]").waitFor();
    // « Chercher un salarié » : les autres lignes s'effacent après la frappe, et reviennent quand le champ est vidé (C10-182).
    const cherche = p.getByLabel("Chercher un salarié");
    await cherche.pressSequentially("zzz");
    await row.waitFor({ state: "hidden" });
    await cherche.fill(`testeur ${first.toLowerCase()}`);
    await row.waitFor();
    await cherche.fill("");
    await row.waitFor();
    await p.click("button:has-text('Publier la semaine'), button:has-text('Republier')");
    await p.getByText("Planning publié.").waitFor();
    await p.getByText(/Publié le/).waitFor();
    await shot(p, "23-planning-semaine");
    await p.getByRole("link", { name: "Jour", exact: true }).click();
    await p.getByRole("link", { name: "Lun 23/11" }).click();
    await p.getByText("Qui travaille le lundi 23/11").waitFor();
    // v0.285 : dessiner un shift en glissant sur une ligne vide de la frise, puis tirer son bord droit.
    const track = p.locator("[data-day-track^='equipe:']").first();
    const tb = await track.boundingBox();
    const xAt = (min) => tb.x + ((min - 360) / 1200) * tb.width;
    await p.mouse.move(xAt(9 * 60 + 2), tb.y + tb.height / 2);
    await p.mouse.down();
    await p.mouse.move(xAt(12 * 60 + 2), tb.y + tb.height / 2, { steps: 8 });
    assert.match(await p.locator("[data-track-draw]").innerText(), /9h00 - 12h00/);
    await p.mouse.up();
    await p.locator("[data-planning-toast]", { hasText: "Shift ajouté." }).waitFor();
    const drawn = p.locator("[data-timeline-shift]", { hasText: "9h00 - 12h00" });
    await drawn.waitFor();
    const eb = await drawn.locator("[data-edge=end]").boundingBox();
    await p.mouse.move(eb.x + eb.width / 2, eb.y + eb.height / 2);
    await p.mouse.down();
    await p.mouse.move(eb.x + eb.width / 2 + (tb.width / 1200) * 60, eb.y + eb.height / 2, { steps: 8 });
    await p.mouse.up();
    await p.locator("[data-timeline-shift]", { hasText: "9h00 - 13h00" }).waitFor();
    await shot(p, "24-planning-jour");
    // v0.285 : sur la grille de la semaine, tirer le bord droit d'un shift change sa fin (pas de 15 min tous les 10 px).
    await p.getByRole("link", { name: "Semaine", exact: true }).click();
    await p.waitForLoadState("networkidle");
    const sh = row.locator("td[data-drop$='|2026-11-24'] [data-shift-id]", { hasText: "8h00 - 12h00" });
    await sh.hover();
    const hb = await sh.locator("[data-shift-edge=end]").boundingBox();
    await p.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await p.mouse.down();
    await p.mouse.move(hb.x + hb.width / 2 + 20, hb.y + hb.height / 2, { steps: 5 });
    assert.match(await p.locator("[data-shift-resize-preview]").innerText(), /8h00 - 12h30/);
    await p.mouse.up();
    await row.locator("td[data-drop$='|2026-11-24'] [data-shift-id]", { hasText: "8h00 - 12h30" }).waitFor();
    assert.equal(await p.locator("[data-shift-popover]").count(), 0, "étirer n'ouvre pas la fenêtre du shift");
    // Audit 360° (C02-020) : supprimer dans la fenêtre complète s'annule aussi.
    const kept = row.locator("td[data-drop$='|2026-11-24'] [data-shift-id]", { hasText: "8h00 - 12h30" });
    await kept.click();
    await p.locator("[data-shift-popover]").getByRole("link", { name: "Plus d'options" }).click();
    await p.click("button:has-text('Supprimer ce shift')");
    await p.locator("[data-planning-toast]", { hasText: "Shift supprimé" }).waitFor();
    await kept.waitFor({ state: "detached" });
    await p.locator("[data-undo]").first().click();
    await kept.waitFor();
    // Heures réelles : validation du shift du 23/11, puis vue Heures et budget.
    await p.getByRole("link", { name: "Semaine", exact: true }).click();
    await p.waitForLoadState("networkidle");
    // Clic sur le shift : petite fenêtre ; « Plus d'options » pour valider les heures réelles.
    await row.locator("[data-shift-id]", { hasText: "10h00 - 23h30" }).click();
    await p.locator("[data-shift-popover]").getByRole("link", { name: "Plus d'options" }).click();
    await p.fill("#va-end", "23:45");
    await p.click("button:has-text('Valider le shift')");
    await row.locator("[data-shift-validated-mark]").first().waitFor();
    // v0.422 : « Valider le shift » directement dans la petite fenêtre (shift du 24/11), sans « Plus d'options ».
    const marks = await p.locator("[data-shift-validated-mark]").count();
    await row.locator("td[data-drop$='|2026-11-24'] [data-shift-id]", { hasText: "8h00 - 12h30" }).click();
    await p.locator("[data-shift-popover] [data-quick-validate]").click();
    await p.waitForFunction(([n]) => document.querySelectorAll("[data-shift-validated-mark]").length > n, [marks]);
    await p.locator("[data-stats-toggle]").click();
    await p.getByRole("link", { name: "Heures et budget par salarié" }).click();
    await p.fill("#bu-sales", "12 000");
    await p.fill("#bu-hours", "180");
    await p.click("button:has-text('Enregistrer le budget')");
    await p.getByText("Budget de la semaine enregistré.").waitFor();
    await p.getByText("Prévu : 12 000,00 €").waitFor();
    await p.getByRole("heading", { name: "Par salarié" }).waitFor();
    await shot(p, "25-heures-budget");
    // Le panneau du bas (v0.361) reste ouvert d'une page à l'autre : le refermer pour que les cases de la grille restent visibles.
    await p.locator("[data-stats-toggle]").click();
    await p.locator("[data-stats-dock]").waitFor({ state: "detached" });
  });

  await step(
    "planning rapide : shift prédéfini, glisser-déposer, suppression en masse, impression, dépublier",
    async () => {
      const p = owner.page;
      await p.goto(BASE + "/planning?semaine=2026-11-23");
      await p.waitForLoadState("networkidle");
      await p.locator("[data-more-menu] > summary").click();
      await p.getByRole("link", { name: "Horaires types" }).click();
      await p.waitForURL(/\/planning\/modeles/);
      await p.waitForLoadState("networkidle");
      await p.fill("#tp-new-name", "Matin e2e");
      await p.fill("#tp-new-start", "07:00");
      await p.fill("#tp-new-end", "15:00");
      await p.fill("#tp-new-break", "30");
      await p.getByLabel("Vert").check();
      await p.click("button:has-text('Ajouter le shift prédéfini')");
      await p.locator("[data-templates]").getByText("Matin e2e").waitFor();
      await p.goto(BASE + "/planning?semaine=2026-11-23");
      await p.waitForLoadState("networkidle");
      await p.locator("[data-week-number]", { hasText: "S. 48" }).waitFor();
      // La petite question « vous a fait gagner du temps ? » peut apparaître en bas à droite, au-dessus des cases à viser.
      await p.addStyleTag({ content: '[role=dialog][aria-label="Une petite question"]{display:none!important}' });
      const row = p.locator("tr", { has: p.getByRole("link", { name: `${first} Testeur` }) });
      // Glisser le shift prédéfini sur le jeudi 26/11.
      const cell = row.locator("td[data-drop$='|2026-11-26']");
      // Le bandeau de coût (v0.134) repousse la grille : palette et case doivent être à l'écran ensemble, un glisser-déposer
      // HTML5 ne fait pas défiler la page en cours de route.
      await p.locator("[data-template-palette]").evaluate((el) => el.scrollIntoView({ block: "start" }));
      await p.locator("[data-template-palette] [data-template-id]").first().dragTo(cell);
      await cell.getByText("7h00 - 15h00 (30mn)").waitFor();
      // Laisser la page se rafraîchir et le message du dépôt s'effacer : un nouveau rendu pendant le glisser l'annulerait.
      await p.waitForLoadState("networkidle");
      await cell
        .getByRole("status")
        .waitFor({ state: "detached" })
        .catch(() => {});
      // Puis déplacer ce shift au vendredi 27/11.
      // Moitié gauche de la case = Déplacer, moitié droite = Dupliquer, sans pop-up (v0.343).
      const LEFT = { targetPosition: { x: 8, y: 20 } };
      await cell.locator("[data-shift-id]").first().dragTo(row.locator("td[data-drop$='|2026-11-27']"), LEFT);
      await row.locator("td[data-drop$='|2026-11-27']").getByText("7h00 - 15h00 (30mn)").waitFor();
      assert.equal(await cell.getByText("7h00 - 15h00").count(), 0);
      // Glisser le repos du mercredi au jeudi (le bloc suit), puis le remettre.
      await p.waitForLoadState("networkidle");
      await row.locator("td[data-drop$='|2026-11-25'] [data-absence]").dragTo(cell, LEFT);
      await cell.locator("[data-absence=repos_hebdo]").waitFor();
      assert.equal(await row.locator("td[data-drop$='|2026-11-25'] [data-absence]").count(), 0);
      await p.waitForLoadState("networkidle");
      await cell.locator("[data-absence]").dragTo(row.locator("td[data-drop$='|2026-11-25']"), LEFT);
      await row.locator("td[data-drop$='|2026-11-25'] [data-absence=repos_hebdo]").waitFor();
      // Suppression de plusieurs shifts cochés sur la grille : seul celui du vendredi.
      await p.getByRole("button", { name: "Sélectionner" }).click();
      await row.locator("td[data-drop$='|2026-11-27'] [data-shift-id] input[type=checkbox]").check();
      acceptNextConfirm(p);
      await p.locator("[data-selection-bar]").getByRole("button", { name: "Supprimer" }).click();
      await p.locator("[data-planning-toast]", { hasText: /1 shift supprimé/ }).waitFor();
      await row.locator("td[data-drop$='|2026-11-27'] [data-shift-id]").waitFor({ state: "detached" });
      // Impression : PDF de la semaine, puis seulement la cuisine.
      const href = await p.locator("[data-print]").getAttribute("href");
      const pdf = await p.request.get(BASE + href);
      assert.equal(pdf.status(), 200);
      assert.equal((await pdf.body()).subarray(0, 5).toString(), "%PDF-");
      // Export du mois pour la comptable (menu « ⋯ ») : formulaire mois → PDF.
      const est = await p.locator("[data-month-export] input[name=e]").getAttribute("value");
      assert.equal(await p.locator("[data-month-export] input[name=mois]").inputValue(), "2026-11");
      const month = await p.request.get(`${BASE}/planning/export-mois?e=${est}&mois=2026-11`);
      assert.equal(month.status(), 200);
      assert.equal(month.headers()["content-type"], "application/pdf");
      assert.equal((await month.body()).subarray(0, 5).toString(), "%PDF-");
      // Bande d'heures (v0.241) : activée pour le restaurant puis désactivée, le solde de chaque salarié s'affiche.
      await p.goto(`${BASE}/planning/bande-heures?e=${est}`);
      await p.locator("[data-hour-bank-toggle] button[aria-checked=false]").click();
      await p.locator("[data-hour-bank-toggle] button[aria-checked=true]").waitFor();
      assert.ok((await p.locator("[data-hour-bank-row]").count()) > 0, "soldes de la bande d'heures");
      await p.locator("[data-hour-bank-toggle] button[aria-checked=true]").click();
      await p.locator("[data-hour-bank-toggle] button[aria-checked=false]").waitFor();
      // Envoyer à signer (C02-160) : sans adresse e-mail, la page n'annonce plus que tout le monde a signé.
      await p.goto(`${BASE}/planning/signatures?e=${est}&periode=semaine&debut=2026-11-23`);
      assert.equal(await p.locator("[data-period-pick] select[name=debut]").inputValue(), "2026-11-23");
      if (await p.locator("[data-signature-none]").count())
        assert.match(await p.locator("[data-signature-none]").innerText(), /Aucun envoi possible/);
      await p.getByRole("link", { name: "Semaine précédente" }).click();
      await p.waitForURL(/debut=2026-11-16/);
      // Dépublier : le planning n'est plus visible des salariés.
      await p.goto(BASE + "/planning?semaine=2026-11-23");
      await p.waitForLoadState("networkidle");
      await p.getByRole("button", { name: "Dépublier", exact: true }).click();
      await p.locator("[data-confirm-ok]").click();
      await p.getByText(/Planning dépublié/).waitFor();
      await p.getByRole("button", { name: "Publier la semaine" }).click();
      await p.getByText("Planning publié.").first().waitFor();
      await shot(p, "25b-planning-rapide");
    },
  );

  await step("gestes abandonnés : Échap dans les ventes du jour, fichier d'import changé après l'aperçu", async () => {
    const p = owner.page;
    // C02-143 : Échap rend la valeur enregistrée, la sortie de la case n'enregistre rien.
    await p.goto(BASE + "/planning?semaine=2026-11-23");
    await p.locator("[data-stats-toggle]").click();
    const cell = p.locator("[data-budget-input]").first();
    await cell.waitFor();
    const day = await cell.getAttribute("data-budget-input");
    const stored = async () => {
      // Le panneau ouvert est retenu d'une page à l'autre : on attend qu'il revienne avant de décider de l'ouvrir.
      await p.reload();
      await p.waitForLoadState("networkidle");
      if (!(await p.locator("[data-stats-dock]").count())) await p.locator("[data-stats-toggle]").click();
      return p.locator(`[data-budget-input="${day}"]`).inputValue();
    };
    const before = await cell.inputValue();
    await cell.fill("4321");
    await cell.press("Escape");
    assert.equal(await cell.inputValue(), before, "Échap rend la valeur d'avant");
    await p.waitForTimeout(1000);
    assert.equal(await stored(), before, "Échap n'enregistre rien");
    await p.locator("[data-stats-toggle]").click();
    await p.locator("[data-stats-dock]").waitFor({ state: "detached" });
    // C02-137 : un autre fichier choisi après l'aperçu demande un nouvel aperçu, rien ne s'importe à l'aveugle.
    const csv = (name) => ({
      name: `${name}.csv`,
      mimeType: "text/csv",
      buffer: Buffer.from(`Prénom;Nom\n${name};Importé\n`),
    });
    await p.goto(BASE + "/equipe/importer");
    const importer = p.locator("button[name=mode][value=import]");
    await p.setInputFiles("#setup-file", csv("Premier"));
    await p.getByRole("button", { name: "Voir l'aperçu" }).click();
    await p.locator("[data-import-line=new]", { hasText: "Premier" }).waitFor();
    assert.equal(await importer.isEnabled(), true, "import possible après l'aperçu");
    await p.setInputFiles("#setup-file", csv("Second"));
    await p.getByText("Votre choix a changé").waitFor();
    assert.equal(await importer.isDisabled(), true, "import bloqué tant que l'aperçu n'est pas refait");
    await p.getByRole("button", { name: "Voir l'aperçu" }).click();
    await p.locator("[data-import-line=new]", { hasText: "Second" }).waitFor();
    assert.equal(await importer.isEnabled(), true, "import possible après le nouvel aperçu");
  });

  await step("équipe : masquer du planning, supprimer une fiche créée par erreur", async () => {
    const p = owner.page;
    // Masquer : le salarié de test disparaît du planning tant qu'il n'a rien de planifié la semaine affichée.
    await p.goto(BASE + "/equipe?q=" + first);
    await p.getByRole("link", { name: `${first} Testeur` }).click();
    await p.waitForLoadState("networkidle");
    await p
      .getByRole("navigation", { name: "Sections de la fiche" })
      .getByRole("link", { name: "Accès à ALTAIR" })
      .click();
    await p.getByRole("button", { name: "Masquer du planning" }).click();
    await p.getByText("Salarié masqué du planning.").waitFor();
    await p.goto(BASE + "/planning?semaine=2026-12-07");
    await p.locator("[data-hidden-employees]", { hasText: `${first} Testeur` }).waitFor();
    await p
      .locator("[data-hidden-employees]")
      .getByRole("link", { name: `${first} Testeur` })
      .click();
    await p.waitForLoadState("networkidle");
    await p
      .getByRole("navigation", { name: "Sections de la fiche" })
      .getByRole("link", { name: "Accès à ALTAIR" })
      .click();
    await p.getByRole("button", { name: "Afficher au planning" }).click();
    await p.getByText("Salarié de nouveau affiché au planning.").waitFor();
    // Supprimer : seulement une fiche sans contrat, pointage ni document.
    await p.goto(BASE + "/equipe/nouveau?complet=1");
    await p.selectOption("#e-team", "Salle");
    await p.fill("#e-firstName", "Doublon");
    await p.fill("#e-birthName", "Erreur");
    await p.getByLabel("Saisir le contrat maintenant").uncheck();
    await p.click("button:has-text('Créer le salarié')");
    await p.waitForURL(/\/equipe\/[0-9a-f-]{36}\?cree=1/);
    await p.waitForLoadState("networkidle");
    await p
      .getByRole("navigation", { name: "Sections de la fiche" })
      .getByRole("link", { name: "Accès à ALTAIR" })
      .click();
    acceptNextConfirm(p);
    await p.locator("[data-delete-employee]").getByRole("button", { name: "Supprimer la fiche" }).click();
    await p.waitForURL(/\/equipe\?supprime=1/);
    await p.getByText("Fiche salarié supprimée.").waitFor();
    assert.equal(
      (await p.getByRole("link", { name: "Doublon ERREUR" }).count()) +
        (await p.getByRole("link", { name: "Doublon Erreur" }).count()),
      0,
    );
  });

  await step("planning : notes du jour, signatures, publication par équipe, PDF publié archivé", async () => {
    const p = owner.page;
    await p.goto(BASE + "/planning?semaine=2026-11-23");
    await p.waitForLoadState("networkidle");
    // « Notes et événements » de retour sous les dates (v0.267) ; état des signatures de la semaine publiée.
    await p.locator("[data-notes-row]").waitFor();
    await p.locator("[data-signatures-summary]").waitFor();
    // v0.272 : envoi à signer par semaine ou par mois.
    await p.locator("[data-send-signature]").click();
    await p.locator("[data-period-toggle]").waitFor();
    await p.goto(BASE + "/planning?semaine=2026-11-23");
    await p.waitForLoadState("networkidle");
    // La semaine est publiée : on retire la cuisine seule, puis on la republie.
    const cuisine = p.locator("[data-team-publish='Cuisine']");
    await cuisine.getByRole("button", { name: "Dépublier Cuisine" }).click();
    await p.locator("[data-confirm-ok]").click();
    await p.getByText(/Planning Cuisine dépublié/).waitFor();
    await p.reload();
    await p.locator("[data-team-status='Cuisine']", { hasText: "Non publié" }).waitFor();
    await p
      .getByText(/Publié pour/)
      .first()
      .waitFor();
    await p.locator("[data-team-publish='Cuisine']").getByRole("button", { name: "Publier Cuisine" }).click();
    await p.getByText(/Planning Cuisine publié/).waitFor();
    await p.reload();
    const href = await p.locator("[data-published-pdf]").getAttribute("href");
    const pdf = await p.request.get(BASE + href);
    assert.equal(pdf.status(), 200);
    assert.equal((await pdf.body()).subarray(0, 5).toString(), "%PDF-");
    await shot(p, "25c-planning-notes-equipes");
  });

  await step("documents RH : mentions employeur, contrat et avenant en PDF", async () => {
    const p = owner.page;
    // v0.285 : les mentions employeur sont sur la fiche de l'établissement (Administration) ; l'ancienne adresse y renvoie.
    await p.goto(BASE + "/equipe/employeur");
    await p.waitForURL(/\/administration\/etablissements\/.*onglet=employeur/);
    // Fiche en 3 onglets (audit Réglages RG-13) : Identité, Employeur, Signature.
    await p.locator('[data-fiche-tabs] [data-tab="identite"]').click();
    const estForm = p.locator("[data-establishment-edit]");
    await estForm.locator("#ee-siret").fill("123 456 789 00007");
    await estForm.locator("#ee-addr").fill("1 rue de l'Exemple");
    await estForm.locator("#ee-cp").fill("75000");
    await estForm.locator("#ee-city").fill("Paris");
    await estForm.getByRole("button", { name: "Enregistrer" }).click();
    await p.getByText("Fiche de l'établissement enregistrée.").waitFor();
    await p.waitForLoadState("networkidle");
    await p.locator('[data-fiche-tabs] [data-tab="employeur"]').click();
    const emForm = p.locator("#mentions-employeur");
    await emForm.locator("#em-representativeName").fill("Direction Démo");
    await emForm.locator("#em-representativeTitle").fill("Gérant");
    await emForm.locator("#em-urssaf").fill("URSSAF Île-de-France");
    await emForm.locator("#em-urssafNumber").fill("117000000123");
    await emForm.getByRole("button", { name: "Enregistrer" }).click();
    await p.getByText("Mentions employeur enregistrées.").waitFor();
    // Signature de l'employeur tracée à la souris (v0.102), apposée ensuite sur les documents générés.
    // La page se réaffiche après l'enregistrement des mentions (nouveau nom du représentant) : un tracé fait pendant ce
    // réaffichage était perdu sur la CI. On attend la page stable, et on retrace au plus 3 fois si l'envoi n'aboutit pas.
    await p.locator('[data-fiche-tabs] [data-tab="signature"]').click();
    const saved = p.getByText(/Signature enregistrée\s: elle sera apposée/);
    for (let attempt = 1; ; attempt++) {
      await p.waitForLoadState("networkidle");
      const pad = p.getByRole("img", { name: /Signature de Direction Démo/ });
      await pad.waitFor();
      await pad.scrollIntoViewIfNeeded();
      const box = await pad.boundingBox();
      await p.mouse.move(box.x + 30, box.y + 80);
      await p.mouse.down();
      await p.mouse.move(box.x + 120, box.y + 40, { steps: 8 });
      await p.mouse.move(box.x + 220, box.y + 90, { steps: 8 });
      await p.mouse.up();
      await p.getByRole("button", { name: /^(Enregistrer|Remplacer) la signature$/ }).click();
      try {
        await saved.waitFor({ timeout: 10_000 });
        break;
      } catch (e) {
        if (attempt >= 3) throw e;
      }
    }
    await p.goto(BASE + "/equipe?q=" + first);
    await p.getByRole("link", { name: `${first} Testeur` }).click();
    await p.getByRole("navigation", { name: "Sections de la fiche" }).getByRole("link", { name: "Documents" }).click();
    // Fiche v0.206 : « Ajouter un document » › Générer un document (modèles remplis avec la fiche).
    await p.locator("[data-menu=ajouter-document] summary").click();
    await p.getByRole("menuitem", { name: "Générer un document" }).click();
    await p.getByText("Attestation employeur", { exact: true }).waitFor();
    await shot(p, "26-documents-rh");
    const models = await p.locator("input[name=model]").evaluateAll((els) => els.map((x) => x.value));
    const links = models
      .filter((v) => /^(contrat|avenant|attestation)~/.test(v))
      .map((v) => {
        const [k, c] = v.split("~");
        return `${new URL(p.url()).pathname}/document?type=${k}${c ? `&c=${c}` : ""}`;
      });
    assert.equal(links.length, 3, "contrat, avenant, attestation");
    for (const href of links) {
      const r = await p.request.get(BASE + href);
      assert.equal(r.status(), 200);
      assert.equal(r.headers()["content-type"], "application/pdf");
      assert.equal((await r.body()).subarray(0, 5).toString(), "%PDF-");
    }
    for (const k of ["releve_heures", "avertissement", "acompte"])
      assert.ok(
        models.some((v) => v.startsWith(`${k}~`)),
        k,
      );
    await p.locator("label", { hasText: "Attestation employeur" }).click();
    // v0.285 : signature enregistrée → glisser la signature, puis « Signer et tamponner ».
    await p.locator("[data-sign-placement]").waitFor();
    const drag = p.locator("[data-drag=signature]");
    const db = await drag.boundingBox();
    await p.mouse.move(db.x + 20, db.y + 20);
    await p.mouse.down();
    await p.mouse.move(db.x + 60, db.y + 30, { steps: 6 });
    await p.mouse.up();
    assert.notEqual(await p.locator("input[name=sigDx]").inputValue(), "0", "signature déplacée");
    await p.getByRole("button", { name: /Signer et tamponner/ }).click();
    await p.getByText("Document généré et rangé dans les documents du salarié.").waitFor();
    await p
      .locator("td", { hasText: /^Attestation employeur/ })
      .first()
      .waitFor();
    await p.getByText("Dossier salarié numérique").waitFor();
    await p.getByText("Accusé de réception de la DPAE").waitFor();
    const base = links[0].split("?")[0],
      c = new URL(BASE + links[0]).searchParams.get("c");
    for (const q of [
      `type=avertissement&c=${c}&warningKind=retard&rank=1&date=2026-11-20&detail=40+minutes`,
      `type=acompte&c=${c}&amount=150&month=2026-12`,
      "type=releve_heures&month=2026-11",
    ]) {
      const r = await p.request.get(`${BASE}${base}?${q}`);
      assert.equal(r.status(), 200, q);
      assert.equal((await r.body()).subarray(0, 5).toString(), "%PDF-");
    }
    const bad = await p.request.get(`${BASE}${base}?type=avertissement&c=${c}&warningKind=retard&rank=1`);
    assert.notEqual(bad.status(), 200, "date des faits obligatoire");
  });

  await step(
    "espace salarié : invitation, planning publié, bulletin, demande d'absence, plus de messagerie",
    async () => {
      const p = owner.page;
      await p.goto(BASE + "/equipe?q=" + first);
      await p.getByRole("link", { name: `${first} Testeur` }).click();
      await p
        .getByRole("navigation", { name: "Sections de la fiche" })
        .getByRole("link", { name: "Accès à ALTAIR" })
        .click();
      // « Mon planning » est cochée par défaut (v0.233) ; v0.337 : modules exacts, ici Mon planning + HACCP.
      await setAccessParts(p, ["planning", "haccp"]);
      await p.getByRole("button", { name: "Ouvrir l'accès", exact: true }).click();
      const invite = await p.getByLabel("Lien à copier").inputValue();
      assert.match(invite, /\/bienvenue#jeton=[\w-]{40,}$/);
      await p
        .getByRole("navigation", { name: "Sections de la fiche" })
        .getByRole("link", { name: "Documents" })
        .click();
      await p.getByRole("link", { name: "Déposer un bulletin" }).click();
      await p.selectOption("#f-cat", "bulletin");
      await p.fill("#f-period", "2026-10");
      await p.setInputFiles("#f-file", {
        name: "bulletin-octobre.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF-1.4\n%fictif\n"),
      });
      await p.click("button:has-text('Importer le document')");
      await p.getByText("Fichier déposé.").waitFor();
      // Le salarié, sur téléphone.
      const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
      const m = await ctx.newPage();
      await m.goto(invite.replace(/^https?:\/\/[^/]+/, BASE));
      await m.getByText(`Bonjour ${first} Testeur`).waitFor();
      await m.fill("#password", "MotDePasseSalarie-2026");
      await m.fill("#confirm", "MotDePasseSalarie-2026");
      await m.click("button:has-text('Créer mon accès')");
      // v0.276 : Espace salarié et Mon planning réunis dans l'application « Mon espace ».
      await m.waitForURL(/\/mon-planning$/);
      await m.goto(BASE + "/moi?date=2026-11-23");
      await m.waitForURL(/\/mon-planning\?date=2026-11-23$/);
      await m.getByText("10:00 – 23:30").waitFor();
      await m
        .getByText(/Validé/)
        .first()
        .waitFor();
      await shot(m, "27-salarie-mes-shifts");
      // Compte avec un autre module que Mon planning : le planning de l'équipe reste consultable.
      await m.getByRole("link", { name: "Voir le planning de l'équipe" }).waitFor();
      await m.goto(BASE + "/");
      await m.waitForURL(/\/mon-planning$/);
      // Appli PLANNING sans réseau : elle s'ouvre sur « /planning » et doit montrer le planning gardé dès la première connexion.
      await m.waitForFunction(async () => !!(await caches.match("/mon-planning")), null, { timeout: 30000 });
      await ctx.setOffline(true);
      const cold = await ctx.newPage();
      await cold.goto(BASE + "/planning");
      await cold.locator("[data-offline-banner]").waitFor();
      await cold.goto(BASE + "/mon-planning/heures");
      await cold.getByRole("link", { name: "Voir mon planning gardé" }).waitFor();
      await cold.close();
      await ctx.setOffline(false);
      // Petit iPhone (320 px) : le bandeau (cloche, aide, déconnexion) tient dans l'écran, normal puis en très grand texte.
      const phone = m.viewportSize();
      await m.setViewportSize({ width: 320, height: 568 });
      for (const size of [16, 26]) {
        await m.goto(BASE + "/mon-planning");
        await m.addStyleTag({ content: `html{font-size:${size}px!important}` });
        const width = await m.evaluate(() => document.documentElement.scrollWidth);
        if (width > 320) throw new Error(`Mon espace déborde de l'écran : ${width} px sur 320 (texte ${size} px)`);
      }
      await m.setViewportSize(phone);
      await m.goto(BASE + "/equipe");
      await m.waitForURL(/acces-refuse/);
      // v0.376 : jamais enfermé sur ce refus (application PLANNING) : compte nommé, déconnexion et son propre planning.
      await m.locator("[data-acces-compte]").waitFor();
      await m.locator("[data-acces-deconnexion]").waitFor();
      await m.getByRole("link", { name: "Voir mon planning" }).waitFor();
      await m.goto(BASE + "/moi/profil");
      await m.waitForURL(/\/mon-planning\/moi$/);
      await m.goto(BASE + "/mon-planning/documents");
      await m.getByText("Fiche de paie d'octobre 2026").waitFor();
      await m.locator("[data-generate]").getByText("Attestation employeur").waitFor();
      await m.goto(BASE + "/mon-planning/absences");
      const d = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10);
      await m.fill("#ab-start", d);
      // En CI (polices Linux, Chromium mobile), le formulaire peut recouvrir son propre bouton au moment du clic :
      // on essaie le clic, puis on soumet le formulaire comme le ferait la touche Entrée, en notant les positions.
      const absenceSubmit = m.getByRole("button", { name: "Envoyer la demande" });
      try {
        await absenceSubmit.click({ timeout: 5000 });
      } catch {
        console.error(
          "  clic « Envoyer la demande » intercepté :",
          JSON.stringify({
            bouton: await absenceSubmit.boundingBox(),
            date: await m.locator("#ab-start").boundingBox(),
            vue: m.viewportSize(),
          }),
        );
        await m.locator("form", { has: m.locator("#ab-start") }).evaluate((f) => f.requestSubmit());
      }
      await m.getByText(/Demande envoyée à votre responsable\s: /).waitFor();
      await shot(m, "28-salarie-profil");
      // Messagerie entre membres retirée (v0.192) : la page n'existe plus et aucun onglet n'y mène.
      await m.goto(BASE + "/messages");
      await m.getByRole("heading", { name: "Page introuvable" }).waitFor();
      // Pointage par QR code : la direction l'active, la borne affiche le code, le salarié le scanne avec son téléphone.
      await p.goto(BASE + "/pointeuse/reglages");
      const qrCard = p.locator("[data-clock-qr]");
      await qrCard.getByRole("checkbox", { name: /Proposer le pointage par QR code/ }).check();
      await qrCard.getByRole("button", { name: "Enregistrer" }).click();
      await qrCard.getByText(/QR code activé/).waitFor();
      // Photo à la borne (v0.412, audit RH-002) : « Au hasard » par défaut ; on passe à « À chaque pointage » pour tester la photo plus loin.
      const photoCard = p.locator("[data-photo-mode]");
      assert.ok(await photoCard.getByRole("radio", { name: /Au hasard/ }).isChecked());
      await photoCard.getByRole("radio", { name: "À chaque pointage" }).check();
      // Audit 60 métiers A-14 (v0.554) : « À chaque pointage » demande un motif écrit.
      await photoCard.locator('input[name="photoReason"]').fill("Essai e2e : fraude constatée");
      await photoCard.getByRole("button", { name: "Enregistrer" }).click();
      await photoCard.getByText("Réglage de la photo enregistré.").waitFor();
      await p.goto(BASE + "/pointeuse/borne");
      const qrUrl = await p.locator("[data-kiosk-qr]").getAttribute("data-qr-url");
      assert.match(qrUrl ?? "", /\/moi\/pointer\?b=[0-9a-f-]{36}&t=[\w-]{22}$/);
      await m.goto(qrUrl.replace(/^https?:\/\/[^/]+/, BASE));
      await m.locator("[data-qr-punch]").getByText(`Bonjour ${first}`).waitFor();
      // v0.542 (RH-08) : signature au doigt avant de pointer, comme à la borne.
      assert.ok(await m.getByRole("button", { name: "Arrivée" }).isDisabled());
      await signPad(m);
      await m.getByRole("button", { name: "Arrivée" }).click();
      await m
        .locator("[data-qr-done]")
        .getByText(/pointage «\sArrivée\s» enregistré/)
        .waitFor();
      // Le parcours 13 pointe de nouveau ce salarié : le serveur refuse deux pointages à moins d'une minute.
      state.lastPunchAt = Date.now();
      await shot(m, "29b-salarie-pointage-qr");
      await m.goto(BASE + "/moi/pointer?b=00000000-0000-0000-0000-000000000000&t=faux");
      await m
        .getByText(/QR code|pas activé|expiré/)
        .first()
        .waitFor();
      await ctx.close();
      // La direction accepte la demande.
      await p.goto(BASE + "/equipe/demandes");
      const card = p.locator("section", { hasText: `${first} Testeur` });
      await card.getByRole("button", { name: "Accepter" }).click();
      await p
        .locator("li", { hasText: `${first} Testeur` })
        .getByText("Acceptée")
        .waitFor();
    },
  );

  await step("e-mails Gmail et signature électronique d'un contrat", async () => {
    const p = owner.page;
    // Envoi simulé (ALTAIR_MAIL_TRANSPORT=log) : la file d'e-mails est lue en base pour récupérer le lien et le code.
    const sql = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await sql.connect();
    const mail = async (kind, to) =>
      (
        await sql.query(
          "SELECT subject, text FROM email_outbox WHERE kind = $1 AND to_email = $2 ORDER BY created_at DESC LIMIT 1",
          [kind, to],
        )
      ).rows[0];
    try {
      await p.goto(BASE + "/equipe/emails");
      await p.fill("#ml-address", "restaurant.demo@gmail.com");
      await p.fill("#ml-sender", "Restaurant démo");
      await p.fill("#ml-password", "abcd efgh ijkl mnop");
      await p.click("button:has-text('Enregistrer et tester')");
      await p.getByText(/Connexion réussie/).waitFor();
      await shot(p, "30-emails-gmail");
      // Un e-mail en échec se renvoie d'un clic.
      const [{ organization_id: mailOrg }] = (
        await sql.query(
          "SELECT organization_id FROM integration_connections WHERE provider = 'gmail' AND public_config->>'address' = 'restaurant.demo@gmail.com'",
        )
      ).rows;
      await sql.query(
        "INSERT INTO email_outbox (organization_id, kind, to_email, subject, text, status, attempts, last_error) VALUES ($1, 'planning', 'renvoi.e2e@test.local', 'Planning e2e', 't', 'echec', 5, 'Gmail limite temporairement les envois')",
        [mailOrg],
      );
      await p.reload();
      await p.locator("[data-mail-retry] button").first().click();
      // Une fois envoyé, l'e-mail n'a plus de bouton « Renvoyer » : sa ligne passe à « Envoyé ».
      await p.locator("li", { hasText: "renvoi.e2e@test.local" }).getByText("Envoyé", { exact: true }).waitFor();
      if (
        (await sql.query("SELECT status FROM email_outbox WHERE to_email = 'renvoi.e2e@test.local'")).rows[0].status !==
        "envoye"
      )
        throw new Error("e-mail renvoyé non envoyé");
      await p.goto(BASE + "/equipe?q=" + first);
      await p.getByRole("link", { name: `${first} Testeur` }).click();
      await p
        .getByRole("navigation", { name: "Sections de la fiche" })
        .getByRole("link", { name: "Documents" })
        .click();
      // Fiche v0.211 : Ajouter un document › Générer › modèle « Contrat de travail » › Envoyer pour signature.
      await p.locator("[data-menu=ajouter-document] summary").click();
      await p.getByRole("menuitem", { name: "Générer un document" }).click();
      await p.locator("label", { hasText: "Contrat de travail" }).first().click();
      await p.getByRole("button", { name: "Envoyer au salarié pour signature" }).click();
      await p.getByText("Document envoyé pour signature : le salarié a reçu le lien par e-mail.").waitFor();
      const to = `${first.toLowerCase()}@exemple.test`;
      const link = /#jeton=([\w-]+)/.exec((await mail("signature_demande", to)).text)[1];
      const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
      const m = await ctx.newPage();
      await m.goto(`${BASE}/signer#jeton=${link}`);
      await m.getByText(`Signataire : ${first} Testeur`).waitFor();
      assert.ok(!m.url().includes("jeton"), "jeton retiré de l'adresse");
      const [popup] = await Promise.all([
        m.waitForEvent("popup"),
        m.getByRole("button", { name: "Ouvrir le document (PDF)" }).click(),
      ]);
      await popup.waitForLoadState().catch(() => {});
      await popup.close();
      await m.getByRole("button", { name: "Recevoir mon code" }).click();
      await m.getByText(/Code envoyé à/).waitFor();
      const code = /(\d{6})/.exec((await mail("signature_code", to)).subject)[1];
      await m.fill("#sg-code", code);
      await m.fill("#sg-name", `${first} Testeur`);
      await m.check("input[name=consent]");
      await shot(m, "31-signature-salarie");
      await m.click("button:has-text('Signer le document')");
      await m
        .getByText(/Document signé/)
        .first()
        .waitFor();
      await ctx.close();
      await p.reload();
      await p
        .locator("#signatures")
        .getByText(/^Signé le/)
        .first()
        .waitFor();
      const href = await p
        .locator("#signatures")
        .getByRole("link", { name: "Voir l'exemplaire signé" })
        .first()
        .getAttribute("href");
      const r = await p.request.get(BASE + href);
      assert.equal(r.headers()["content-type"], "application/pdf");
      assert.match(
        (await PDFDocument.load(await r.body())).getSubject() ?? "",
        /^Signé électroniquement/,
        "exemplaire scellé",
      );
      assert.ok(
        (await mail("signature_faite", "restaurant.demo@gmail.com")).subject.includes(first),
        "copie à l'employeur",
      );
    } finally {
      await sql.end();
    }
  });
  state.first = first;
}

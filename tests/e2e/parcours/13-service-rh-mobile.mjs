import { devices } from "playwright";
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { PDFDocument } from "pdf-lib";
import { BASE, PW, pickBrasserie, acceptNextConfirm, pickFilter, signPad } from "../lib.mjs";

/** Parcours e2e › Service, RH et mobile : service du jour, rôles, groupe, congés, application salarié, notifications, registres, 320 px. Lancé par tests/e2e/smoke.mjs. */
export default async function parcours({ browser, step, shot, loginAs, state }) {
  const first = state.first;
  await step(
    "service du jour sur téléphone : cahier de liaison avec photo, comptage de caisse, incident, section du rapport de fermeture",
    async () => {
      const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(BASE + "/");
      const pick = () => pickBrasserie(p);
      await p.goto(BASE + "/service");
      await pick();
      await p.getByRole("heading", { name: "Mon service" }).waitFor();
      await p.getByText("À faire pour vous").waitFor();
      await p
        .getByRole("link", { name: /Cahier de liaison/ })
        .first()
        .click();
      await p.waitForURL(/\/service\/liaison/);
      await p.fill("#lb-body", "Livraison du boucher reportée à demain 8 h (e2e)");
      await p.selectOption("#lb-cat", "a_traiter");
      await p.setInputFiles('input[name="photo"]', {
        name: "bon.png",
        mimeType: "image/png",
        buffer: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGM4EWCAFTEMLQkAMKhSAe3LdZMAAAAASUVORK5CYII=",
          "base64",
        ),
      });
      await p.click("button:has-text('Ajouter au cahier')");
      await p.getByText("Message ajouté au cahier de liaison.").waitFor();
      await p
        .locator("li", { hasText: "Livraison du boucher reportée à demain 8 h (e2e)" })
        .locator('img[alt="Photo jointe au message"]')
        .waitFor();
      await shot(p, "60-service-liaison-mobile");
      await p.goto(BASE + "/service/caisse");
      await pick();
      await p.fill("#cw-amount", "12,50");
      await p.fill("#cw-label", "Pain du boulanger (e2e)");
      await p.click("button:has-text('Noter la sortie')");
      await p.getByText("Sortie notée : 12,50 €.", { exact: false }).waitFor();
      await p.getByText("Pain du boulanger (e2e)").waitFor();
      await p.getByLabel("Nombre de 50 €").fill("3");
      await p.getByLabel("Nombre de 50 c").fill("4");
      await p.getByText("Total compté : 152,00 €").waitFor();
      await p.click("button:has-text('Enregistrer le comptage')");
      await p.getByText("Comptage enregistré : 152,00 €.").waitFor();
      await p.getByText("Comptage de fermeture du jour").waitFor();
      await p.getByText("Clôture des caisses serveurs").waitFor();
      await p.click("summary:has-text('Saisir une caisse à la main')");
      await p.fill("#wc-waiter", "Nina (e2e)");
      await p.fill("#wc-groupe", "40");
      await p.fill("#wc-cb", "25,50");
      await p.click("button:has-text('Ajouter à la clôture')");
      await p.getByText("Caisse de Nina (e2e) notée : 65,50 €.", { exact: false }).waitFor();
      await p.locator("tr", { hasText: "Nina (e2e)" }).getByText("65,50", { exact: false }).first().waitFor();
      await p.locator("tfoot", { hasText: "Total clôture caisse" }).waitFor();
      const scrollW = await p.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(scrollW <= 392, `caisse : pas de défilement horizontal (${scrollW}px)`);
      await shot(p, "61-service-caisse-mobile");
      await p.goto(BASE + "/service/incidents");
      await pick();
      await p.selectOption("#in-kind", "casse");
      await p.fill("#in-title", "Plateau de verres cassé en salle (e2e)");
      await p.fill("#in-act", "Zone nettoyée");
      await p.click("button:has-text('Enregistrer l')");
      await p.getByText("Incident enregistré", { exact: false }).waitFor();
      await p
        .locator("li", { hasText: "Plateau de verres cassé en salle (e2e)" })
        .getByPlaceholder(/Suite donnée/)
        .fill("Verres recommandés");
      await p
        .locator("li", { hasText: "Plateau de verres cassé en salle (e2e)" })
        .getByRole("button", { name: "Clore l'incident" })
        .click();
      await p
        .locator("li", { hasText: "Plateau de verres cassé en salle (e2e)" })
        .getByText("Verres recommandés", { exact: false })
        .waitFor();
      await p.goto(BASE + "/rapports/fermeture");
      if (await p.locator("#f-e").count()) await pickFilter(p, "#f-e", { label: "Brasserie Démo" }, /e=/);
      await p.getByText("Service : caisse et registres").first().waitFor();
      await p.getByText("Plateau de verres cassé en salle (e2e)").waitFor();
      const flashLink = p.getByRole("link", { name: "Aperçu du Flash" });
      const flashPath = await flashLink.getAttribute("href");
      assert.match(flashPath, /^\/rapports\/fermeture\/flash\?e=.+&jour=/);
      await flashLink.click();
      await p.waitForURL(BASE + flashPath);
      await p.getByRole("heading", { name: "Aperçu du Flash de fermeture" }).waitFor();
      const flashCash = p.locator('[data-flash-figure="service.cash_counted"]');
      await flashCash.getByText(/152,00/).waitFor();
      await flashCash.getByText("Source du chiffre", { exact: false }).click();
      await flashCash.getByText("Comptage de caisse (Service du jour)", { exact: true }).waitFor();
      assert.equal(await p.getByText("Plateau de verres cassé en salle (e2e)").count(), 0);
      const flashWidth = await p.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(flashWidth <= 392, `aperçu du Flash : pas de défilement horizontal (${flashWidth}px)`);
      await ctx.close();
    },
  );

  await step("rôles : le propriétaire ajoute puis retire la banque au gérant", async () => {
    const g = await loginAs("demo.direction@altair.local");
    await g.page.waitForURL(BASE + "/");
    // Audit Réglages lot 2 : un seul écran d'accès par personne, le réglage fin replié dessous.
    await g.page.goto(BASE + "/administration/membres");
    await g.page.locator('[data-member="demo.gerant@altair.local"] [data-manage-access]').click();
    await g.page.waitForURL(/\/administration\/membres\//);
    await g.page.waitForLoadState("networkidle");
    if ((await g.page.locator("[data-fine-access]").getAttribute("open")) === null)
      await g.page.locator("[data-custom-access]").click();
    const box = g.page.locator('[data-permission="bank.view"] input');
    assert.equal(await box.isChecked(), false);
    await box.check();
    await g.page.getByRole("button", { name: "Enregistrer les accès" }).click();
    await g.page.getByText(/1 ajouté/).waitFor();
    const m = await loginAs("demo.gerant@altair.local");
    await m.page.waitForURL(BASE + "/");
    const r = await m.page.goto(BASE + "/banque");
    assert.ok(r && r.status() < 400, `banque refusée : ${r?.status()}`);
    await m.page.getByRole("heading", { name: "Trésorerie" }).first().waitFor();
    await g.page.reload();
    await g.page.waitForLoadState("networkidle");
    acceptNextConfirm(g.page);
    await g.page.getByRole("button", { name: "Revenir aux accès du rôle" }).click();
    // Plus d'écart avec le rôle : le bouton disparaît de la page rechargée.
    await g.page.getByRole("button", { name: "Revenir aux accès du rôle" }).waitFor({ state: "detached" });
    // Le bouton peut disparaître pendant l'envoi : on attend que la page rechargée montre l'accès retiré.
    for (let i = 0; i < 20; i++) {
      await g.page.waitForLoadState("networkidle");
      if (!(await g.page.locator('[data-permission="bank.view"] input').isChecked())) break;
      await g.page.waitForTimeout(500);
      await g.page.reload();
    }
    assert.equal(await g.page.locator('[data-permission="bank.view"] input').isChecked(), false);
    await m.page.goto(BASE + "/banque");
    await m.page.waitForURL(/\/acces-refuse/);
    await m.ctx.close();
    await g.ctx.close();
  });

  await step(
    "tableau de bord groupe : établissements côte à côte, total, comparaison N-1, détail et résumé de la semaine non envoyé",
    async () => {
      const { ctx, page: p } = await loginAs("demo.direction@altair.local");
      await p.waitForURL(BASE + "/");
      await p.goto(BASE + "/groupe");
      const table = p.getByRole("table", { name: "Indicateurs par établissement" });
      await table.waitFor();
      assert.ok((await table.locator("tr[data-line=establishment]").count()) >= 2, "au moins deux établissements");
      await table.locator("tr[data-line=total]").getByText("Ensemble du groupe").waitFor();
      // Lot 3 UX : le choix s'applique tout seul (plus de bouton « Appliquer »).
      await p.getByLabel("Comparer à").selectOption("n1");
      await p.waitForURL(/cmp=n1/);
      await p.getByText(/à la même période un an avant/).waitFor();
      await shot(p, "80-groupe");
      await p.getByRole("link", { name: "Programmer et voir le résumé" }).click();
      await p.waitForURL(/\/groupe\/resume/);
      await p
        .locator("[data-weekly-summary]")
        .getByText(/Ensemble du groupe/)
        .waitFor();
      const box = p.locator("[data-group-schedules]");
      await box.getByLabel("Fréquence").selectOption("weekly");
      await box.getByLabel("Jour (chaque semaine)").selectOption("3");
      await box.getByLabel("Heure").selectOption("08:30");
      await box.getByLabel("Autres adresses").fill("direction-e2e@altair.local");
      await box.getByRole("button", { name: "Programmer l'envoi" }).click();
      const row = box.locator("li[data-schedule]", { hasText: "chaque mercredi (semaine écoulée) à 08:30" });
      await row.waitFor();
      acceptNextConfirm(p);
      await row.getByRole("button", { name: "Supprimer" }).click();
      await row.waitFor({ state: "detached" });
      await p.goto(BASE + "/groupe");
      await table.locator("tr[data-line=establishment] th a").first().click();
      await p.waitForURL(/\/\?e=/);
      await p.getByRole("heading", { name: "Centre de commande" }).waitFor();
      await ctx.close();
    },
  );

  await step("compteurs de congés : tableau, détail, reprise et export", async () => {
    const { ctx, page: p } = await loginAs("demo.direction@altair.local");
    await p.waitForURL(BASE + "/");
    await p.goto(BASE + "/equipe/conges?c=tous");
    const table = p.locator("[data-leave-table]");
    await table.waitFor();
    const row = table.locator("tr[data-leave-row]").filter({ hasNotText: "Non concerné" }).first();
    await row.getByRole("link", { name: "Voir le détail" }).click();
    await p.locator("[data-leave-detail]").waitFor();
    await p.fill("#adj-a", "-40");
    await p.fill("#adj-r", "Régularisation e2e");
    await p.getByRole("button", { name: "Ajouter" }).click();
    await p.getByText("Reprise enregistrée").waitFor();
    await p.getByText("Solde négatif").waitFor();
    await shot(p, "60-conges-detail");
    await p.goto(BASE + "/equipe/conges?c=tous");
    await p.locator("[data-leave-table] [data-negative]").first().waitFor();
    const [dl] = await Promise.all([p.waitForEvent("download"), p.locator("[data-leave-export]").click()]);
    const csv = await (await dl.createReadStream()).toArray();
    assert.match(Buffer.concat(csv).toString("utf8"), /Acquis N-1;Pris N-1;Solde N-1/);
    await ctx.close();
  });

  await step(
    "application salarié : onglets, pointage par téléphone avec zone GPS, distance visible du responsable",
    async () => {
      const d = await loginAs("demo.direction@altair.local");
      const p = d.page;
      await p.waitForURL(BASE + "/");
      // La direction active le pointage par téléphone avec une zone de 150 m (coordonnées fictives).
      await p.goto(BASE + "/pointeuse/telephone");
      await p
        .locator("[data-phone-settings]")
        .getByRole("checkbox", { name: /Autoriser le pointage depuis le téléphone/ })
        .check();
      await p.fill("#geo-lat", "48.856600");
      await p.fill("#geo-lng", "2.352200");
      await p.getByRole("button", { name: "Enregistrer" }).click();
      await p.getByText("Réglages enregistrés.").waitFor();
      // Le salarié créé plus haut, sur son téléphone, loin du restaurant.
      const ctx = await browser.newContext({
        ...devices["iPhone 13"],
        locale: "fr-FR",
        permissions: ["geolocation"],
        geolocation: { latitude: 48.8666, longitude: 2.3522, accuracy: 15 },
      });
      const m = await ctx.newPage();
      await m.goto(BASE + "/login");
      await m.fill("#email", `${first.toLowerCase()}@exemple.test`);
      await m.fill("#password", "MotDePasseSalarie-2026");
      await m.click("button[type=submit]");
      await m.waitForURL(/\/mon-planning$/);
      // v0.271 : « Mes autres outils » ramène dans ALTAIR (pointage, service…) avec sa barre d'onglets.
      await m.goto(BASE + "/mon-planning/moi");
      await m.getByRole("link", { name: "Mes autres outils" }).waitFor();
      // Audit RH RHP-07 (v0.598) : une seule application salarié ; l'ancien /moi/pointer ouvre Mon espace › Pointer.
      await m.goto(BASE + "/moi/pointer");
      await m.waitForURL(/\/mon-planning\/pointer$/);
      const tabs = m.getByRole("navigation", { name: "Application salarié" });
      for (const t of ["Planning", "Pointer", "Heures", "Absences", "Documents", "Moi"])
        await tabs.getByRole("link", { name: t, exact: true }).waitFor();
      assert.equal(await tabs.getByRole("link", { name: "Messages" }).count(), 0, "plus d'onglet Messages");
      await tabs.getByRole("link", { name: "Pointer", exact: true }).click();
      await m.waitForURL(/\/mon-planning\/pointer$/);
      const spot = m.locator("[data-phone-spot]").first();
      await spot.getByText(/zone de 150 m/).waitFor();
      const button = spot.locator("[data-phone-punch] > button").first(); // pas « Effacer » de la signature
      const kind = (await button.textContent())?.trim();
      // v0.542 (RH-08) : signature au doigt avant de pointer.
      await signPad(m, "Signez pour pointer", spot);
      await button.click();
      await spot
        .locator('[data-phone-result="error"]')
        .getByText(/1,1 km de l'établissement/)
        .waitFor();
      // Sur place : accepté. Pas à moins d'une minute de l'arrivée pointée au parcours 04 (refus « moins d'une minute »),
      // ce qui arrive quand les parcours tournent en morceaux parallèles (v0.610.2).
      const wait = (state.lastPunchAt ?? 0) + 62_000 - Date.now();
      if (wait > 0) await m.waitForTimeout(wait);
      await ctx.setGeolocation({ latitude: 48.8567, longitude: 2.3523, accuracy: 12 });
      await spot.getByRole("button", { name: kind }).click();
      await spot
        .locator('[data-phone-result="ok"]')
        .getByText(new RegExp(`« ${kind} » enregistrée`))
        .waitFor();
      await shot(m, "29c-salarie-pointage-telephone");
      await ctx.close();
      // Le responsable voit le pointage « Téléphone » et la distance, jamais la position.
      await p.goto(BASE + "/pointeuse");
      await p
        .getByText(/Téléphone · à 13 m/)
        .first()
        .waitFor();
      await d.ctx.close();
    },
  );

  await step("centre de notifications : préférence, essai, historique, modèles", async () => {
    const g = await loginAs("demo.direction@altair.local");
    await g.page.waitForURL(BASE + "/");
    await g.page.goto(BASE + "/notifications/preferences");
    await g.page.waitForLoadState("networkidle");
    // v0.522 : pas de colonne SMS tant qu'aucun prestataire réel n'est branché.
    assert.equal(await g.page.getByLabel("Planning : SMS").count(), 0);
    assert.equal(await g.page.locator("#phone").count(), 0);
    const box = g.page.getByLabel("Bulletins de paie et documents : E-mail");
    assert.equal(await box.isChecked(), false);
    await box.check();
    // v0.604 (retour de Jonas : « pas de bouton sauvegarder ») : l'enregistrement immédiat se voit.
    await g.page.locator("[data-pref-saved]").first().waitFor();
    await g.page.waitForLoadState("networkidle");
    await g.page.locator('button:has-text("M\'envoyer un essai")').click();
    await g.page.getByText(/Essai envoyé : cloche/).waitFor();
    await g.page.reload();
    assert.equal(await g.page.getByLabel("Bulletins de paie et documents : E-mail").isChecked(), true);
    await shot(g.page, "73-notifications-preferences");
    await g.page.goto(BASE + "/notifications");
    await g.page.getByText("Notification d'essai").first().waitFor();
    // v0.569 : « Historique des envois » et « Modèles » retirés ; les anciennes adresses mènent aux préférences (Mon compte).
    await g.page.goto(BASE + "/notifications/modeles");
    await g.page.waitForURL(/\/notifications\/preferences$/);
    await g.ctx.close();
  });

  await step(
    "pièces de l'établissement : liste prête, dépôt d'un PDF, échéance lue, visible dans Conformité",
    async () => {
      const g = await loginAs("demo.direction@altair.local");
      await g.page.waitForURL(BASE + "/");
      await g.page.goto(BASE + "/documents");
      await g.page.waitForLoadState("networkidle");
      if (await g.page.locator("[data-testid=pieces-choose]").isVisible()) {
        await g.page.locator("[data-testid=pieces-choose] button", { hasText: "Afficher" }).click();
        await g.page.waitForLoadState("networkidle");
      }
      const slot = g.page.locator("[data-testid=pieces] li[data-slot=extincteurs]");
      await slot.waitFor();
      const { StandardFonts } = await import("pdf-lib");
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      doc.addPage().drawText("Prochaine vérification avant le 15/06/2031", { x: 40, y: 700, font, size: 12 });
      const file = path.join(mkdtempSync(path.join(tmpdir(), "altair-pieces-")), "extincteurs.pdf");
      writeFileSync(file, await doc.save());
      await slot.locator("input[type=file]").setInputFiles(file);
      await slot.getByText(/échéance le 15\/06\/2031 \(lue dans le document, à vérifier\)/).waitFor();
      await shot(g.page, "73-pieces-etablissement");
      await g.page.reload();
      await g.page
        .locator("[data-testid=pieces] li[data-slot=extincteurs][data-state=fourni]")
        .getByText("Échéance le 15/06/2031")
        .waitFor();
      await g.page.goto(BASE + "/conformite");
      await g.page
        .locator("[data-testid=pieces-summary]")
        .first()
        .getByText(/Pièces de l'établissement : [1-9]\d* \/ \d+ fournies/)
        .waitFor();
      await g.ctx.close();
    },
  );

  await step(
    "équipe : recrutement jusqu'à l'embauche, intégration, formations, entretiens, compétences ; flux entre sociétés ; accueil par fonction",
    async () => {
      const { ctx, page: p } = await loginAs("demo.direction@altair.local");
      await p.waitForURL(BASE + "/");
      await p.goto(BASE + "/equipe/recrutement");
      await p.getByRole("heading", { name: "Recrutement" }).waitFor();
      await p.getByLabel("Prénom").fill("Candide");
      await p.getByLabel("Nom", { exact: true }).fill("Essai");
      await p.getByRole("button", { name: "Ajouter", exact: true }).click();
      const row = p.locator("tr[data-candidate]", { hasText: "Candide Essai" });
      await row.waitFor();
      await row.getByText("Suivre").click();
      await row.getByLabel("Équipe").fill("Salle");
      await row.getByRole("button", { name: "Embaucher" }).click();
      await p.waitForURL(/\/equipe\/[0-9a-f-]{36}\?embauche=\d+/);
      await p
        .locator("[data-hired]")
        .getByText(/Fiche salarié créée et parcours d'intégration démarré/)
        .waitFor();
      await shot(p, "90-embauche");
      await p.goto(BASE + "/equipe/integration");
      await p.locator("[data-onboarding]", { hasText: "Candide Essai" }).first().waitFor();
      await shot(p, "91-integration");
      for (const [url, title] of [
        ["/equipe/formations", "Formations"],
        ["/equipe/entretiens", "Entretiens"],
        ["/equipe/competences", "Compétences"],
        ["/groupe/flux", "Flux entre sociétés"],
      ]) {
        await p.goto(BASE + url);
        await p.getByRole("heading", { name: title, exact: true }).waitFor();
        assert.ok(!(await p.content()).includes("Application error"), url);
      }
      await p.goto(BASE + "/tableau-de-bord");
      await p.locator("[data-preset=finance]").getByRole("button", { name: "Utiliser" }).click();
      await p.locator("[data-preset=finance]").getByRole("button", { name: "Appliqué" }).waitFor();
      await p.goto(BASE + "/");
      await p.locator("[data-dashboard-layout=finance]").waitFor();
      assert.ok(
        !(await p.locator('[data-tile="reservations"]').count()),
        "la fonction Finance masque les réservations",
      );
      await shot(p, "92-accueil-finance");
      await p.goto(BASE + "/tableau-de-bord");
      await p.getByRole("button", { name: "Revenir à l'affichage par défaut" }).click();
      // Attendre l'enregistrement avant de quitter la page (sinon l'accueil peut encore lire l'ancienne disposition).
      await p.locator("[data-preset=finance]").getByRole("button", { name: "Utiliser" }).waitFor();
      await p.goto(BASE + "/");
      await p.locator("[data-dashboard-layout=direction]").waitFor();
      await ctx.close();
    },
  );

  await step("registres, calendrier fiscal, qualité des plats et liste d'attente (v0.162)", async () => {
    const g = await loginAs("demo.direction@altair.local");
    await g.page.waitForURL(BASE + "/");
    await g.page.goto(BASE + "/conformite/registres?r=exercice_incendie");
    await g.page.fill("#r-p", "12");
    await g.page.fill("#r-d", "5");
    await g.page.getByRole("button", { name: "Enregistrer" }).click();
    await g.page.getByText(/Prochaine échéance : \d{2}\/\d{2}\/\d{4}/).waitFor();
    await g.page.locator("[data-testid=register-table] tbody tr").first().getByText("12 participants").waitFor();
    await g.page.goto(BASE + "/conformite/registres?r=immobilisations");
    await g.page.locator("[data-testid=asset-totals]").waitFor();
    await g.page.goto(BASE + "/conformite/calendrier");
    await g.page.locator("[data-testid=retention]").waitFor();
    const ics = await g.page.request.get(BASE + "/conformite/calendrier/ics");
    assert.equal(ics.status(), 200);
    assert.ok((await ics.text()).startsWith("BEGIN:VCALENDAR"));
    await shot(g.page, "74-calendrier-fiscal");
    // Une fiche technique au moins (la démonstration de base peut ne pas en avoir à ce stade du parcours).
    const sql = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await sql.connect();
    try {
      await sql.query(`INSERT INTO recipes (organization_id, name, course, created_by)
        SELECT m.organization_id, 'Plat contrôle e2e', 'plat', u.id FROM users u JOIN memberships m ON m.user_id = u.id JOIN organizations o ON o.id = m.organization_id
        WHERE u.email = 'demo.direction@altair.local' AND o.is_demo ON CONFLICT DO NOTHING`);
    } finally {
      await sql.end();
    }
    await g.page.goto(BASE + "/haccp/qualite");
    const dish = await g.page.locator("#q-r option").nth(1).getAttribute("value");
    await g.page.selectOption("#q-r", dish);
    await g.page.fill("#q-w", "300");
    await g.page.getByRole("button", { name: "Enregistrer le contrôle" }).click();
    await g.page.getByText(/ : (conforme|NON CONFORME) · /).waitFor();
    await g.page.locator("[data-testid=dish-stats]").waitFor();
    await g.page.goto(BASE + "/reservations/attente");
    await g.page.fill("#w-name", "Client Attente E2E");
    await g.page.fill("#w-phone", "0600000000");
    await g.page.getByRole("button", { name: "Inscrire", exact: true }).click();
    await g.page.locator("li[data-waitlist='Client Attente E2E']").waitFor();
    await shot(g.page, "75-liste-attente");
    await g.ctx.close();
  });

  await step("mobile : navigation repliable", async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const p = await ctx.newPage();
    await p.goto(BASE + "/login");
    await p.fill("#email", "demo.direction@altair.local");
    await p.fill("#password", PW);
    await p.click("button[type=submit]");
    await p.waitForURL(BASE + "/");
    const scrollW = await p.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(scrollW <= 392, `défilement horizontal : ${scrollW}px`);
    await shot(p, "09-mobile");
    await ctx.close();
  });

  await step(
    "iPad (Safari se présente comme un Mac) : chaque application des stores se connecte et ouvre son module, jamais une page d'erreur (refus Apple 2.1(a) du 16/12/2026)",
    async () => {
      for (const [code, start, ready] of [
        ["commande", "/achats/accueil", "[data-purchasing-home]"],
        ["haccp", "/haccp", "main"],
        ["planning", "/planning", "main"],
        ["pointeuse", "/pointeuse", "main"],
        ["marketing", "/marketing-aujourdhui", "main"], // v0.634 : la MARKETING s'ouvre sur Aujourd'hui
      ]) {
        const ctx = await browser.newContext({
          viewport: { width: 820, height: 1180 },
          hasTouch: true,
          locale: "fr-FR",
          userAgent: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) AltairApp/${code}`,
        });
        const p = await ctx.newPage();
        const errors = [];
        p.on("response", (r) => {
          if (r.status() >= 500) errors.push(`${r.status()} ${new URL(r.url()).pathname}`);
        });
        await p.goto(BASE + "/login");
        await p.fill("#email", "demo.direction@altair.local");
        await p.fill("#password", PW);
        await p.click("button[type=submit]");
        await p.waitForURL((u) => u.pathname === start, { timeout: 20000 });
        await p.locator(ready).first().waitFor();
        const home = await p.goto(BASE + "/");
        assert.equal(new URL(p.url()).pathname, start, `${code} : « / » doit ouvrir ${start}`);
        assert.ok(home && home.status() < 400, `${code} : « / » répond ${home?.status()}`);
        const away = await p.goto(BASE + (code === "commande" ? "/haccp" : "/achats/accueil"));
        assert.equal(new URL(p.url()).pathname, "/hors-application", `${code} : page d'un autre module`);
        assert.ok(away && away.status() < 400, `${code} : /hors-application répond ${away?.status()}`);
        assert.deepEqual(errors, [], `${code} : réponses en erreur`);
        await ctx.close();
      }
    },
  );

  await step(
    "téléphone 320 px : accueil Achats sans débordement (audit ACHATS-002), Mes fichiers sans débordement",
    async () => {
      const ctx = await browser.newContext({
        viewport: { width: 320, height: 720 },
        userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AltairApp/commande",
      });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      // Après la connexion, l'application arrive sur son module (jamais « / » : 500 « Internal Server Error », écran blanc
      // refusé par Apple le 16/12/2026).
      await p.waitForURL((u) => u.pathname === "/achats/accueil");
      await p.locator("[data-purchasing-home]").waitFor();
      const w = await p.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(w <= 320, `accueil Achats : défilement horizontal ${w}px`);
      const tabs = p.locator('nav[aria-label="Module Achats"] a span');
      for (const el of await tabs.all())
        assert.ok(
          await el.evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
          `libellé coupé : ${await el.textContent()}`,
        );
      await shot(p, "09b-achats-320");
      await ctx.close();
      const m = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const q = await m.newPage();
      await q.goto(BASE + "/login");
      await q.fill("#email", "demo.direction@altair.local");
      await q.fill("#password", PW);
      await q.click("button[type=submit]");
      await q.waitForURL((u) => !u.pathname.startsWith("/login"));
      await q.goto(BASE + "/mes-fichiers");
      await q.locator("[data-files-upload]").waitFor();
      const fw = await q.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(fw <= 390, `Mes fichiers : défilement horizontal ${fw}px`);
      await shot(q, "09c-mes-fichiers-telephone");
      await m.close();
    },
  );

  await step(
    "Mercuriales › Importer : fournisseur reconnu tout seul par le nom du fichier, même aperçu, tout décocher",
    async () => {
      const g = await loginAs("demo.direction@altair.local");
      await g.page.waitForURL((u) => !u.pathname.startsWith("/login"));
      await g.page.goto(BASE + "/achats/mercuriales");
      await g.page.locator("[data-mercuriale-import]").click();
      await g.page.waitForURL(/\/achats\/mercuriales\/importer/);
      assert.equal(await g.page.locator("#t-supplier").inputValue(), "");
      await g.page.setInputFiles("#t-file", {
        name: "tarifs grossiste fictif demo.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("Désignation;Prix HT\nProduit import E2E;4,20\n"),
      });
      await g.page.locator("[data-price-recognized]").getByText("Grossiste fictif").waitFor();
      await g.page.locator("[data-price-apply]").waitFor();
      await g.page.locator("[data-price-uncheck-all]").click();
      assert.equal(await g.page.locator("[data-price-apply]").isDisabled(), true, "rien de coché");
      await g.page.locator("[data-price-check-all]").getByRole("button", { name: "Tout cocher" }).click();
      assert.equal(await g.page.locator("[data-price-apply]").isDisabled(), false);
      await g.ctx.close();
    },
  );
}

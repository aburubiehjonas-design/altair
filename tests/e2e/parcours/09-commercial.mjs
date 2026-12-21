import { devices } from "playwright";
import assert from "node:assert/strict";
import { BASE, PW, acceptNextConfirm } from "../lib.mjs";

/** Parcours e2e › Commercial : devis, prospects, investissements, automatisations, réputation, Google, documents. Lancé par tests/e2e/smoke.mjs. */
export default async function parcours({ browser, step, shot, loginAs }) {
  await step("devis sur téléphone : création en TTC, envoi, accord en ligne du client, acompte reçu", async () => {
    const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
    const p = await ctx.newPage();
    await p.goto(BASE + "/login");
    await p.fill("#email", "demo.direction@altair.local");
    await p.fill("#password", PW);
    await p.click("button[type=submit]");
    await p.waitForURL(BASE + "/");
    await p.goto(BASE + "/devis");
    await p
      .getByText(/Repas de fin d'année \(démo\)/)
      .first()
      .waitFor();
    await p.goto(BASE + "/devis/nouveau");
    await p.fill("#q-title", "Anniversaire E2E");
    await p.fill("#q-guests", "20");
    await p.fill("#q-cname", "Client Devis E2E");
    await p.fill("#q-cmail", "client.devis.e2e@example.com");
    await p.fill("#l-0-qty", "20");
    await p.fill("#l-0-price", "45,00");
    await p.getByRole("button", { name: "+ Forfait vins / apéritif" }).click();
    await p.fill("#l-1-price", "12,50");
    // 20 × 45 + 20 × 12,50 = 1 150,00 TTC
    await p.locator("[data-quote-total='1150.00']").waitFor();
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
    await shot(p, "36-devis-telephone");
    await p.getByRole("button", { name: "Créer le devis" }).click();
    await p.waitForURL(/\/devis\/[0-9a-f-]{36}$/);
    await p.getByText("Brouillon", { exact: true }).waitFor();
    const send = p.getByRole("button", { name: /Envoyer au client par e-mail|Marquer envoyé et obtenir le lien/ });
    await send.click();
    const link = await p.getByLabel("Lien à copier").inputValue();
    assert.match(link, /\/devis-client#jeton=/);
    const pub = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
    const c = await pub.newPage();
    await c.goto(link.replace(/^https?:\/\/[^/]+/, BASE));
    await c.getByRole("heading", { name: "Anniversaire E2E" }).waitFor();
    await c
      .getByText(/1.150,00.€/)
      .first()
      .waitFor();
    await c.fill("#ans-name", "Client Devis E2E");
    await c.check("input[name=consent]");
    await c.getByRole("button", { name: "Accepter le devis" }).click();
    await c.getByText(/Votre accord est enregistré/).waitFor();
    await shot(c, "37-devis-client-accepte");
    await pub.close();
    await p.reload();
    await p.getByText(/Accepté en ligne par Client Devis E2E/).waitFor();
    await p.getByRole("button", { name: /Acompte de 345,00.€ reçu/ }).click();
    await p.getByText("Acompte noté reçu.").waitFor();
    await ctx.close();
    const ro = await loginAs("demo.lecture@altair.local");
    await ro.page.waitForURL(BASE + "/");
    await ro.page.goto(BASE + "/devis?f=tous");
    await ro.page.getByText("Anniversaire E2E").first().waitFor();
    assert.equal(
      await ro.page.getByRole("link", { name: /Nouveau devis/ }).count(),
      0,
      "lecture seule : pas de création",
    );
    await ro.ctx.close();
  });

  await step("commercial sur téléphone : demande notée, appel, relance, devis créé depuis la demande", async () => {
    const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
    const p = await ctx.newPage();
    await p.goto(BASE + "/login");
    await p.fill("#email", "demo.direction@altair.local");
    await p.fill("#password", PW);
    await p.click("button[type=submit]");
    await p.waitForURL(BASE + "/");
    await p.goto(BASE + "/commercial");
    await p
      .getByText(/Anniversaire 40 ans \(démo\)/)
      .first()
      .waitFor();
    await p
      .getByText(/Relance en retard/)
      .first()
      .waitFor();
    await p.getByRole("link", { name: /^À relancer/ }).click();
    await p
      .getByText(/Anniversaire 40 ans \(démo\)/)
      .first()
      .waitFor();
    let overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
    await shot(p, "52-commercial-liste");
    await p.goto(BASE + "/commercial?vue=colonnes&f=tous");
    await p.locator("[data-kanban]").getByRole("region", { name: "Nouvelle demande" }).waitFor();
    overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, `colonnes : pas de défilement de la page (${overflow} px)`);
    await p.goto(BASE + "/commercial/nouveau");
    await p.fill("#l-title", "Séminaire E2E");
    await p.selectOption("#l-kind", "seminaire");
    await p.fill("#l-guests", "25");
    await p.fill("#l-budget", "1 800");
    await p.fill("#l-contact", "Contact Commercial E2E");
    await p.fill("#l-email", "commercial.e2e@example.com");
    await p.getByRole("button", { name: "Enregistrer la demande" }).click();
    await p.waitForURL(/\/commercial\/[0-9a-f-]{36}$/);
    await p.getByText("Nouvelle demande", { exact: true }).filter({ visible: true }).first().waitFor();
    await p.fill("#act-text", "Appel : veut un devis avec forfait boissons.");
    await p.getByRole("button", { name: "Ajouter", exact: true }).click();
    await p.getByText("Ajouté à l'historique.").waitFor();
    await p.reload();
    await p.getByText("Contacté", { exact: true }).first().waitFor();
    overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
    await shot(p, "53-commercial-demande");
    await p.getByRole("link", { name: "Créer le devis" }).click();
    await p.waitForURL(/\/devis\/nouveau/);
    assert.equal(await p.inputValue("#q-title"), "Séminaire E2E");
    assert.equal(await p.inputValue("#q-cname"), "Contact Commercial E2E");
    await p.fill("#l-0-price", "40,00");
    await p.getByRole("button", { name: "Créer le devis" }).click();
    await p.waitForURL(/\/devis\/[0-9a-f-]{36}$/);
    await p.getByRole("link", { name: "Voir la demande commerciale" }).click();
    await p.waitForURL(/\/commercial\/[0-9a-f-]{36}$/);
    await p
      .getByText(/1.000,00.€/)
      .first()
      .waitFor();
    await ctx.close();
    const ro = await loginAs("demo.lecture@altair.local");
    await ro.page.waitForURL(BASE + "/");
    await ro.page.goto(BASE + "/commercial?f=tous");
    await ro.page.getByText("Séminaire E2E").first().waitFor();
    assert.equal(
      await ro.page.getByRole("link", { name: /^Nouvelle demande/ }).count(),
      0,
      "lecture seule : pas de création",
    );
    await ro.ctx.close();
  });

  await step(
    "investissements sur téléphone : simulation de rachat calculée en direct, variante, lecture interdite au gérant",
    async () => {
      const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(BASE + "/");
      await p.goto(BASE + "/investissements");
      await p
        .getByText(/Rachat d'un bistrot voisin \(démo\)/)
        .first()
        .waitFor();
      await p.goto(BASE + "/investissements/nouveau");
      await p.waitForLoadState("networkidle");
      await p.selectOption("#s-est", { index: 1 });
      await p
        .locator("[data-baseline]")
        .getByText(/Dans ALTAIR, du/)
        .waitFor();
      await p.selectOption("#s-est", "");
      await p.fill("#s-name", "Rachat E2E");
      await p.fill("#s-price", "300 000");
      await p.fill("#s-fees", "25 000");
      await p.fill("#s-works", "40 000");
      await p.fill("#s-workingCapital", "15 000");
      await p.fill("#s-equity", "80 000");
      await p.fill("#s-loanRatePct", "4,5");
      await p.fill("#s-loanYears", "7");
      await p.fill("#s-ebe", "120 000");
      await p.fill("#s-adjustments", "10 000");
      await p.fill("#s-ownerPay", "40 000");
      await p.fill("#s-maintenanceCapex", "5 000");
      // 300 000 € sur 7 ans à 4,5 % : 4 170,05 € par mois ; (130 000 − 45 000) / 50 040,60 = 1,70
      await p.locator("[data-sim-monthly='4170.05']").waitFor();
      await p.locator("[data-sim-dscr='1.70']").waitFor();
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
      await shot(p, "54-investissement-saisie");
      await p.getByRole("button", { name: "Enregistrer la simulation" }).click();
      await p.waitForURL(/\/investissements\/[0-9a-f-]{36}$/);
      await p.getByText(/Confortable : couverture de 1,70/).waitFor();
      await p.getByText("Tableau d'amortissement").waitFor();
      await shot(p, "55-investissement-resultat");
      await p.getByRole("button", { name: "Créer une variante" }).click();
      await p.waitForURL(/\/investissements\/[0-9a-f-]{36}\/modifier$/);
      assert.equal(await p.inputValue("#s-name"), "Rachat E2E (variante)");
      assert.equal(await p.inputValue("#s-loanRatePct"), "4,5");
      await ctx.close();
      const g = await loginAs("demo.gerant@altair.local");
      await g.page.waitForURL(BASE + "/");
      await g.page.goto(BASE + "/investissements");
      assert.equal(
        await g.page.getByText(/Rachat d'un bistrot voisin/).count(),
        0,
        "gérant : pas d'accès aux simulations",
      );
      await g.ctx.close();
    },
  );

  await step(
    "automatisations sur téléphone : règle créée, aperçu, arrêt d'urgence puis reprise ; lecture seule refusée",
    async () => {
      const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(BASE + "/");
      await p.goto(BASE + "/automatisations");
      await p
        .getByText(/Ruptures et produits sous le minimum \(démo\)/)
        .first()
        .waitFor();
      await p.fill("#new-name", "Relances E2E");
      assert.equal(
        await p.locator('#new-trigger optgroup[label^="Événements"] option[value=devis_accepte]').count(),
        1,
        "déclencheur sur événement proposé",
      );
      await p.selectOption("#new-trigger", "relance");
      await p.getByRole("button", { name: "Créer la règle" }).click();
      await p.getByText(/Règle créée/).waitFor();
      const card = p.locator("[data-rule='Relances E2E']");
      await card.waitFor();
      await card.getByRole("button", { name: "Voir ce qu'elle signalerait" }).click();
      await card.getByText(/Anniversaire 40 ans \(démo\)/).waitFor();
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
      await shot(p, "56-automatisations");
      acceptNextConfirm(p);
      await p.fill("#stop-reason", "Test de l'arrêt d'urgence");
      await p.getByRole("button", { name: "Tout arrêter maintenant" }).click();
      await p.getByText(/Arrêt d'urgence actif : aucune automatisation ne tourne/).waitFor();
      await p.getByRole("button", { name: "Relancer les automatisations" }).click();
      await p.getByRole("button", { name: "Tout arrêter maintenant" }).waitFor();
      await ctx.close();
      const ro = await loginAs("demo.lecture@altair.local");
      await ro.page.waitForURL(BASE + "/");
      await ro.page.goto(BASE + "/automatisations");
      assert.equal(
        await ro.page.getByText(/Ruptures et produits sous le minimum/).count(),
        0,
        "lecture seule : pas d'accès aux automatisations",
      );
      await ro.ctx.close();
    },
  );

  await step(
    "réputation sur téléphone : note moyenne, avis négatif en alerte, réponse préparée, QR code ; lecture seule",
    async () => {
      const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(BASE + "/");
      await p.goto(BASE + "/alertes");
      await p
        .getByText(/Avis 2 ★ sans réponse \(Nadia B\. \(démo\)\)/)
        .first()
        .waitFor();
      await p.goto(BASE + "/reputation");
      // (5 + 4 + 2 + 5 + 3) / 5 = 3,8
      await p.locator("[data-figure='reviews.average']", { hasText: "3,8" }).waitFor();
      // v0.287 : plus de saisie ni d'import manuel d'avis (demande du porteur), les avis viennent de Google.
      assert.equal(await p.locator("#rv-author").count(), 0, "pas de saisie manuelle d'avis");
      // v0.303 : 20 avis par page ; 5 avis de démonstration → une seule page, sans boutons Précédent/Suivant.
      await p.locator("[data-reviews-range]", { hasText: "Avis 1 à 5 sur 5" }).waitFor();
      assert.equal(await p.locator("[data-pager]").count(), 0, "pas de pagination pour 5 avis");
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
      await shot(p, "57-reputation");
      // Thèmes : l'avis de Nadia (service, plats) remonte en négatif.
      await p.locator("[data-themes] [data-theme='service']", { hasText: "négatif" }).waitFor();
      await p.locator("[data-themes] [data-theme='service']").click();
      await p.locator("[data-theme-filter='service']").waitFor();
      await p.locator("[data-review='Claire M. (démo)']").waitFor();
      assert.equal(await p.locator("[data-review='Tom (démo)']").count(), 0, "filtre par thème");
      await p.locator("[data-review='Nadia B. (démo)']").click();
      await p.waitForURL(/\/reputation\/[0-9a-f-]{36}$/);
      assert.match(
        await p.inputValue("#reply"),
        /^Bonjour Nadia,[\s\S]*désolés[\s\S]*vos remarques sur le service et les plats[\s\S]*L'équipe de la Brasserie \(démo\)$/,
      );
      await p.getByRole("button", { name: "J'ai publié cette réponse" }).click();
      await p.getByText("Réponse enregistrée comme publiée.").waitFor();
      await p.goto(BASE + "/reputation/lien");
      await p.getByRole("img", { name: "QR code vers la page d'avis" }).waitFor();
      // v0.292 : carte d'avis à imprimer, modifiée par message, puis PDF.
      await p.getByRole("img", { name: "Recto de la carte d'avis" }).waitFor();
      await p.fill("#card-msg", "fond noir et téléphone : 01 23 45 67 89");
      await p.locator("[data-card-chat]").getByRole("button", { name: "Envoyer" }).click();
      await p
        .locator("[data-card-chat]")
        .getByText(/Fond : noir\. Téléphone : 01 23 45 67 89\./)
        .waitFor();
      await p.locator("[data-card-chat]").getByText("Chaque changement est enregistré.").waitFor();
      const pdf = await p.request.get(BASE + (await p.locator("[data-card-pdf]").getAttribute("href")));
      assert.equal(pdf.status(), 200);
      assert.equal(pdf.headers()["content-type"], "application/pdf");
      // v0.293 : Ma fiche Google, avis du mois et compteur affichés. v0.715 : fiche non reliée = pas de rangée de
      // chiffres Google vides (« Donnée manquante »), seulement l'encadré qui invite à la relier.
      await p.goto(BASE + "/reputation/fiche");
      await p.locator("[data-fiche-waiting]").waitFor();
      assert.equal(
        await p.locator("[data-figure='google.fiche.views']").count(),
        0,
        "pas de chiffres Google sans fiche reliée",
      );
      await p.locator("[data-fiche-month] [data-value]").waitFor();
      await p.locator("[data-fiche-counter]").waitFor();
      const ficheOverflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(ficheOverflow <= 1, `Ma fiche : pas de défilement horizontal (${ficheOverflow} px)`);
      await shot(p, "57a-ma-fiche-google");
      await ctx.close();
      const ro = await loginAs("demo.lecture@altair.local");
      await ro.page.waitForURL(BASE + "/");
      await ro.page.goto(BASE + "/reputation");
      await ro.page.locator("[data-review='Nadia B. (démo)']").first().waitFor();
      await ro.ctx.close();
    },
  );

  await step(
    "actualités Google : bandeau honnête (démonstration), brouillon à valider, éditeur, publication désactivée avec la raison",
    async () => {
      const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(BASE + "/");
      await p.goto(BASE + "/reputation/actualites");
      await p
        .locator("[data-gpost-access]", { hasText: "Démonstration : rien n'est publié sur Google." })
        .first()
        .waitFor();
      const card = p.locator("[data-gpost-to-approve] [data-gpost-status='brouillon']").first();
      await card.getByText(/Merci à nos clients/).waitFor();
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
      await shot(p, "57b-actualites-google");
      await card.getByRole("link").first().click();
      await p.waitForURL(/\/reputation\/actualites\/[0-9a-f-]{36}$/);
      await p.locator("[data-summary-count]", { hasText: "/ 1500 caractères" }).waitFor();
      const publishNow = p.getByRole("button", { name: "Publier maintenant" });
      assert.equal(await publishNow.isDisabled(), true, "publication impossible en démonstration : bouton désactivé");
      await p.getByRole("button", { name: "Valider", exact: true }).click();
      // Après validation, le bouton « Valider » disparaît (statut « Planifiée ») : on vérifie le nouvel état.
      await p.getByText("Planifiée", { exact: true }).first().waitFor();
      assert.equal(
        await p.getByRole("button", { name: "Valider", exact: true }).count(),
        0,
        "plus de bouton Valider une fois planifiée",
      );
      await p.goto(BASE + "/reputation/actualites/reglages");
      await p
        .locator("[data-gpost-autopublish]", {
          hasText: "Organisation de démonstration : aucune publication sur Google.",
        })
        .waitFor();
      await ctx.close();
    },
  );

  await step(
    "documents sur téléphone : ajout avec photo ou PDF, échéance dans les alertes, renouvellement",
    async () => {
      const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(BASE + "/");
      await p.goto(BASE + "/documents");
      await p
        .getByText(/Nettoyage de la hotte \(démo\)/)
        .first()
        .waitFor();
      await p
        .getByText(/Échue depuis 5 jours/)
        .first()
        .waitFor();
      await shot(p, "38-documents-telephone");
      await p.goto(BASE + "/documents/nouveau");
      await p.selectOption("#d-cat", "controle");
      await p.fill("#d-title", "Contrôle électrique E2E");
      const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
      await p.fill("#d-exp", soon);
      await p.setInputFiles("#d-file", {
        name: "controle-e2e.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF-1.4\n% e2e\n"),
      });
      await p.getByRole("button", { name: "Enregistrer le document" }).click();
      await p.waitForURL(/\/documents\/[0-9a-f-]{36}\?ok=1$/);
      await p.getByText(/Échéance dans (9|10) jours/).waitFor();
      await p.getByRole("link", { name: /Ouvrir controle-e2e.pdf/ }).waitFor();
      await p.goto(BASE + "/alertes");
      await p.getByText(/Contrôle électrique E2E : échéance dans/).waitFor();
      await p.getByText(/Nettoyage de la hotte \(démo\) : échue depuis 5 jours/).waitFor();
      await p.getByText(/Contrôle électrique E2E : échéance dans/).click();
      const next = new Date(Date.now() + 375 * 86_400_000).toISOString().slice(0, 10);
      await p.fill("#r-exp", next);
      await p.getByRole("button", { name: "Renouveler" }).click();
      await p.waitForURL(/renouvele=1$/);
      await p.getByText("Versions précédentes").waitFor();
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
      await ctx.close();
    },
  );
}

import { devices } from "playwright";
import assert from "node:assert/strict";
import { BASE, PW, acceptNextConfirm } from "../lib.mjs";

/** Parcours e2e › Rapports et marketing : rapports, campagnes, fidélité, référencement, menus, assistant, thème. Lancé par tests/e2e/smoke.mjs. */
export default async function parcours({ browser, step, shot, loginAs, owner }) {
  await step("rapports : rapport de gestion, PDF, export Excel, envoi automatique", async () => {
    const ctx = await browser.newContext({ locale: "fr-FR", viewport: { width: 1280, height: 900 } });
    const p = await ctx.newPage();
    await p.goto(BASE + "/login");
    await p.fill("#email", "demo.direction@altair.local");
    await p.fill("#password", PW);
    await p.click("button[type=submit]");
    await p.waitForURL(BASE + "/");
    await p.goto(BASE + "/rapports?p=mois");
    await p.locator("[data-report-label]").waitFor();
    assert.ok((await p.locator("[data-report-section]").count()) >= 1, "au moins une section");
    await shot(p, "39-rapports");
    const pdfHref = await p.getByRole("link", { name: "Voir le PDF" }).getAttribute("href");
    const pdf = await p.request.get(BASE + pdfHref);
    assert.equal(pdf.headers()["content-type"], "application/pdf");
    assert.equal((await pdf.body()).subarray(0, 5).toString(), "%PDF-");
    const xlsxHref = await p.getByRole("link", { name: "Ventes (lignes) au format Excel" }).getAttribute("href");
    const xlsx = await p.request.get(BASE + xlsxHref);
    assert.equal(xlsx.headers()["content-type"], "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    assert.equal((await xlsx.body()).subarray(0, 2).toString(), "PK", "classeur .xlsx (archive zip)");
    const csvHref = await p.getByRole("link", { name: "Ventes (lignes) au format CSV" }).getAttribute("href");
    const csv = await p.request.get(BASE + csvHref);
    assert.match(csv.headers()["content-type"], /text\/csv/);
    assert.ok((await csv.text()).replace(/^\uFEFF/, "").startsWith("Date;Établissement;Ticket"), "en-têtes CSV");
    await p.selectOption("#sc-f", "weekly");
    await p.fill("#sc-r", "rapport.e2e@example.com");
    await p.getByRole("button", { name: "Programmer l'envoi" }).click();
    await p.getByText("Envoi automatique enregistré.").waitFor();
    await p.locator("[data-schedule]", { hasText: "rapport.e2e@example.com" }).waitFor();
    acceptNextConfirm(p);
    await p
      .locator("[data-schedule]", { hasText: "rapport.e2e@example.com" })
      .getByRole("button", { name: "Supprimer" })
      .click();
    await p.locator("[data-schedule]", { hasText: "rapport.e2e@example.com" }).waitFor({ state: "detached" });
    await ctx.close();
    const g = await loginAs("demo.gerant@altair.local");
    await g.page.waitForURL(BASE + "/");
    const r = await g.page.request.get(BASE + "/rapports/export/banque");
    assert.equal(r.status(), 403, "gérant : pas d'export bancaire");
    await g.page.goto(BASE + "/rapports");
    await g.page.locator("[data-report-label]").waitFor();
    assert.equal(
      await g.page.getByRole("button", { name: "Programmer l'envoi" }).count(),
      0,
      "gérant : pas d'envoi automatique",
    );
    await g.ctx.close();
  });

  await step("marketing : campagne aux clients d'accord, aperçu, envoi bloqué en démo, désabonnement", async () => {
    const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
    const p = await ctx.newPage();
    await p.goto(BASE + "/login");
    await p.fill("#email", "demo.direction@altair.local");
    await p.fill("#password", PW);
    await p.click("button[type=submit]");
    await p.waitForURL(BASE + "/");
    await p.goto(BASE + "/marketing/nouvelle");
    assert.ok(
      Number((await p.locator('[data-segment-count="accord"]').innerText()).replace(/\D/g, "")) >= 1,
      "au moins un client d'accord",
    );
    await p.fill("#m-title", "Soirée jazz E2E");
    await p.locator('input[name=segment][value="accord"]').check();
    await p.fill("#m-subject", "{prénom}, soirée jazz jeudi");
    await p.fill("#m-body", "Bonjour {prénom},\n\nSoirée jazz jeudi à 20 h. Réservez vite !");
    await shot(p, "40-marketing-nouvelle");
    await p.getByRole("button", { name: "Enregistrer et relire" }).click();
    await p.waitForURL(/\/marketing\/[0-9a-f-]{36}$/);
    await p.locator("[data-preview]", { hasText: "Bonjour Camille," }).waitFor();
    await p.locator("[data-preview]", { hasText: "Pour ne plus en recevoir" }).waitFor();
    await p.getByText("Organisation de démonstration : aucun e-mail n'est envoyé à des clients.").waitFor();
    acceptNextConfirm(p);
    await p.getByRole("button", { name: /^Envoyer à \d+ client/ }).click();
    await p
      .getByRole("alert")
      .filter({ hasText: /démonstration/ })
      .last()
      .waitFor();
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
    await p.goto(BASE + "/marketing");
    await p.locator("[data-campaign]", { hasText: "Carte d'hiver (démo)" }).waitFor();
    await p.locator("[data-campaign]", { hasText: "Soirée jazz E2E" }).waitFor();
    await ctx.close();
    const pub = await browser.newPage();
    await pub.goto(BASE + "/desabonnement#jeton=inconnu");
    await pub.getByText(/lien de désabonnement n.est pas valable/).waitFor();
    await pub.close();
  });

  await step(
    "fidélité et analyse : programme lancé, membres comptés sur les réservations honorées, récompense remise, analyse de la clientèle",
    async () => {
      const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(BASE + "/");
      await p.goto(BASE + "/clients/fidelite");
      await p.fill("#l-n", "2");
      await p.fill("#l-r", "Café offert E2E");
      await p.fill("#l-d", "2020-01-01");
      await p.getByRole("button", { name: /Lancer le programme|Enregistrer la règle/ }).click();
      await p.getByText("Programme de fidélité enregistré.").waitFor();
      await p.reload();
      const members = Number((await p.locator('[data-loyalty-total="Membres"]').innerText()).replace(/\D/g, ""));
      assert.ok(members >= 1, `au moins un membre (${members})`);
      await shot(p, "42-fidelite");
      const give = p.getByRole("button", { name: "Remettre" }).first();
      if (await give.count()) {
        acceptNextConfirm(p);
        await give.click();
        // La ligne se met à jour (le bouton disparaît quand il n'y a plus de récompense) : on vérifie le compteur des remises.
        await p.waitForFunction(
          () =>
            Number(
              document.querySelector('[data-loyalty-total="Remises en 30 jours"]')?.textContent?.replace(/\D/g, "") ??
                0,
            ) >= 1,
          null,
          { timeout: 15000 },
        );
      }
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
      await p.goto(BASE + "/marketing/nouvelle");
      await p.locator('[data-segment-count="recompense"]').waitFor();
      await p.locator("#m-sms").waitFor();
      await p.goto(BASE + "/marketing");
      const sugg = p.locator("[data-suggestion]").first();
      if (await sugg.count()) {
        await sugg.click();
        await p.waitForURL(/\/marketing\/nouvelle\?modele=/);
        assert.ok((await p.inputValue("#m-title")).length > 2, "modèle pré-rempli");
        assert.ok((await p.inputValue("#m-sms")).includes("{prénom}"), "version SMS pré-remplie");
      }
      await p.goto(BASE + "/clients/analyse");
      await p.locator('[data-figure="clients.active"] [data-value]').waitFor();
      await p.locator("[data-monthly] tbody tr").nth(11).waitFor();
      await shot(p, "43-clients-analyse");
      const overflow2 = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow2 <= 1, `analyse : pas de défilement horizontal (${overflow2} px)`);
      await ctx.close();
    },
  );

  await step(
    "référencement : fiche reprise des données, balisage schema.org, annuaire vérifié puis à corriger",
    async () => {
      const p = owner.page;
      await p.goto(BASE + "/referencement");
      await p.locator('[data-figure="seo.score"] [data-value]').waitFor();
      await p.fill("#s-cui", "française, brasserie");
      await p.fill("#s-phone", "01 23 45 67 89");
      await p.getByRole("button", { name: "Enregistrer la fiche" }).click();
      await p.getByText(/Fiche enregistrée/).waitFor();
      await p.reload();
      assert.match(await p.locator("[data-jsonld]").inputValue(), /"@type": "Restaurant"/);
      await p
        .locator('[data-directory="google"]')
        .getByRole("button", { name: /Inscrit et à jour|Corrigé/ })
        .click();
      await p.locator('[data-directory="google"]').getByText("Inscrit", { exact: true }).waitFor();
      await p.fill("#s-phone", "01 98 76 54 32");
      await p.getByRole("button", { name: "Enregistrer la fiche" }).click();
      await p.getByText(/Fiche enregistrée/).waitFor();
      await p.reload();
      await p.locator('[data-directory="google"]').getByText("Fiche à mettre à jour", { exact: true }).waitFor();
      // Catalogue paginé : page 2, filtre par catégorie.
      await p.locator("[data-pagination]").getByRole("link", { name: "2", exact: true }).click();
      await p.waitForURL(/[?&]p=2/);
      await p.locator('[data-pagination] [aria-current="page"]', { hasText: "2" }).waitFor();
      assert.equal(await p.locator('[data-directory="google"]').count(), 0);
      await p.goto(BASE + "/referencement?cat=livraison#sites");
      await p.locator('[data-directory="ubereats"]').waitFor();
      await shot(p, "44-referencement");
    },
  );

  await step("visible partout : semaine, cohérence Google et page publique (démonstration jamais servie)", async () => {
    const p = owner.page;
    await p.goto(BASE + "/referencement/partout");
    await p.locator("[data-weekly]").waitFor();
    await p.locator('[data-coherence] [data-site="google"]').waitFor();
    const first = p.locator("[data-weekly] [data-task]").first();
    if (await first.count()) {
      const code = await first.getAttribute("data-task");
      await first.getByRole("button", { name: "Fait" }).click();
      await p.locator(`[data-task-done="${code}"]`).waitFor();
    }
    await p.locator("[data-public-page]").getByRole("button", { name: "Mettre en ligne" }).click();
    await p.locator("[data-public-url]").waitFor();
    const url = new URL(await p.locator("[data-public-url]").innerText());
    // Organisation de démonstration : la page n'est jamais servie au public.
    const res = await p.request.get(BASE + url.pathname);
    assert.equal(res.status(), 404);
    await shot(p, "44b-visible-partout");
  });

  await step(
    "menus prédéfinis : menu de groupe créé, proposé sur la demande, retenu puis repris dans le devis",
    async () => {
      const p = owner.page;
      await p.goto(BASE + "/commercial/nouveau");
      const est = (await p.locator("#l-est").count()) ? await p.inputValue("#l-est") : null;
      await p.goto(BASE + "/commercial/menus/nouveau" + (est ? `?e=${est}` : ""));
      await p.fill("#m-name", "Menu groupe E2E");
      await p.fill("#ml-0-price", "38,00");
      await p.fill("#m-min", "10");
      await p.locator("[data-menu-per-person]").getByText("38,00").waitFor();
      await p.getByRole("button", { name: "Créer le menu" }).click();
      await p.waitForURL(/\/commercial\/menus$/);
      await p.locator('[data-menu-category="groupe"]').getByText("Menu groupe E2E").waitFor();
      await p.goto(BASE + "/commercial/nouveau");
      if (est) await p.selectOption("#l-est", est);
      await p.fill("#l-title", "Groupe menus E2E");
      await p.fill("#l-guests", "20");
      await p.fill("#l-contact", "Contact Menus E2E");
      await p.fill("#l-email", "menus.e2e@example.com");
      await p.getByRole("button", { name: "Enregistrer la demande" }).click();
      await p.waitForURL(/\/commercial\/[0-9a-f-]{36}$/);
      const card = p.locator("[data-lead-menus]");
      const row = card.locator("li").filter({ hasText: "Menu groupe E2E" });
      await row.getByText(/760,00/).waitFor();
      await row.getByRole("button", { name: "Retenir" }).click();
      // Le menu passe dans l'encadré « retenu » (la ligne proposée disparaît avec son message).
      await p.locator("[data-lead-chosen-menu]").getByText("Menu retenu : Menu groupe E2E").waitFor();
      await shot(p, "45b-menus-proposes");
      await p.getByRole("link", { name: "Créer le devis" }).click();
      await p.waitForURL(/\/devis\/nouveau/);
      assert.match(await p.inputValue("#l-0-label"), /^Menu groupe E2E : /);
      assert.equal(await p.inputValue("#l-0-qty"), "20");
      assert.equal(await p.inputValue("#l-0-price"), "38,00");
    },
  );

  await step(
    "assistant IA : désactivé sans clé, jamais relié en démonstration ; recommandations sans clé",
    async () => {
      const p = owner.page;
      await p.goto(BASE + "/intelligence");
      await p.getByText("Assistant non activé").waitFor();
      await p.getByText(/Organisation de démonstration : l.assistant n.est pas relié/).waitFor();
      assert.equal(await p.locator("#ai-q").count(), 0, "pas de champ de question sans clé");
      await shot(p, "41-assistant");
      await p.goto(BASE + "/intelligence/reglages");
      await p.getByText("Non activé", { exact: true }).waitFor();
      await p.getByText(/aucune clé ne s.ajoute ici/).waitFor();
      // Recommandations : calculées sans clé, avec la mention « estimation, pas un résultat comptable ».
      await p.goto(BASE + "/intelligence/recommandations");
      await p.getByRole("heading", { name: "Recommandations" }).waitFor();
      await p.getByText(/Estimation de gestion calculée par ALTAIR, pas un résultat comptable/).waitFor();
      await shot(p, "41b-recommandations");
      // Niveau 2 : e-mail de négociation préparé depuis une recommandation d'achat, relu puis écarté (rien n'est envoyé).
      const prep = p.getByRole("button", { name: "Préparer l'e-mail au fournisseur" }).first();
      assert.ok(await prep.count(), "au moins une recommandation d'achat à préparer (hausse Tomates E2E)");
      {
        await prep.click();
        await p.waitForURL(/\/intelligence\/actions\/[0-9a-f-]{36}$/);
        await p.locator("#a-text").waitFor();
        assert.match(await p.locator("#a-text").inputValue(), /Bonjour/);
        await shot(p, "41c-action-negociation");
        await p.fill("#a-reason", "Test e2e");
        await p.getByRole("button", { name: "Écarter" }).click();
        // Après la décision, la page se recharge en lecture seule : le motif s'affiche.
        await p.getByText("Écartée : Test e2e").waitFor();
      }
      // Suivi : ignorer une recommandation (raison, durée), la retrouver dans « Ignorées », puis la rétablir.
      {
        await p.goto(BASE + "/intelligence/recommandations");
        const first = p.locator("[data-reco]").first();
        const id = await first.getAttribute("data-reco");
        await first.locator("[data-reco-ignore] summary").click();
        await first.locator('[data-reco-ignore] input[name="reason"]').fill("Test e2e suivi");
        await first.locator("[data-reco-ignore]").getByRole("button", { name: "Ignorer", exact: true }).click();
        // La liste se recalcule après l'enregistrement : la recommandation passe dans « Ignorées ».
        const ignored = p.locator(`[data-reco-ignored-item="${id}"]`);
        await ignored.getByText(/Raison : Test e2e suivi/).waitFor();
        assert.equal(await p.locator(`[data-reco="${id}"]`).count(), 0, "la recommandation ignorée quitte la liste");
        await shot(p, "41d-recommandations-ignorees");
        await ignored.getByRole("button", { name: "Rétablir" }).click();
        await p.locator(`[data-reco="${id}"]`).waitFor();
      }
    },
  );

  await step("thème clair unique : plus de mode sombre ni de bouton de bascule", async () => {
    const p = owner.page;
    // Un ancien choix « sombre » mémorisé et un appareil réglé en sombre (colorScheme du contexte) ne changent rien.
    await p.evaluate(() => {
      try {
        localStorage.setItem("altair-theme", "dark");
      } catch {
        /* stockage indisponible */
      }
    });
    await p.goto(BASE + "/");
    assert.equal(await p.evaluate(() => document.documentElement.dataset.theme), "light");
    assert.equal(await p.locator('button[aria-label^="Passer en mode"]').count(), 0, "bouton de thème retiré");
    assert.equal(await p.evaluate(() => getComputedStyle(document.documentElement).colorScheme), "light");
    await shot(p, "08-dashboard-clair");
  });
  await owner.ctx.close();
}

import { devices } from "playwright";
import assert from "node:assert/strict";
import { BASE, PW, acceptNextConfirm } from "../lib.mjs";

/** Parcours e2e › Rapports et marketing : rapports, campagnes, fidélité, référencement, menus, assistant, thème. Lancé par tests/e2e/smoke.mjs. */
export default async function parcours({ browser, step, shot, owner }) {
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
      // Au téléphone, les douze mois sont repliés sous le graphique (C04-222) : un toucher les ouvre.
      await p.locator("[data-phone-fold] > summary", { hasText: "Chiffres mois par mois" }).click();
      await p.locator("[data-monthly] tbody tr").nth(11).waitFor();
      await shot(p, "43-clients-analyse");
      const overflow2 = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow2 <= 1, `analyse : pas de défilement horizontal (${overflow2} px)`);
      await ctx.close();
    },
  );

  await step("fiche client : les cases d'accord suivent un changement fait ailleurs", async () => {
    const p = owner.page;
    await p.goto(BASE + "/clients");
    const href = await p.locator('main a[href^="/clients/"]').evaluateAll((l) => {
      return l.map((a) => a.getAttribute("href")).find((h) => /^\/clients\/[0-9a-f-]{36}$/.test(h));
    });
    assert.ok(href, "au moins une fiche client");
    await p.goto(BASE + href);
    const box = p.locator('input[name="consentWhatsapp"]');
    const before = await box.isChecked();
    const save = async (page, on) => {
      await page.locator('input[name="consentWhatsapp"]').setChecked(on);
      await page.selectOption("#c-src", "oral");
      await page.getByRole("button", { name: "Enregistrer les consentements" }).click();
      await page
        .locator('[data-toast-text="Consentements enregistrés."]')
        .or(page.getByText("Consentements enregistrés."))
        .first()
        .waitFor();
    };
    const other = await p.context().newPage();
    await other.goto(BASE + href);
    await save(other, !before);
    // La première page se met à jour après un autre enregistrement : une case restée à l'ancienne valeur annulerait l'accord.
    await p.getByRole("button", { name: "Enregistrer la fiche" }).click();
    await p.waitForFunction((v) => document.querySelector('input[name="consentWhatsapp"]')?.checked === v, !before);
    await save(p, before);
    await other.close();
  });

  await step(
    "référencement : fiche reprise des données, annuaire vérifié puis à corriger (balisage et fiche à copier retirés, v0.569)",
    async () => {
      const p = owner.page;
      await p.goto(BASE + "/referencement");
      await p.locator('[data-figure="seo.score"] [data-value]').waitFor();
      await p.fill("#s-cui", "française, brasserie");
      await p.fill("#s-phone", "01 23 45 67 89");
      await p.getByRole("button", { name: "Enregistrer la fiche" }).click();
      await p.getByText(/Fiche enregistrée/).waitFor();
      await p.reload();
      assert.equal(await p.locator("[data-jsonld], [data-plain-profile]").count(), 0);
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

  await step("visible partout retiré du sous-menu Google : l'ancienne adresse mène au référencement", async () => {
    const p = owner.page;
    await p.goto(BASE + "/referencement/partout");
    await p.waitForURL(/\/referencement$/);
  });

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

import { devices } from "playwright";
import assert from "node:assert/strict";
import { BASE, PW } from "../lib.mjs";

/** Parcours e2e › Commercial : devis, prospects, investissements, automatisations, réputation, Google, documents. Lancé par tests/e2e/smoke.mjs. */
export default async function parcours({ browser, step, shot, loginAs }) {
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
        .getByText(/Fond\s: noir\. Téléphone\s: 01 23 45 67 89\./)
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
}

import { devices } from "playwright";
import assert from "node:assert/strict";
import { BASE, PW, acceptNextConfirm } from "../lib.mjs";

/** Parcours e2e › Banque et connexions : trésorerie, Pennylane, centre des connexions, comptes à relier. Lancé par tests/e2e/smoke.mjs. */
export default async function parcours({ browser, step, shot, loginAs, owner }) {
  await step(
    "banque sur téléphone : trésorerie, import d'un relevé sans doublon, classement, flux prévu ; lecture seule",
    async () => {
      const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(BASE + "/");
      await p.goto(BASE + "/banque/releves"); // v0.459 : relevés importés = secours sans Pennylane
      await p.locator("[data-figure='bank.balance']").waitFor();
      await p.getByText(/Solde prévu sur 30 jours/).waitFor();
      await shot(p, "34-tresorerie-telephone");
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" })
        .format(new Date())
        .split("-")
        .reverse()
        .join("/");
      const csv = `Date;Libellé;Débit;Crédit\n${today};PRLV ASSURANCE E2E;-123,45;\n${today};VIREMENT RECU E2E;;50,00\n`;
      const upload = async () => {
        await p.goto(BASE + "/banque/import");
        await p.setInputFiles("input[type=file]", {
          name: "releve-e2e.csv",
          mimeType: "text/csv",
          buffer: Buffer.from(csv, "utf-8"),
        });
        await p.getByRole("button", { name: "Importer le relevé" }).click();
      };
      await upload();
      await p.getByText("2 opérations ajoutées.").waitFor();
      await upload();
      await p.getByText("0 opération ajoutée, 2 déjà présentes ignorées.").waitFor();
      // v0.151 : liste des relevés importés ; suppression du relevé vide (doublon), le premier reste.
      await p.reload();
      const empty = p.locator("[data-bank-import='releve-e2e.csv']").filter({ hasText: "0 opération" });
      await empty.waitFor();
      acceptNextConfirm(p);
      await empty.getByRole("button", { name: "Supprimer ce relevé" }).click();
      await p.getByText("Relevé supprimé : 0 opération retirée.").waitFor();
      await p.goto(BASE + "/banque/operations?q=E2E");
      await p.getByText("PRLV ASSURANCE E2E").waitFor();
      const row = p.locator("li", { hasText: "PRLV ASSURANCE E2E" });
      await row.getByRole("combobox", { name: "Catégorie" }).selectOption("frais_generaux");
      await p.waitForTimeout(500);
      await p.reload();
      assert.equal(
        await p
          .locator("li", { hasText: "PRLV ASSURANCE E2E" })
          .getByRole("combobox", { name: "Catégorie" })
          .inputValue(),
        "frais_generaux",
      );
      await p.goto(BASE + "/banque/previsions");
      await p.fill("#p-label", "Échéance prêt E2E");
      await p.fill("#p-amount", "1 200,00");
      await p.selectOption("#p-cat", "emprunt");
      await p.getByRole("button", { name: "Ajouter", exact: true }).click();
      await p.getByText("Flux ajouté à la prévision.").waitFor();
      await p.getByText("Échéance prêt E2E").first().waitFor();
      await ctx.close();
      const ro = await loginAs("demo.lecture@altair.local");
      await ro.page.waitForURL(BASE + "/");
      await ro.page.goto(BASE + "/banque/releves");
      await ro.page.locator("[data-figure='bank.balance']").waitFor();
      assert.equal(
        await ro.page.getByRole("link", { name: /Importer un relevé/ }).count(),
        0,
        "lecture seule : pas d'import",
      );
      await ro.ctx.close();
      const gerant = await loginAs("demo.gerant@altair.local");
      await gerant.page.waitForURL(BASE + "/");
      await gerant.page.goto(BASE + "/banque");
      assert.equal(
        await gerant.page.locator("[data-figure='bank.balance']").count(),
        0,
        "le gérant n'a pas accès à la banque",
      );
      await gerant.ctx.close();
    },
  );

  await step(
    "Pennylane en lecture seule : connexion par jeton (simulé), comparaison avec ALTAIR, déconnexion",
    async () => {
      const p = owner.page;
      await p.goto(BASE + "/banque/pennylane");
      await p.getByText("Non connecté").first().waitFor();
      await p.fill("#pl-token", "jeton_e2e_lecture_seule_0123456789");
      await p.getByRole("button", { name: "Connecter Pennylane" }).click();
      await p.getByText(/Connecté à Société de démonstration/).waitFor();
      await p.reload();
      await p.getByText("Connecté", { exact: true }).first().waitFor();
      await p.locator("[data-pl-invoice='PL-F-001']").getByText("Absente d'ALTAIR").waitFor();
      await p
        .getByText(/Comptes bancaires et soldes/)
        .first()
        .waitFor();
      assert.ok(!(await p.content()).includes("jeton_e2e_lecture_seule_0123456789"), "le jeton n'est jamais réaffiché");
      await p.locator("[data-figure='pennylane.supplier_due']").waitFor();
      await shot(p, "35-pennylane");
      await p.getByRole("button", { name: "Lire Pennylane maintenant" }).click();
      await p.getByText(/Lecture terminée/).waitFor();
      // Trésorerie automatique (v0.144) : solde, transactions classées et échéancier lus dans Pennylane.
      await p.goto(BASE + "/banque/tresorerie"); // ancienne adresse : renvoie vers la Trésorerie unique /banque
      await p.waitForURL(/\/banque(\?|$)/);
      await p
        .locator("[data-figure='cash.balance']")
        .getByText(/18\s?450,25/)
        .waitFor();
      await p.getByText("Compte courant démo").first().waitFor();
      await p.getByText("PRLV URSSAF").waitFor();
      await p.getByRole("link", { name: "90 jours" }).click();
      await p.waitForURL(/h=90/);
      await shot(p, "35b-tresorerie");
      await p.goto(BASE + "/banque/pennylane");
      acceptNextConfirm(p);
      await p.getByRole("button", { name: "Déconnecter Pennylane et effacer les pièces lues" }).click();
      await p.getByText(/Pennylane déconnecté\. Clé effacée et \d+ pièces? lues?/).waitFor();
      await p.getByText("Déconnecté", { exact: true }).waitFor();
    },
  );

  await step(
    "centre des connexions : santé, historique, synchronisation automatique, déconnexion avec effacement",
    async () => {
      const p = owner.page;
      // Caisse Cashpad (v0.635.2) : accès par établissement saisis dans Ventes › Caisse, jamais « connecté » sans appel réel.
      await p.goto(BASE + "/connect/cashpad");
      await p.locator('[data-connector-detail="cashpad"]').getByText("Accès requis").waitFor();
      await p.getByRole("link", { name: "Connecter", exact: true }).first().click();
      await p.locator("[data-cashpad-connection]").waitFor();
      await p.locator("[data-cashpad-guide]").waitFor();
      // C07-101 : un lien vers un compte ouvre sa ligne, sans clic de plus.
      await p.goto(BASE + "/administration/connexions#cx-google");
      await p.locator('details[open][data-connection="google"]').waitFor();
      // Réglages › Connexions : ligne Cashpad « À relier » qui mène à Ventes › Caisse Cashpad.
      await p.goto(BASE + "/administration/connexions");
      await p.locator('[data-connection="cashpad"]').getByText("À relier").waitFor();
      await p.locator('[data-connection="cashpad"]').click();
      await p.locator("[data-cashpad-connection]").waitFor();
      await p.goto(BASE + "/banque/pennylane");
      await p.fill("#pl-token", "jeton_e2e_centre_connexions_0123456789");
      await p.getByRole("button", { name: "Connecter Pennylane" }).click();
      await p.getByText(/Connecté à Société de démonstration/).waitFor();
      await p.goto(BASE + "/connect");
      await p.locator("[data-connect-summary]").waitFor();
      assert.equal(await p.locator('[data-connector="pennylane"]').getAttribute("data-health"), "healthy");
      await p.locator('[data-connector="pennylane"] [data-connector-link]').click();
      await p.waitForURL(BASE + "/connect/pennylane");
      const row = p.locator('li[data-health="healthy"]');
      await row.waitFor();
      // Depuis v0.144 le transport simulé fournit aussi transactions et comptes bancaires : synchronisation complète.
      await p.locator("[data-sync-history]").getByText("Réussie").first().waitFor();
      await p
        .locator("[data-held]")
        .getByText(/Comptes bancaires et soldes/)
        .first()
        .waitFor();
      await row.locator('select[name="enabled"]').selectOption("1");
      await row.locator('select[name="intervalHours"]').selectOption("6");
      await row.getByRole("button", { name: "Enregistrer" }).click();
      await p.getByText("Lecture automatique activée (toutes les 6 h).").waitFor();
      await row.getByRole("button", { name: "Lire maintenant" }).click();
      await p.getByText(/Lecture terminée/).waitFor();
      await shot(p, "35b-connect-pennylane");
      acceptNextConfirm(p);
      await row.getByRole("button", { name: "Déconnecter et effacer les données lues" }).click();
      await p
        .getByText(
          /Pennylane déconnecté\. Accès effacé, \d+ données? lues? effacées?, \d+ lignes? d'historique effacées?/,
        )
        .waitFor();
      assert.equal(await p.locator('li[data-health="healthy"]').count(), 0);
    },
  );

  await step(
    "comptes à relier : état réel de chaque source, Google en attente sans application, secours actif pour la caisse",
    async () => {
      const p = owner.page;
      await p.goto(BASE + "/connect/comptes");
      await p.locator("[data-accounts-progress]").waitFor();
      assert.equal(await p.locator("[data-account]").count(), 8);
      // Module Boîte mail retiré : plus proposé à un restaurant qui n'en a jamais relié (C07-054).
      assert.equal(await p.locator('[data-account="boite_mail"]').count(), 0);
      assert.equal(await p.locator('[data-account="google"]').getAttribute("data-state"), "waiting");
      assert.equal(await p.locator('[data-account="google"] [data-account-action]').count(), 0);
      assert.equal(await p.locator('[data-account="caisse"]').getAttribute("data-state"), "fallback");
      assert.equal(await p.locator('[data-account="reseaux"]').getAttribute("data-state"), "waiting");
      await p.locator('[data-account="pennylane"] [data-account-action]').click();
      await p.waitForURL(/\/(banque\/pennylane|connect\/pennylane)$/);
      await shot(p, "35c-comptes-a-relier");
    },
  );
}

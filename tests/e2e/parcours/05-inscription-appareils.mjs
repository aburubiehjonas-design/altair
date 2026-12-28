import { devices } from "playwright";
import assert from "node:assert/strict";
import pg from "pg";
import { createCipheriv, randomBytes } from "node:crypto";
import { acceptNextConfirm, BASE, PW, pickBrasserie, setCentralPurchasing } from "../lib.mjs";

/** Secret scellé comme src/lib/auth/secret-box.ts (format v1, clé ALTAIR_ENCRYPTION_KEY de la CI) : la boîte e2e se lit. */
function sealV1(plain) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", Buffer.from(process.env.ALTAIR_ENCRYPTION_KEY ?? "", "hex"), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), enc.toString("base64url")].join(".");
}

/** Parcours e2e › Inscription et appareils : téléphone, ordinateur, tablette, Achats et HACCP appairés. Lancé par tests/e2e/smoke.mjs. */
export default async function parcours({ browser, step, shot, owner, state }) {
  let e2eSupplier = state.e2eSupplier;
  await step(
    "inscription publique d'un restaurant : lien de confirmation par e-mail, accueil des modules, textes juridiques",
    async () => {
      // v0.685 (décision du porteur du 20/12/2026) : le compte attend la confirmation de l'adresse par le lien reçu par e-mail ;
      // le lien demande le mot de passe choisi, puis la personne arrive connectée sur son accueil.
      const sql = new pg.Client({ connectionString: process.env.DATABASE_URL });
      await sql.connect();
      // Boîte d'envoi de la plateforme le temps de ce parcours (CI : ALTAIR_MAIL_TRANSPORT=log, rien ne part), retirée à la fin
      // pour que les autres parcours restent sans boîte de secours.
      const before = (await sql.query("SELECT mail_organization_id FROM platform_settings WHERE id = 1")).rows[0];
      const box = (
        await sql.query(
          "INSERT INTO organizations (name, slug, is_test) VALUES ('Plateforme e2e', $1, true) RETURNING id",
          [`plateforme-e2e-${Date.now()}`],
        )
      ).rows[0].id;
      await sql.query(
        `INSERT INTO integration_connections (organization_id, provider, status, secret_enc, public_config)
         VALUES ($1, 'gmail', 'connected', $2, $3)`,
        [
          box,
          sealV1("e2e-mot-de-passe-application"),
          JSON.stringify({ address: "plateforme.e2e@exemple.test", senderName: "ALTAIR", appUrl: BASE }),
        ],
      );
      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 900 },
        locale: "fr-FR",
        colorScheme: "dark",
      });
      try {
        await sql.query(
          `INSERT INTO platform_settings (id, signup_open, mail_organization_id) VALUES (1, true, $1)
           ON CONFLICT (id) DO UPDATE SET signup_open = true, mail_organization_id = $1`,
          [box],
        );
        const email = `inscription.${Date.now()}@exemple.test`;
        const p = await ctx.newPage();
        await p.goto(BASE + "/login");
        await p.getByRole("link", { name: "Créer un compte", exact: true }).click();
        await p.waitForURL(BASE + "/inscription");
        // v0.348 : plus de choix de modules à l'inscription (écran de choix à la première connexion), SIRET en premier.
        assert.equal(await p.locator('input[name="packs"]').count(), 0);
        await p.locator("#siret").waitFor();
        await p.fill("#companyName", "SAS Essai E2E");
        await p.fill("#establishmentName", "Bistrot E2E");
        await p.fill("#city", "Nantes");
        await p.fill("#firstName", "Alex");
        await p.fill("#lastName", "Essai");
        // Faute de frappe dans la messagerie : la bonne adresse est proposée (C18-050).
        await p.fill("#email", "camille@gmial.com");
        await p.click("[data-email-proche]");
        assert.equal(await p.inputValue("#email"), "camille@gmail.com");
        await p.fill("#email", email);
        await p.fill("#password", "InscriptionE2E-2026");
        await p.fill("#confirm", "InscriptionE2E-2026");
        await p.getByRole("checkbox", { name: /J.accepte les/ }).check();
        await shot(p, "29c-inscription");
        // Temps de saisie minimum (3 secondes) : un formulaire validé plus vite est refusé.
        await p.waitForTimeout(3200);
        await p.getByRole("button", { name: /Créer mon compte/ }).click();
        await p.locator("[data-signup-done]").waitFor();
        assert.ok(await p.getByText(email).count(), "adresse rappelée");
        // Tour 43 du site : l'adresse mal tapée se corrige sans tout retaper.
        await p.getByRole("button", { name: "Corriger mon adresse e-mail" }).waitFor();
        await shot(p, "29e-inscription-verifiez-boite");
        const [pending] = (await sql.query("SELECT email_verification_pending FROM users WHERE email = $1", [email]))
          .rows;
        assert.equal(pending.email_verification_pending, true, "compte en attente de confirmation");
        // Connexion refusée avant la confirmation, avec le lien « Recevoir un nouveau lien ».
        await p.goto(BASE + "/login");
        await p.fill("#email", email);
        await p.fill("#password", "InscriptionE2E-2026");
        await p.click("button[type=submit]");
        await p.getByText(/pas encore confirmée/).waitFor();
        await p.getByRole("link", { name: "Recevoir un nouveau lien" }).waitFor();
        const mails = (
          await sql.query("SELECT kind, text FROM email_outbox WHERE to_email = $1 ORDER BY created_at", [email])
        ).rows;
        assert.equal(mails.length, 1, "un seul e-mail : le lien de confirmation");
        assert.equal(mails[0].kind, "inscription");
        const link = /https?:\/\/\S+\/inscription\/confirmer#jeton=[\w-]+/.exec(mails[0].text)?.[0];
        assert.ok(link, "lien de confirmation dans l'e-mail");
        await p.goto(link.replace(/^https?:\/\/[^/]+/, BASE));
        await p.fill("#password", "InscriptionE2E-2026");
        await shot(p, "29f-inscription-confirmer");
        await p.getByRole("button", { name: "Confirmer et accéder à mon compte" }).click();
        await p.waitForURL((u) => u.pathname === "/");
        const [u] = (await sql.query("SELECT email_verification_pending FROM users WHERE email = $1", [email])).rows;
        assert.equal(u.email_verification_pending, false, "adresse confirmée");
        await p.goto(BASE + "/login/verification");
        assert.ok(!p.url().includes("/login/verification"), "l'étape de code n'existe plus");
        await p.goto(BASE + "/");
        // Première connexion : écran « Quels modules voulez-vous utiliser ? », rien de coché d'avance.
        await p.locator("[data-module-chooser]").waitFor();
        assert.equal(await p.locator('[data-module-chooser] input[name="packs"]:checked').count(), 0);
        await shot(p, "29d-choix-modules");
        await p.check('[data-choose-pack="haccp"] input');
        await p.check('[data-choose-pack="achats"] input');
        await p.getByRole("button", { name: "Commencer avec ces modules" }).click();
        // L'écran de choix disparaît (la CI affiche aussi Finance et Pilotage : l'accueil peut être le centre de commande).
        await p.locator("[data-module-chooser]").waitFor({ state: "detached" });
        const [o] = (
          await sql.query(
            "SELECT o.module_packs, o.modules_chosen_at IS NOT NULL AS chosen FROM organizations o JOIN memberships m ON m.organization_id = o.id JOIN users u ON u.id = m.user_id WHERE u.email = $1",
            [email],
          )
        ).rows;
        assert.deepEqual(o.module_packs, ["haccp", "achats"]);
        assert.equal(o.chosen, true);
        // « Bien démarrer avec ALTAIR » retiré du site (05/12/2026).
        await p.locator("main h1").first().waitFor();
        assert.equal(await p.locator("[data-getting-started]").count(), 0, "plus de liste « Bien démarrer »");
        // Aucune donnée d'une autre organisation n'est visible.
        await p.goto(BASE + "/fournisseurs");
        assert.ok(!(await p.getByText(e2eSupplier || "Fournisseur E2E inexistant").count()), "fournisseurs isolés");
        // Textes juridiques finaux (v0.412, audit REG-001 à REG-003) : datés, liés entre eux, plus de « projet de texte ».
        for (const path of ["/mentions-legales", "/cgu", "/confidentialite", "/sous-traitance"]) {
          await p.goto(BASE + path);
          await p.locator("[data-legal-version]").waitFor();
          assert.equal(await p.getByText("Projet de texte").count(), 0, `${path} : plus de bandeau projet`);
          assert.ok(await p.locator('a[href="/mentions-legales"]').count(), `${path} : lien vers les mentions légales`);
        }
      } finally {
        await sql.query("UPDATE platform_settings SET mail_organization_id = $1 WHERE id = 1", [
          before?.mail_organization_id ?? null,
        ]);
        await sql.query("DELETE FROM integration_connections WHERE organization_id = $1", [box]);
        await sql.query("DELETE FROM email_outbox WHERE organization_id = $1", [box]).catch(() => {});
        await sql.query("DELETE FROM organizations WHERE id = $1", [box]).catch(() => {});
        await sql.end();
        await ctx.close();
      }
    },
  );

  await step("téléphone : installation, barre d'onglets, inventaire avec boutons − / +", async () => {
    const manifest = await owner.page.request.get(BASE + "/manifest.webmanifest");
    const m = await manifest.json();
    assert.ok(
      m.icons.some((i) => i.sizes === "512x512"),
      "icône 512 px",
    );
    assert.equal((await owner.page.request.get(BASE + "/brand/apple-touch-icon.png")).status(), 200);
    const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
    const p = await ctx.newPage();
    await p.goto(BASE + "/login");
    await p.fill("#email", "demo.direction@altair.local");
    await p.fill("#password", PW);
    await p.click("button[type=submit]");
    await p.waitForURL(BASE + "/");
    await p.locator('link[rel="apple-touch-icon"]').first().waitFor({ state: "attached" });
    const tabs = p.getByRole("navigation", { name: "Raccourcis" });
    await tabs.waitFor();
    assert.equal(
      await p.getByText("Installez ALTAIR sur votre iPhone").count(),
      0,
      "encadré d'installation retiré (porteur, 05/12/2026)",
    );
    // Barre unique (audit UX du 19/12/2026, B1) : Accueil puis les modules ; l'inventaire s'ouvre depuis le module Achats.
    await tabs.getByRole("link", { name: "Accueil" }).waitFor();
    await tabs.getByRole("link", { name: "HACCP" }).waitFor();
    assert.equal(await tabs.getByRole("link", { name: "Inventaire" }).count(), 0);
    await p.goto(BASE + "/stocks/inventaires");
    await p.click('[data-modal-open="nouvel-inventaire"]');
    await p.fill("#n-label", "E2E téléphone");
    await p.getByRole("button", { name: /Commencer l.inventaire/ }).click();
    await p.waitForURL(/\/stocks\/inventaires\/[0-9a-f-]{36}/);
    await p.fill('[aria-label="Rechercher un produit"]', "Tomates E2E");
    const plus = p.getByRole("button", { name: "Ajouter 1 — Quantité Tomates E2E" });
    await plus.click();
    await plus.click();
    assert.equal(await p.inputValue('[aria-label="Quantité Tomates E2E"]'), "2");
    await p.getByRole("button", { name: "Retirer 1 — Quantité Tomates E2E" }).click();
    assert.equal(await p.inputValue('[aria-label="Quantité Tomates E2E"]'), "1");
    await shot(p, "17-inventaire-telephone");
    await p.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await p.getByText(/Brouillon enregistré\s: 1 article/).waitFor();
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
    acceptNextConfirm(p);
    await p.click("button:has-text('Supprimer ce brouillon')");
    await p.waitForURL(/\/stocks\/inventaires$/);
    // Bon de commande au téléphone : boutons − / +, total en bas, pas de défilement horizontal.
    await p.goto(BASE + "/achats/commandes/nouvelle");
    await p.selectOption("#o-sup", { label: e2eSupplier });
    await p.click("button:has-text('Continuer')");
    await p.waitForURL(/\/achats\/commandes\/[0-9a-f-]{36}$/);
    await p.fill('[aria-label="Rechercher un produit"]', "Tomates E2E");
    const add = p.getByRole("button", { name: "Ajouter 1 — Quantité Tomates E2E" });
    await add.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await add.click();
    await p.getByText("15,90 €").first().waitFor(); // 1 × 15,90 : prix de l'offre du fournisseur (mercuriale importée plus haut, K-122)
    await shot(p, "18-commande-telephone");
    const overflow2 = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow2 <= 1, `commande : pas de défilement horizontal (${overflow2} px)`);
    acceptNextConfirm(p);
    await p.click("button:has-text('Supprimer le brouillon')");
    await p.waitForURL(/\/achats\/commandes$/);
    // Panier au téléphone (v0.301) : tout tient dans la largeur, même avec un nom de fournisseur très long ; date = un seul bouton.
    await p.goto(BASE + "/achats/catalogue");
    if (await p.locator("[data-catalog]").count()) {
      await addToCart(p);
      // Audit 360°, chantier 11 : au bout de la page, la barre du panier couvrait le lien d'aide.
      await p.waitForFunction(() => {
        window.scrollTo(0, document.body.scrollHeight);
        const aide = document.querySelector('[data-help-trigger="line"]')?.getBoundingClientRect();
        const barre = document.querySelector("[data-cart-banner]")?.getBoundingClientRect();
        return aide && barre && aide.height > 0 && aide.bottom <= barre.top;
      });
      await p.locator("[data-cart-banner]").click();
      await p.locator("[data-cart-supplier]").first().waitFor();
      assert.equal(await p.locator("[data-module-header]").isVisible(), false, "un seul en-tête dans le panier");
      assert.equal(await p.locator("[data-cart-day]").count(), 0, "jours fermés tant que le bouton n'est pas touché");
      await p.evaluate(() => {
        for (const el of document.querySelectorAll("[data-cart-supplier] .truncate, [data-cart-summary] li .truncate"))
          el.textContent = "Fournisseur au nom vraiment très long pour vérifier la largeur du téléphone";
      });
      await p.locator("[data-cart-date-button]").first().click();
      await p.locator('[data-cart-day][aria-pressed="true"]').first().waitFor();
      const overflow3 = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow3 <= 1, `panier : pas de défilement horizontal (${overflow3} px)`);
      await p.locator("[data-cart] button[aria-label^='Un de moins']").first().click();
    }
    await ctx.close();
  });

  await step(
    "ordinateur : module Achats (menu en sections, panier à droite, date de livraison au panier, déclarations)",
    async () => {
      const p = owner.page;
      await p.goto(BASE + "/achats/catalogue");
      const nav = p.getByRole("navigation", { name: "Navigation principale" });
      await nav.locator("[data-nav-section]", { hasText: "Opérations" }).first().waitFor();
      await nav.getByRole("link", { name: "Mercuriales" }).waitFor();
      if (await p.locator("[data-catalog]").count()) {
        await p.locator("[data-cart-aside]").getByText("Votre panier").waitFor();
        await p.locator("[data-supplier-filter]").click();
        await p.locator("[data-supplier-drawer]").getByText("Fournisseurs").first().waitFor();
        await p.locator("[data-supplier-apply]").click();
        await p.locator("[data-add]").first().click();
        await p.locator("[data-cart-open]").click();
        await p.locator("[data-cart-summary]").getByText("Récapitulatif").waitFor();
        // v0.301 : la date est un seul bouton ; il ouvre seulement les jours livrables, la date proposée y est sélectionnée.
        const delivery = p.locator("[data-cart-delivery]").first();
        await delivery.locator("[data-cart-date-button]").click();
        await delivery.locator('[data-cart-day][aria-pressed="true"][data-ok="1"]').waitFor();
        assert.equal(
          await delivery.locator('[data-cart-day][data-ok="0"]').count(),
          0,
          "aucun jour impossible proposé",
        );
        await shot(p, "18a-panier-ordinateur");
        await p.getByRole("button", { name: /Ajouter d.autres produits/ }).click();
        await p.locator("[data-catalog]").waitFor();
      }
      await p.goto(BASE + "/stocks/pertes");
      await p.getByRole("heading", { name: "Déclarations" }).waitFor();
      await p
        .locator("[data-status-tabs]")
        .getByRole("link", { name: /DLC dépassée/ })
        .waitFor();
    },
  );

  await step("ordinateur : importer fournisseurs et articles (aperçu, import), bon de commande PDF", async () => {
    const p = owner.page;
    await p.goto(BASE + "/fournisseurs");
    await p.locator("[data-suppliers-import]").click();
    await p.getByRole("heading", { name: /Importer mes fournisseurs/ }).waitFor();
    await p.setInputFiles("#cat-files", [
      {
        name: "fournisseurs.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          "Fournisseur;E-mail des commandes;Minimum de commande\nBoisson - Cave e2e;commandes@cave-e2e.example;150\n",
          "utf8",
        ),
      },
      {
        name: "articles.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          "Nom du fournisseur;Nom;Code article;Prix HT;Conditionnement de facturation;Statut\nBoisson - Cave e2e;Eau e2e;E2E1;12;Colis x24;enabled\n",
          "utf8",
        ),
      },
      // Planning fournisseurs (v0.225) : règle « A/C · 15 h », franco, cas particulier, jours de livraison.
      {
        name: "planning.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          "Groupe;Fournisseur;Commande;Franco;Cas particulier;Lun;Mar;Mer;Jeu;Ven;Sam;Dim\nBoisson;Boisson - Cave e2e;A/C · 15 h;150,00 € HT;Commande le samedi pour le lundi e2e;LIV;LIV;;;LIV;;\n",
          "utf8",
        ),
      },
    ]);
    await p.locator("[data-catalogue-preview]").waitFor({ timeout: 20000 });
    await p.locator("[data-catalogue-row]", { hasText: "Cave e2e" }).waitFor();
    await p
      .locator("[data-catalogue-row]", { hasText: "Cave e2e" })
      .locator("[data-catalogue-planning]")
      .getByText("J+2 · avant 15 h")
      .waitFor();
    // C12-274 : réseau coupé pendant l'import, l'aperçu et ses choix restent à l'écran et l'import se relance.
    await p.locator("[data-catalogue-replace]").uncheck();
    const coupe = (r) => (r.request().method() === "POST" ? r.abort() : r.continue());
    await p.route("**/fournisseurs/importer*", coupe);
    await p.locator("[data-catalogue-import]").click();
    await p.locator("[data-catalogue-preview]").getByText("votre saisie est gardée").waitFor();
    assert.equal(await p.locator("[data-catalogue-replace]").isChecked(), false, "le choix fait reste");
    await p.unroute("**/fournisseurs/importer*", coupe);
    await p.locator("[data-catalogue-import]").click();
    await p.locator("[data-catalogue-done]").waitFor({ timeout: 60000 });
    await shot(p, "18b-import-fournisseurs");
    await p.goto(BASE + "/fournisseurs?vue=planning");
    await p
      .locator('[data-planning-section="boisson"] [data-planning-row="Cave e2e"]')
      .getByText("Commande le samedi pour le lundi e2e")
      .waitFor();
    // v0.437 (Jonas 14/12) : recherche au fil de la frappe dans Fournisseurs, comme Commander (sans Entrée, par début de mot).
    await p.goto(BASE + "/fournisseurs");
    await p.locator("main [data-live-search]").pressSequentially("cav");
    await p.waitForURL(/q=cav/);
    await p.locator("main").getByText("Cave e2e").first().waitFor();
    await p.locator("main [data-live-search]").pressSequentially("x");
    await p.waitForURL(/q=cavx/);
    assert.equal(await p.locator("main").getByText("Cave e2e").count(), 0, "« cavx » ne garde plus la cave");
    await p.goto(BASE + "/achats/commandes");
    const first = p.locator('a[href^="/achats/commandes/"]').filter({ hasNotText: "Nouvelle" });
    if (await first.count()) {
      const href = await first.first().getAttribute("href");
      const id = href?.split("/")[3];
      if (id && /^[0-9a-f-]{36}$/.test(id)) {
        const res = await p.request.get(`${BASE}/achats/commandes/${id}/pdf`);
        if (res.status() === 200) assert.equal((await res.body()).subarray(0, 5).toString(), "%PDF-");
      }
    }
  });

  await step(
    "tablette : module Achats (accueil, catalogue et panier, historique, réceptions, planning, mercuriales), récurrentes, import d'inventaire",
    async () => {
      const ctx = await browser.newContext({ ...devices["iPad (gen 7)"], locale: "fr-FR" });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(BASE + "/");
      // Module Achats autonome (v0.196, écrans refaits en v0.203) : accueil à tuiles, onglets du bas du module, catalogue avec panier par fournisseur.
      await p.goto(BASE + "/achats/accueil");
      await p.locator("[data-purchasing-home]").waitFor();
      await p.getByRole("heading", { name: "Achats", level: 1 }).waitFor();
      // iPad en portrait : barre unique (B1), Achats allumé.
      await p
        .getByRole("navigation", { name: "Raccourcis" })
        .getByRole("link", { name: "Achats" })
        .and(p.locator('[aria-current="page"]'))
        .waitFor();
      await shot(p, "18b-achats-accueil-tablette");
      await p.goto(BASE + "/achats/catalogue");
      if (await p.locator("[data-catalog]").count()) {
        await p.locator("[data-catalog-item] img").first().waitFor(); // image du produit mise automatiquement
        await p.getByRole("button", { name: "Affichage en grille" }).click();
        await p.getByRole("button", { name: "Affichage en liste" }).click();
        await addToCart(p);
        await p.locator("[data-cart-banner]").click();
        await p.locator("[data-cart]").getByText("Mon panier").waitFor();
        await p.locator("[data-cart-supplier]").first().waitFor();
        await shot(p, "18c-panier-tablette");
        await p.getByRole("button", { name: "Brouillon" }).click();
        await p.locator("[data-cart-done]").waitFor();
        await p.locator("[data-cart-done]").getByText("Brouillon").first().waitFor();
      } else await p.getByText("Aucun produit à commander").waitFor();
      await p.goto(BASE + "/achats/commandes");
      await p
        .locator("[data-status-tabs]")
        .getByRole("link", { name: /Brouillons/ })
        .waitFor();
      await shot(p, "18d-historique-commandes-tablette");
      await p.goto(BASE + "/achats/receptions");
      await p
        .locator("[data-status-tabs]")
        .getByRole("link", { name: /À recevoir/ })
        .waitFor();
      await shot(p, "18e-receptions-tablette");
      // v0.337 : chaque restaurant gère lui-même fournisseurs, mercuriales et meilleur prix (plus de centrale d'achat ALTAIR).
      await setCentralPurchasing(false);
      try {
        for (const path of [
          "/fournisseurs?vue=planning",
          "/achats/mercuriales",
          "/achats/comparatif",
          "/achats/reglages",
          "/stocks/produits/nouveau",
        ]) {
          await p.goto(BASE + path);
          assert.equal(
            await p.getByRole("heading", { name: "Page introuvable" }).count(),
            0,
            `${path} ouvert au restaurant`,
          );
        }
        await p.goto(BASE + "/achats/accueil");
        assert.ok(
          (await p.locator('a[href="/achats/mercuriales"], a[href="/fournisseurs"]').count()) > 0,
          "mercuriales et fournisseurs proposés au restaurant",
        );
        // Lot Achats 1 (v0.407) : tableau de bord des achats ouvert au restaurant, chiffres traçables, jamais de 0 inventé.
        await p.goto(BASE + "/achats/tableau-de-bord");
        await p.getByRole("heading", { name: "Tableau de bord des achats" }).waitFor();
        await p.locator('[data-figure="purchases_week"]').waitFor();
        await p.locator('[data-figure="purchases_month"]').waitFor();
        await p.locator("[data-months]").waitFor();
        await shot(p, "18f-tableau-de-bord-achats");
      } finally {
        await setCentralPurchasing(true);
      }
      assert.equal(await p.getByRole("link", { name: "Demandes de prix" }).count(), 0, "demandes de prix retirées");
      await p.goto(BASE + "/achats/demandes-de-prix");
      await p.waitForURL(/\/achats\/commandes$/);
      await p.goto(BASE + "/achats/commandes/recurrentes");
      await p.getByRole("heading", { name: "Commandes récurrentes" }).waitFor();
      // Import d'inventaire : CSV en grammes, converti en kilos dans l'aperçu ; rien n'est écrit avant la confirmation.
      await p.goto(BASE + "/stocks/inventaires/importer");
      await p.setInputFiles("#i-file", {
        name: "inventaire-e2e.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("Désignation;Quantité;Unité\nTomates E2E;2500;g\n", "utf8"),
      });
      await p.click("button:has-text('Lire le fichier')");
      await p.locator("[data-import-preview]").waitFor();
      await p.getByText("Unité convertie").first().waitFor();
      await p.getByText("2,5 kg").first().waitFor();
      await shot(p, "18h-import-inventaire");
      await p.getByRole("button", { name: /Créer l.inventaire en brouillon/ }).click();
      await p.waitForURL(/\/stocks\/inventaires\/[0-9a-f-]{36}\?import=1/);
      await p.getByText("Inventaire importé : vérifiez puis validez.").waitFor();
      acceptNextConfirm(p);
      await p.click("button:has-text('Supprimer ce brouillon')");
      await p.waitForURL(/\/stocks\/inventaires$/);
      await ctx.close();
    },
  );

  /**
   * « Ajouter » du catalogue Achats. Touché avant l'hydratation de la page (écouteur pas encore posé), le bouton ne fait
   * rien et la barre du panier n'apparaît jamais (e2e 05 rouge par moments le 22/12, v0.795) : on attend le réseau calme,
   * puis on retouche une fois si la barre n'est pas venue.
   */
  async function addToCart(p) {
    await p.waitForLoadState("networkidle").catch(() => {});
    const banner = p.locator("[data-cart-banner]");
    for (let i = 0; i < 3; i++) {
      if (await banner.count()) return;
      await p.locator("[data-add]").first().click();
      if (
        await banner.waitFor({ timeout: 5000 }).then(
          () => true,
          () => false,
        )
      )
        return;
    }
  }

  await step(
    "téléphone : module Achats, onglets du bas du module, catalogue en cartes, réceptions par date",
    async () => {
      const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(BASE + "/");
      await p.goto(BASE + "/achats/catalogue");
      // Une seule barre au téléphone (audit UX du 19/12/2026, B1) : Accueil + modules + « Plus », l'onglet Achats allumé ;
      // les pages du module se choisissent en haut. La barre du module Achats reste dans l'application COMMANDE.
      const tabs = p.getByRole("navigation", { name: "Raccourcis" });
      await tabs.getByRole("link", { name: "Achats" }).and(p.locator('[aria-current="page"]')).waitFor();
      await tabs.locator("[data-module-more]").getByText("Plus").waitFor();
      assert.equal(await p.locator('nav[aria-label="Module Achats"]').count(), 0);
      await shot(p, "18i-commander-telephone");
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `catalogue : pas de défilement horizontal (${overflow} px)`);
      await p.goto(BASE + "/achats/receptions");
      await shot(p, "18j-receptions-telephone");
      await p.goto(BASE + "/stocks/inventaires");
      await p
        .locator("[data-status-tabs]")
        .getByRole("link", { name: /Terminés/ })
        .waitFor();
      await tabs.getByRole("link", { name: "Achats" }).and(p.locator('[aria-current="page"]')).waitFor();
      await shot(p, "18k-inventaires-telephone");
      await p.goto(BASE + "/menus");
      await p.locator("[data-recipe-cards]").waitFor();
      await shot(p, "18l-recettes-telephone");
      await tabs.getByRole("link", { name: "Achats" }).click();
      await p.waitForURL(/\/(achats|stocks|fournisseurs|menus)/);
      await ctx.close();
    },
  );

  await step(
    "HACCP sur téléphone : tournée des températures, hors plage avec action corrective, contrôle à réception",
    async () => {
      const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(BASE + "/");
      await p.goto(BASE + "/haccp/releves");
      await pickBrasserie(p);
      // Case « Sonde connectée » (v0.328) : sans sonde reliée, le relevé reste en « Manuel » par défaut et l'option l'explique.
      const modes = p.getByRole("radiogroup", { name: "Mode de relevé Frigo cuisine (démo)" });
      assert.equal(await modes.getByRole("radio", { name: "Manuel" }).getAttribute("aria-checked"), "true");
      await modes.getByRole("radio", { name: "Sonde connectée" }).click();
      await p.getByText("Aucune sonde connectée reliée à cet équipement").first().waitFor();
      await modes.getByRole("radio", { name: "Manuel" }).click();
      await p.getByLabel("Température Frigo cuisine (démo)").fill("7");
      await p.getByText("Hors plage : que faites-vous ?").waitFor();
      // Clavier de l'iPhone sans touche « − » : le signe est déjà dans le champ du congélateur et y reste (v0.244).
      assert.equal(await p.getByLabel("Température Congélateur (démo)").inputValue(), "−");
      await p.getByLabel("Température Congélateur (démo)").fill("19");
      assert.equal(await p.getByLabel("Température Congélateur (démo)").inputValue(), "−19");
      await p.click("button:has-text('Enregistrer les relevés')");
      assert.equal(await p.getByText(/relevés? enregistrés?/).count(), 0, "bloqué tant que l'action corrective manque");
      await p
        .getByLabel("Action corrective Frigo cuisine (démo)")
        .fill("Porte mal fermée : refermée, contrôle refait 30 min après");
      await p.click("button:has-text('Enregistrer les relevés')");
      // La direction saisit elle-même et personne d'autre n'est responsable : l'écran n'annonce pas « prévenus » (C16-231).
      await p.getByText("2 relevés enregistrés, dont 1 hors plage : action corrective ouverte.").waitFor();
      const scrollW = await p.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(scrollW <= 392, `relevés : pas de défilement horizontal (${scrollW}px)`);
      await shot(p, "40-haccp-releves-mobile");
      await p.goto(BASE + "/haccp/temperatures?e=all&nc=1");
      await p.getByText("Hors plage", { exact: true }).first().waitFor();
      await p.goto(BASE + "/haccp/temperatures?e=all");
      await p.getByText("−19 °C").first().waitFor();
      await p.goto(BASE + "/haccp/receptions/nouvelle");
      // Réception en 2 étapes (v0.350) : fournisseur, catégories, état, puis une température par catégorie, sans produit.
      await p.selectOption("#rc-sup", "__nouveau");
      await p.getByLabel("Nom du nouveau fournisseur").fill("Marée fictive");
      await p.fill("#rc-bl", "BL-E2E-1");
      await p.click("button[aria-pressed]:has-text('Frais')");
      await p.click("button[aria-pressed]:has-text('Sec')");
      await p.click("button[aria-pressed]:has-text('Conforme') >> nth=0");
      await shot(p, "41a-haccp-reception-etape1-mobile");
      await p.click("button:has-text('Étape suivante')");
      await p.fill("#rc-t-frais", "7");
      await p.getByText("Trop chaud : livraison non conforme.").waitFor();
      await p.click("button:has-text('Refuser la livraison')");
      await p.fill("#rc-ac-2", "Produit refusé, repris par le livreur");
      await p.check("[data-reception-done]");
      await p.click("button[type=submit]:has-text('Valider')");
      await p.waitForURL(/\/haccp\/receptions\/[0-9a-f-]+\?ok=1/);
      await p.getByText("Livraison refusée").waitFor();
      await shot(p, "41-haccp-reception-mobile");
      await p.goto(BASE + "/haccp/laboratoire");
      await p.getByText("Noter un passage").first().waitFor();
      // HACCP-001 (audit v0.410) : sur téléphone, l'accueil HACCP tient en un écran (tâche du moment, modules, le reste replié).
      await p.goto(BASE + "/haccp");
      await p.locator("[data-module-tile]").first().waitFor();
      assert.equal(
        await p.getByText("État des enregistrements").isVisible(),
        false,
        "accueil HACCP téléphone : tableau détaillé réservé à l'ordinateur",
      );
      assert.equal(
        await p.locator("nav[aria-label='Sections HACCP']").isVisible(),
        false,
        "accueil HACCP téléphone : pas d'onglets en haut",
      );
      await p.locator("[data-more-phone] summary").waitFor();
      const words = await p.evaluate(
        () =>
          document
            .querySelector("main")
            .innerText.split(/\s+/)
            .filter((w) => /\p{L}|\d/u.test(w)).length,
      );
      assert.ok(words <= 150, `accueil HACCP téléphone : ${words} mots (150 au plus)`);
      await ctx.close();
    },
  );

  await step(
    "HACCP : téléphone appairé qui ouvre directement l'HACCP de l'établissement, sans code ni salarié",
    async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "fr-FR" });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(BASE + "/");
      await p.goto(BASE + "/haccp");
      await pickBrasserie(p);
      await p.locator("[data-module-tile]").first().waitFor();
      assert.equal(await p.locator("[data-module-tile]").count(), 6);
      const est = new URL(p.url()).searchParams.get("e");
      await p.goto(BASE + "/haccp/appareils" + (est ? `?e=${est}` : ""));
      await p.fill('input[name="name"]', "Téléphone cuisine (e2e)");
      await p.click('button:has-text("Créer le code")');
      const code = await p.locator("[data-pairing-code]").getAttribute("data-pairing-code");
      await shot(p, "74-haccp-appareils");
      await ctx.close();

      const phone = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
      const m = await phone.newPage();
      await m.goto(BASE + "/tablette?code=" + code);
      await m.click('button:has-text("Relier l\'appareil")');
      // Aucun code : l'HACCP s'ouvre directement, puis le prénom est demandé d'un appui (HX-10, v0.618.2).
      await m.waitForURL(/\/haccp$/);
      await m.locator("[data-haccp-gate]").waitFor();
      assert.equal(await m.locator("[data-tablet-home]").count(), 0, "tablette HACCP : pas d'accueil avant le prénom");
      await shot(m, "75a-haccp-qui-etes-vous");
      await m.locator("[data-haccp-gate-person]").first().click();
      await m.locator("[data-tablet-home]").waitFor();
      await m.locator("[data-haccp-who] [aria-pressed=true]").waitFor();
      assert.equal(await m.locator("[data-module-tile]").count(), 6);
      const overflow = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `accueil HACCP téléphone : pas de défilement horizontal (${overflow} px)`);
      await shot(m, "75-haccp-telephone-direct");
      // C01-033 : tablette posée en paysage, « Enregistrer les relevés » reste au-dessus de la barre du bas.
      await m.setViewportSize({ width: 1280, height: 800 });
      await m.goto(BASE + "/haccp/releves");
      await m.locator("[data-round-sticky]").waitFor();
      const [save, bar] = await Promise.all([
        m.locator("[data-round-sticky] button[type=submit]").boundingBox(),
        m.locator("[data-tablet-tabs]").boundingBox(),
      ]);
      assert.ok(
        save.y + save.height <= bar.y,
        "tablette en paysage : bouton d'enregistrement caché par la barre du bas",
      );
      await m.setViewportSize(devices["iPhone 13"].viewport);
      // Le reste d'ALTAIR reste fermé sur cet appareil.
      await m.goto(BASE + "/equipe");
      await m.waitForURL(/\/haccp$/);
      await m.goto(BASE + "/tablette");
      await m.waitForURL(/\/haccp$/);
      await m.goto(BASE + "/haccp/appareils");
      await m.waitForURL(/\/haccp$/);
      // v0.267 : l'application d'un autre module demande sa propre connexion (icône séparée sur le même téléphone).
      for (const other of ["/achats/accueil", "/pointeuse"]) {
        await m.goto(BASE + other);
        await m.waitForURL(new RegExp(`/login\\?suite=${encodeURIComponent(other)}$`));
      }
      if (await m.locator('a[href^="/achats"], a[href^="/pointeuse"], a[href="/haccp/appareils"]').count())
        throw new Error("Tablette HACCP : lien vers un autre module");
      await phone.close();
    },
  );

  await step(
    "Achats : une page « Tablettes et téléphones », l'appareil lié s'ouvre directement sur les achats ; l'ancienne page générale renvoie au module",
    async () => {
      const ctx = await browser.newContext({ locale: "fr-FR" });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(BASE + "/");
      await p.goto(BASE + "/tablettes");
      await p.waitForURL(/\/haccp\/appareils/);
      await p.goto(BASE + "/achats/appareils");
      await pickBrasserie(p);
      await p.fill('input[name="name"]', "Réserve (e2e)");
      await p.click('button:has-text("Créer le code")');
      const code = await p.locator("[data-pairing-code]").getAttribute("data-pairing-code");
      await ctx.close();

      const tab = await browser.newContext({ ...devices["iPad Mini"], locale: "fr-FR" });
      const m = await tab.newPage();
      await m.goto(BASE + "/tablette?code=" + code);
      await m.click('button:has-text("Relier l\'appareil")');
      await m.waitForURL(/\/achats\/accueil$/);
      await m.locator('[data-tablet="achats"]').waitFor();
      await shot(m, "75b-achats-tablette-direct");
      await m.goto(BASE + "/equipe");
      await m.waitForURL(/\/achats\/accueil$/);
      await m.goto(BASE + "/haccp");
      await m.waitForURL(/\/login\?suite=%2Fhaccp$/);
      // Son module seul : pas de gestion des appareils depuis l'appareil, ni de lien vers un autre module (v0.213).
      await m.goto(BASE + "/achats/appareils");
      await m.waitForURL(/\/achats\/accueil$/);
      await m.goto(BASE + "/pointeuse");
      await m.waitForURL(/\/login\?suite=%2Fpointeuse$/);
      await m.goto(BASE + "/achats/accueil");
      if (
        await m
          .locator(
            'a[href="/achats/appareils"], a[href^="/haccp"], a[href^="/pointeuse"], a[href^="/planning"], a[href^="/equipe"]',
          )
          .count()
      )
        throw new Error("Tablette Achats : lien vers un autre module");
      await tab.close();
    },
  );

  await step(
    "même téléphone appairé en Achats puis en HACCP : chaque module garde son appairage (v0.253)",
    async () => {
      const ctx = await browser.newContext({ locale: "fr-FR" });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(BASE + "/");
      const newCode = async (url, name) => {
        await p.goto(BASE + url);
        await pickBrasserie(p);
        await p.fill('input[name="name"]', name);
        await p.click('button:has-text("Créer le code")');
        return p.locator("[data-pairing-code]").getAttribute("data-pairing-code");
      };
      const achatsCode = await newCode("/achats/appareils", "Téléphone double Achats (e2e)");
      const haccpCode = await newCode("/haccp/appareils", "Téléphone double HACCP (e2e)");
      await ctx.close();

      const phone = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
      const m = await phone.newPage();
      await m.goto(BASE + "/tablette?code=" + achatsCode);
      await m.click('button:has-text("Relier l\'appareil")');
      await m.waitForURL(/\/achats\/accueil$/);
      // QR code HACCP scanné ensuite : le formulaire s'affiche (avant : retour direct sur Achats).
      await m.goto(BASE + "/tablette?code=" + haccpCode);
      await m.click('button:has-text("Relier l\'appareil")');
      await m.waitForURL(/\/haccp$/);
      // HX-10 (v0.618.2) : prénom obligatoire, un appui.
      await m.locator("[data-haccp-gate-person]").first().click();
      await m.locator("[data-tablet-home]").waitFor();
      assert.equal(await m.locator('link[rel="manifest"]').getAttribute("href"), "/api/pwa/haccp");
      // v0.258 puis UX-14 (v0.475) : zoom impossible sur un appareil appairé (rendu au site dans le navigateur).
      const vp = await m.locator('meta[name="viewport"]').getAttribute("content");
      assert.match(vp, /maximum-scale=1/);
      assert.match(vp, /user-scalable=no/);
      assert.equal(await m.evaluate(() => getComputedStyle(document.documentElement).touchAction), "manipulation");
      // Les deux modules restent ouverts, chacun sur sa page ; le reste d'ALTAIR reste fermé.
      await m.goto(BASE + "/achats/accueil");
      await m.locator('[data-tablet="achats"]').waitFor();
      await m.goto(BASE + "/haccp");
      await m.locator("[data-tablet-home]").waitFor();
      await m.goto(BASE + "/equipe");
      await m.waitForURL(/\/(haccp|achats\/accueil)$/);
      // v0.267 : sur ce même téléphone appairé, l'application Mon planning a sa propre connexion et y revient.
      await m.goto(BASE + "/mon-planning");
      await m.waitForURL(/\/login\?suite=%2Fmon-planning$/);
      await m.fill("#email", "demo.direction@altair.local");
      await m.fill("#password", PW);
      await m.click("button[type=submit]");
      await m.waitForURL(/\/mon-planning$/);
      await m.goto(BASE + "/haccp");
      await m.locator("[data-tablet-home]").waitFor();
      await m.goto(BASE + "/mon-planning");
      // C13-100 : une saisie coupée ne reste pas dans l'onglet après une déconnexion voulue (elle attend après une session expirée).
      await m.evaluate(() =>
        sessionStorage.setItem(
          "altair:saisie-gardee",
          JSON.stringify({ path: "/x", owner: "x", at: Date.now(), ids: "", bouton: "", champs: [] }),
        ),
      );
      await m.click('button[aria-label="Se déconnecter"]:visible');
      await m.waitForURL(/\/login\?suite=%2Fmon-planning&quitte=1$/);
      await m.waitForFunction(() => sessionStorage.getItem("altair:saisie-gardee") === null);
      await phone.close();
    },
  );
  state.e2eSupplier = e2eSupplier;
}

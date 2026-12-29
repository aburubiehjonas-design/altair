import assert from "node:assert/strict";
import { BASE, PW, acceptNextConfirm, setCentralPurchasing } from "../lib.mjs";

/** Parcours e2e › RH et mobile : rôles, congés, notifications, 320 px. Lancé par tests/e2e/smoke.mjs. */
export default async function parcours({ browser, step, shot, loginAs }) {
  await step("rôles : le propriétaire ajoute puis retire la banque au gérant", async () => {
    const g = await loginAs("demo.direction@altair.local");
    await g.page.waitForURL(BASE + "/");
    // Audit Réglages lot 2 : un seul écran d'accès par personne, le réglage fin replié dessous.
    await g.page.goto(BASE + "/administration/membres");
    // Contrôle de nuit du 25/12 : au téléphone, « Gérer l'accès » se réduisait à une flèche de 16 px.
    const ecran = g.page.viewportSize();
    await g.page.setViewportSize({ width: 390, height: 844 });
    const cible = await g.page.locator("[data-manage-access]").first().boundingBox();
    assert.ok(
      cible && Math.min(cible.width, cible.height) >= 44,
      `« Gérer l'accès » trop petit au téléphone : ${cible?.width}×${cible?.height}`,
    );
    if (ecran) await g.page.setViewportSize(ecran);
    await g.page.locator('[data-member="demo.gerant@altair.local"] [data-manage-access]').click();
    await g.page.waitForURL(/\/administration\/membres\//);
    await g.page.waitForLoadState("networkidle");
    if ((await g.page.locator("[data-fine-access]").getAttribute("open")) === null)
      await g.page.locator("[data-custom-access]").click();
    // Audit 360°, chantier 11 : ouvert, le réglage fin poussait la page de 200 px (liste des profils au libellé très long).
    const taille = g.page.viewportSize();
    await g.page.setViewportSize({ width: 1024, height: 768 });
    const deborde = await g.page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    assert.ok(deborde <= 1, `le réglage fin déborde de ${deborde} px`);
    if (taille) await g.page.setViewportSize(taille);
    const box = g.page.locator('[data-permission="bank.view"] input');
    assert.equal(await box.isChecked(), false);
    // C07-143 : droits repliés par module ; les cases des groupes fermés partent aussi (« 1 ajouté », rien de retiré).
    const groupe = g.page.locator("[data-rights-group]", { has: g.page.locator('[data-permission="bank.view"]') });
    assert.equal(await groupe.getAttribute("open"), null, "un groupe identique au rôle reste replié");
    await groupe.locator("summary").click();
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
    // C07-163 : le réglage fin s'ouvre replié, son titre annonce l'écart avec le rôle.
    await g.page.locator("[data-custom-access]", { hasText: /1/ }).click();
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

  await step("compteurs de congés : tableau, détail, reprise et export", async () => {
    const { ctx, page: p } = await loginAs("demo.direction@altair.local");
    await p.waitForURL(BASE + "/");
    await p.goto(BASE + "/equipe/conges?c=tous");
    const table = p.locator("[data-leave-table]");
    await table.waitFor();
    // C02-194 : sur tablette, les dernières colonnes (« Voir le détail », invitation) étaient hors de l'écran.
    const avant = p.viewportSize();
    for (const [url, cadre] of [
      ["/equipe", "[data-team-list]"],
      ["/equipe/conges", "div:has(> [data-leave-table])"],
    ])
      for (const taille of [
        { width: 768, height: 1024 },
        { width: 1024, height: 768 },
      ]) {
        await p.setViewportSize(taille);
        await p.goto(BASE + url);
        const reste = await p
          .locator(cadre)
          .first()
          .evaluate((e) => e.scrollWidth - e.clientWidth);
        assert.ok(reste <= 1, `${url} : ${reste} px cachés à ${taille.width} px`);
      }
    // Feuille de présence du mois (C02-200) : les 31 jours tiennent sur un ordinateur portable.
    await p.setViewportSize({ width: 1366, height: 768 });
    await p.goto(BASE + "/rh/presence?vue=mois");
    const mois = p.locator("div:has(> [data-presence-month])").first();
    const cache = await mois.evaluate((e) => e.scrollWidth - e.clientWidth);
    assert.ok(cache <= 1, `feuille de présence : ${cache} px cachés à 1366 px`);
    // C02-306 : sur tablette, où le mois défile, il s'ouvre sur aujourd'hui.
    await p.setViewportSize({ width: 768, height: 1024 });
    await p.goto(BASE + "/rh/presence?vue=mois");
    await p.waitForFunction(() => {
      const jour = document.querySelector("[data-presence-month] [aria-current=date]").getBoundingClientRect();
      const cadre = document.querySelector("div:has(> [data-presence-month])").getBoundingClientRect();
      return jour.left >= cadre.left && jour.right <= cadre.right + 1;
    });
    // C02-305 : les six onglets de la fiche se voient sans défiler, du téléphone à l'ordinateur.
    await p.goto(BASE + "/equipe");
    const fiche = await p.locator('main a[href^="/equipe/"]').evaluateAll((l) => {
      const href = l.map((x) => x.getAttribute("href")).find((h) => /^\/equipe\/[0-9a-f-]{36}/.test(h));
      return href.split("?")[0];
    });
    for (const width of [320, 390, 768, 1024, 1280]) {
      await p.setViewportSize({ width, height: 800 });
      await p.goto(BASE + fiche);
      const onglets = p.getByRole("navigation", { name: "Sections de la fiche" });
      const caches = await onglets.evaluate((n) => {
        const r = n.getBoundingClientRect();
        const liens = [...n.querySelectorAll("a")].map((x) => x.getBoundingClientRect());
        return liens.length === 6 ? liens.filter((x) => x.right > r.right || x.left < r.left).length : -1;
      });
      assert.equal(caches, 0, `onglets de la fiche à ${width} px`);
    }
    await p.setViewportSize({ width: 1366, height: 768 });
    // C02-204 : une colonne vide pour toute l'équipe n'est pas montrée, une phrase le dit.
    await p.goto(BASE + "/pointeuse/paie");
    const paie = await p.locator("[data-payroll]").evaluate((t) => {
      const titres = [...t.querySelectorAll("thead th")].map((x) => x.textContent.trim());
      const lignes = [...t.querySelectorAll("tbody tr")];
      return ["Complém. +10 %", "Complém. +25 %", "Repas"].map((titre) => {
        const i = titres.indexOf(titre);
        return { titre, montree: i >= 0, remplie: lignes.some((l) => l.cells[i] && !("vide" in l.cells[i].dataset)) };
      });
    });
    const [c10, c25, repas] = paie;
    assert.equal(c10.montree, c25.montree, "les deux colonnes d'heures complémentaires vont ensemble");
    if (c10.montree) assert.ok(c10.remplie || c25.remplie, "colonnes d'heures complémentaires vides");
    if (repas.montree) assert.ok(repas.remplie, "colonne Repas vide");
    assert.equal(
      await p.locator("[data-paie-colonnes-vides]").count(),
      c10.montree && repas.montree ? 0 : 1,
      "colonne absente sans explication",
    );
    // C02-207 : sur grand écran, DPAE à côté des mentions, trames sur toute la largeur.
    await p.goto(BASE + "/equipe/employeur");
    const [mentions, dpae, trames] = await Promise.all(
      ["#mentions-employeur", "#dpae-urssaf", "#trames-contrat"].map((x) => p.locator(x).boundingBox()),
    );
    assert.ok(Math.abs(mentions.y - dpae.y) <= 1 && dpae.x > mentions.x + mentions.width, "DPAE sous les mentions");
    assert.ok(trames.width > mentions.width * 1.5, "trames restées dans une demi-largeur");
    await p.goto(BASE + "/equipe/conges");
    if (avant) await p.setViewportSize(avant);
    const row = table.locator("tr[data-leave-row]").filter({ hasNotText: "Non concerné" }).first();
    await row.getByRole("link", { name: "Voir le détail" }).click();
    await p.locator("[data-leave-detail]").waitFor();
    // C02-206 : un compteur de repos sans objet est dit en une phrase, jamais quatre zéros.
    const zeros = await p.getByText("Reprises", { exact: true }).count();
    assert.equal(await p.locator("[data-repos-sans-objet]").count(), zeros ? 0 : 1);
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
    await g.page.getByText(/Essai envoyé\s: cloche/).waitFor();
    await g.page.reload();
    assert.equal(await g.page.getByLabel("Bulletins de paie et documents : E-mail").isChecked(), true);
    await shot(g.page, "73-notifications-preferences");
    await g.page.goto(BASE + "/notifications");
    await g.page.getByText("Notification d'essai").first().waitFor();
    // v0.901 : la cloche suit la lecture sans recharger, une ligne se supprime seule, « Mon espace » a la même liste.
    await g.page.locator('[data-bell="0"]').first().waitFor();
    const lines = g.page.locator("[data-notif]", { hasText: "Notification d'essai" });
    await lines.first().locator("[data-notif-delete]").click();
    await lines.first().waitFor({ state: "detached" });
    await g.page.goto(BASE + "/mon-planning/notifications/reglages");
    await g.page.getByLabel("La nuit, seulement les urgences").waitFor();
    // v0.569 : « Historique des envois » et « Modèles » retirés ; les anciennes adresses mènent aux préférences (Mon compte).
    await g.page.goto(BASE + "/notifications/modeles");
    await g.page.waitForURL(/\/notifications\/preferences$/);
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
    // Audit 360°, chantier 11 : le bandeau du haut reste en place au défilement (il partait depuis la v0.753).
    await p.goto(BASE + "/achats/catalogue");
    await p.evaluate(() => window.scrollTo(0, 600));
    await p.waitForFunction(() => window.scrollY > 200);
    const haut = await p.evaluate(() => document.querySelector("header.brand-stripe").getBoundingClientRect().top);
    assert.equal(haut, 0, "le bandeau du haut reste visible au défilement");
    // Audit 360°, chantier 05 : au clavier, Échap referme la liste des pages et rend la main au bouton.
    await p.goto(BASE + "/administratif/controles");
    const pages = p.locator("[data-subnav-picker] [aria-expanded]");
    await pages.click();
    await p.waitForSelector("[data-subnav-picker] nav");
    await p.keyboard.press("Escape");
    await p.waitForSelector("[data-subnav-picker] nav", { state: "detached" });
    assert.ok(await pages.evaluate((b) => b === document.activeElement), "le bouton des pages reprend le clavier");
    // Audit 360°, chantier 11 : texte du téléphone réglé à 200 %, aucune page ne glisse de côté.
    const cdp = await ctx.newCDPSession(p);
    await cdp.send("Page.enable");
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
    for (const u of ["/", "/achats/accueil", "/administratif/objectif", "/menus/nouvelle", "/altair-pdf"]) {
      await p.goto(BASE + u);
      const large = await p.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(large <= 392, `${u}, texte à 200 % : défilement horizontal (${large}px)`);
    }
    // Audit 360°, chantier 17 : petit iPhone, texte au maximum (160 %, posé sur la page par la mise en page racine).
    await cdp.send("Page.setFontSizes", { fontSizes: { standard: 16, fixed: 13 } });
    await p.setViewportSize({ width: 320, height: 568 });
    await p.addInitScript(() => {
      const grossir = () => document.documentElement?.style.setProperty("font-size", "25.6px");
      grossir();
      document.addEventListener("DOMContentLoaded", grossir);
    });
    await p.goto(BASE + "/haccp/releves");
    const page320 = await p.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(page320 <= 321, `petit iPhone, texte à 160 % : défilement horizontal (${page320}px)`);
    await p.click("[data-help-trigger=line]");
    await p.waitForSelector("[data-page-guides]");
    const croix = await p.locator("[data-page-help] button[aria-label^=Fermer]").boundingBox();
    assert.ok(croix.x + croix.width <= 321, "la croix du volet d'aide reste dans l'écran");
    // La phrase d'en-tête, coupée ou masquée au téléphone, se lit en entier dans le volet.
    const phrase = (await p.locator("[data-page-desc]").first().textContent()).trim();
    assert.equal((await p.locator("[data-page-intro]").textContent()).trim(), phrase);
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
        if (code === "haccp") {
          // C18-043 : Mon compte n'avait qu'un encadré vide sous « Mon établissement », et plus de fermeture du compte.
          // Propriétaire ordinaire : le compte de démonstration quitte l'équipe achats ALTAIR le temps du contrôle.
          await setCentralPurchasing(false);
          try {
            await p.goto(BASE + "/profil");
            await p.locator("[data-my-data-group]").waitFor();
            assert.equal(await p.locator("[data-establishment-group]").count(), 0, "aucun groupe vide");
            assert.equal(await p.locator("[data-install-card]").count(), 0, "déjà dans l'application");
            await p.locator("[data-close-account]").click();
            await p.waitForURL((u) => u.pathname === "/hors-application" && !!u.searchParams.get("page"));
          } finally {
            await setCentralPurchasing(true);
          }
        }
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
        hasTouch: true,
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
      // Tour 25 : « retour » ferme le menu ouvert au lieu de quitter la page ; une page choisie dans le menu le ferme.
      const menu = p.locator("#nav-toggle:checked");
      await p.locator("[data-module-more]").click();
      await menu.waitFor({ state: "attached" });
      await p.waitForFunction(() => window.history.state?.fenetreOuverte);
      await p.evaluate(() => window.history.back());
      await menu.waitFor({ state: "detached" });
      assert.equal(new URL(p.url()).pathname, "/achats/accueil", "retour : la page reste ouverte");
      // C11-187 : le menu du compte aussi.
      const compte = p.locator('button[aria-haspopup="menu"]');
      await compte.click();
      await p.locator('[role="menu"]').waitFor();
      await p.waitForFunction(() => window.history.state?.fenetreOuverte);
      await p.evaluate(() => window.history.back());
      await p.locator('[role="menu"]').waitFor({ state: "detached" });
      assert.equal(new URL(p.url()).pathname, "/achats/accueil", "retour : le menu du compte se ferme seul");
      await p.locator("[data-module-more]").click();
      await p.locator('aside a[href="/fournisseurs"]').first().click();
      await p.waitForURL((u) => u.pathname === "/fournisseurs");
      await menu.waitFor({ state: "detached" });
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
      // Audit 360°, chantier 11 : la cloche ajoutée à « Mon espace » poussait « Déconnexion » hors d'un écran de 320 px.
      await q.setViewportSize({ width: 320, height: 640 });
      await q.goto(BASE + "/mon-planning/heures");
      await q.locator("[data-deconnexion] button:visible").waitFor();
      const ew = await q.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(ew <= 320, `Mon espace : défilement horizontal ${ew}px`);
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

  await step("Clavier : le curseur reste sur place quand le bouton choisi disparaît (C11-192)", async () => {
    const g = await loginAs("demo.direction@altair.local");
    await g.page.waitForURL((u) => !u.pathname.startsWith("/login"));
    await g.page.goto(BASE + "/achats/avoirs/nouvelle", { waitUntil: "networkidle" });
    const retirer = g.page.locator("main").getByRole("button", { name: /^Retirer la ligne/ });
    await g.page.getByRole("button", { name: /^Ajouter une ligne/ }).click();
    const avant = await retirer.count();
    await retirer.last().focus();
    await g.page.keyboard.press("Enter");
    await g.page.waitForFunction(() => document.activeElement?.closest("main") !== null, null, { timeout: 8000 });
    assert.equal(await retirer.count(), avant - 1);
    await g.ctx.close();
  });
}

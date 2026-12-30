import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { BASE, PW } from "../lib.mjs";

/** Parcours e2e › Accès : connexion, icône de module, mot de passe. Lancé par tests/e2e/smoke.mjs. */
export default async function parcours({ browser, step, shot, loginAs }) {
  await step("fichiers de la page perdus une fois : la connexion marche quand même (C12-395)", async () => {
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    const perdus = new Set();
    // Chaque script de la page échoue à la première demande, comme pendant un redémarrage du serveur.
    await p.route("**/_next/static/**/*.js*", (r) => {
      const url = r.request().url();
      if (perdus.has(url)) return r.continue();
      perdus.add(url);
      return r.fulfill({ status: 502, body: "" });
    });
    await p.goto(BASE + "/login");
    await p.fill("#email", "demo.direction@altair.local");
    await p.fill("#password", PW);
    await p.click("button[type=submit]");
    await p.waitForURL(BASE + "/").catch(async (e) => {
      const etat = await p.evaluate(() => ({
        active: Object.keys(document).some((k) => k.startsWith("__reactContainer$")),
        etat: document.readyState,
        email: document.querySelector("#email")?.value.length,
        scripts: document.querySelectorAll("script[src]").length,
      }));
      assert.fail(`page restée sur la connexion : ${JSON.stringify(etat)}, ${perdus.size} perdus (${e.message})`);
    });
    assert.ok(perdus.size > 5, "les scripts de la page ont bien été perdus une fois");
    await ctx.close();
  });

  await step("page reçue en deux morceaux, scripts perdus avant la suite : elle repart seule (C12-395)", async () => {
    // Next place ses scripts en tête : sur un réseau lent, ils échouaient avant que la reprise soit là pour le voir.
    const perdus = new Set();
    const cible = new URL(BASE);
    const relais = createServer((q, r) => {
      const url = q.url.split("?")[0];
      if (/^\/_next\/static\/.*\.js$/.test(url) && !perdus.has(url)) {
        perdus.add(url);
        return r.writeHead(502).end();
      }
      const headers = { ...q.headers, "accept-encoding": "identity" };
      const suite = request({ host: cible.hostname, port: cible.port, path: q.url, method: q.method, headers }, (s) => {
        r.writeHead(s.statusCode, s.rawHeaders);
        if (url !== "/login" || q.method !== "GET") return s.pipe(r);
        let html = "";
        s.setEncoding("utf8");
        s.on("data", (d) => (html += d));
        s.on("end", () => {
          const coupe = html.indexOf('<meta name="theme-color"');
          r.write(html.slice(0, coupe));
          setTimeout(() => r.end(html.slice(coupe)), 500);
        });
      });
      suite.on("error", () => r.destroy());
      q.pipe(suite);
    });
    await new Promise((ok) => relais.listen(0, ok));
    const ctx = await browser.newContext();
    try {
      const adresse = `http://localhost:${relais.address().port}`;
      const p = await ctx.newPage();
      await p.goto(adresse + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(adresse + "/");
      assert.ok(perdus.size > 5, "les scripts de la page ont bien été perdus une fois");
    } finally {
      await ctx.close();
      relais.closeAllConnections();
      relais.close();
    }
  });

  await step("site public : le menu du haut ne passe pas sous « Connexion » (v0.512)", async () => {
    // Bug v0.499 : à partir de 1536 px, les marges « 2xl » élargissaient le menu au-delà de la colonne de 1240 px et
    // « FAQ » s'affichait sous « Connexion ». Le dernier lien du menu doit finir avant le début des boutons de droite.
    for (const width of [1280, 1440, 1536, 1920]) {
      const ctx = await browser.newContext({ viewport: { width, height: 800 } });
      const p = await ctx.newPage();
      await p.goto(BASE + "/decouvrir");
      const gap = await p.evaluate(() => {
        const items = [...document.querySelectorAll('header nav[aria-label="Navigation principale"] > *')];
        const right = document.querySelector('header nav[aria-label="Navigation principale"] + div');
        return right.getBoundingClientRect().left - Math.max(...items.map((e) => e.getBoundingClientRect().right));
      });
      assert.ok(gap >= 0, `menu du haut chevauche « Connexion » de ${-gap} px à ${width} px`);
      await ctx.close();
    }
  });

  await step("site public : texte agrandi ou page traduite, le menu ☰ remplace la barre trop large", async () => {
    // Signalé le 21/12 sur PC : les liens du menu passaient sous « Connexion » dès que le texte prenait plus de place.
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 800 } });
    const p = await ctx.newPage();
    await p.goto(BASE + "/decouvrir");
    const burger = p.getByRole("button", { name: "Ouvrir le menu" });
    const nav = p.locator('header nav[aria-label="Navigation principale"]');
    assert.equal(await burger.isVisible(), false, "le bouton ☰ ne doit pas s'afficher quand la barre tient");
    await p.waitForLoadState("networkidle");
    // Par le style : un texte ajouté à la main était remis à l'origine quand React finissait de démarrer juste après.
    await p.addStyleTag({ content: 'header nav[aria-label="Navigation principale"] > a { letter-spacing: 1em }' });
    await burger.waitFor({ state: "visible" });
    assert.equal(await nav.isVisible(), false, "la barre trop large doit laisser la place au bouton ☰");
    await burger.click();
    await p.getByRole("navigation", { name: "Menu", exact: true }).waitFor({ state: "visible" });
    await ctx.close();
  });

  await step(
    "site public : menu ☰ ouvert, une tablette tournée ou un lien de la page même ne bloque pas (C12-313)",
    async () => {
      const ctx = await browser.newContext({ viewport: { width: 1024, height: 1366 } });
      const p = await ctx.newPage();
      await p.goto(BASE + "/decouvrir/demonstration", { waitUntil: "networkidle" });
      const burger = p.getByRole("button", { name: "Ouvrir le menu" });
      const drawer = p.getByRole("navigation", { name: "Menu", exact: true });
      await burger.click();
      await drawer.waitFor({ state: "visible" });
      await p.setViewportSize({ width: 1366, height: 1024 });
      await drawer.waitFor({ state: "detached" });
      // Le style masque le tiroir un instant avant que React le retire : on attend que la page soit vraiment libérée.
      await p
        .waitForFunction(() => document.body.style.overflow === "", null, { timeout: 5_000 })
        .catch(() => assert.fail("la page ne défile plus après rotation"));
      // C12-314 : le lien de la page déjà ouverte referme aussi le menu.
      await p.setViewportSize({ width: 390, height: 844 });
      await burger.click();
      await drawer.getByRole("link", { name: "Démonstration" }).click();
      await drawer.waitFor({ state: "detached" });
      await ctx.close();
    },
  );

  await step("offre payante masquée : aucun prix sur le site, inscription sans paiement", async () => {
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    for (const path of [
      "/",
      "/decouvrir/faq",
      "/decouvrir/demonstration",
      "/inscription",
      "/cgu",
      "/confidentialite",
    ]) {
      await p.goto(BASE + path);
      const text = await p.locator("body").innerText();
      assert.doesNotMatch(text, /249|298,80|places? restante|période gratuite|essai gratuit|prélèvement SEPA/i, path);
      assert.equal(await p.locator('a[href="/decouvrir/tarifs"]').count(), 0, path);
    }
    await p.goto(BASE + "/decouvrir/tarifs");
    assert.match(p.url(), /\/decouvrir$/);
    await ctx.close();
  });

  await step("redirection vers /login sans session", async () => {
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    await p.goto(BASE + "/finance/resultat");
    // v0.224 : la page demandée est gardée pour y revenir après la connexion.
    assert.match(p.url(), /\/login\?suite=%2Ffinance%2Fresultat$/);
    await shot(p, "01-login");
    await ctx.close();
  });

  await step("icône d'un module : manifeste propre et retour sur le module après connexion", async () => {
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    const res = await p.request.get(BASE + "/api/pwa/haccp");
    assert.equal(res.status(), 200);
    const m = await res.json();
    assert.equal(m.id, "/app/haccp");
    assert.equal(m.start_url, "/haccp");
    await p.goto(BASE + "/haccp");
    assert.match(p.url(), /\/login\?suite=%2Fhaccp$/);
    await p.fill("#email", "demo.direction@altair.local");
    await p.fill("#password", PW);
    await p.click("button[type=submit]");
    await p.waitForURL(BASE + "/haccp");
    assert.equal(await p.locator('link[rel="manifest"]').getAttribute("href"), "/api/pwa/haccp");
    await ctx.close();
  });

  await step("déconnexion puis reconnexion sans actualiser : l'accueil s'affiche en entier (v0.798.2)", async () => {
    // Bug v0.686 : la feuille du site public restait devant celle de l'application (tiroir du téléphone affiché, page vide).
    const ctx = await browser.newContext({ viewport: { width: 1300, height: 800 } });
    const p = await ctx.newPage();
    const login = async () => {
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.locator(".app-grid").waitFor();
    };
    await p.goto(BASE + "/login");
    await p.waitForLoadState("networkidle");
    await login();
    await p.waitForLoadState("networkidle");
    await p.evaluate(() => document.querySelector("[data-drawer-logout]").form.requestSubmit());
    await p.locator(".site").waitFor();
    await p.locator('a[href="/login"]:visible').first().click();
    await p.waitForURL("**/login");
    await login();
    assert.equal(
      await p.locator("[data-drawer-logout]").isVisible(),
      false,
      "tiroir du téléphone caché sur ordinateur",
    );
    const top = await p.locator("#contenu").evaluate((e) => e.getBoundingClientRect().top);
    assert.ok(top < 150, `le contenu commence en haut de l'écran (${top} px)`);
    await ctx.close();
  });

  await step("mot de passe erroné refusé avec message", async () => {
    const { ctx, page } = await loginAs("demo.direction@altair.local", "mauvais-mot-de-passe-1");
    await page.getByText("Identifiant ou mot de passe incorrect, ou trop d").waitFor();
    await page.getByRole("link", { name: "Mot de passe oublié ?" }).click();
    await page.waitForURL(BASE + "/mot-de-passe-oublie");
    await page.locator("#email").fill("personne@exemple.invalid");
    await page.getByRole("button", { name: "Recevoir le lien" }).click();
    await page.locator("[data-forgot-done]").waitFor();
    await page.goto(BASE + "/reinitialiser#jeton=jeton-invalide");
    await page.getByText("Ce lien n'est plus valable").waitFor();
    await ctx.close();
  });
}

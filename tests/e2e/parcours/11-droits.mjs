import assert from "node:assert/strict";
import { BASE, PW, setCentralPurchasing } from "../lib.mjs";

/** Parcours e2e › Droits : lecture seule, gérant restreint, design, console de la plateforme. Lancé par tests/e2e/smoke.mjs. */
export default async function parcours({ browser, step, loginAs }) {
  await step("isolation par restaurant active sur le serveur construit (ARC-07)", async () => {
    // tenant.ts lit la mémoire de requête interne de Next.js : une mise à jour de Next qui la change ferait retomber
    // les requêtes sur le rôle propriétaire, sans erreur. La sonde (CI seulement) montre le rôle vu par une vraie requête.
    const anonyme = await browser.newContext();
    assert.equal((await anonyme.request.get(BASE + "/api/diag/isolation")).status(), 401);
    await anonyme.close();
    const { ctx, page } = await loginAs("demo.direction@altair.local");
    await page.waitForURL(BASE + "/");
    const res = await page.request.get(BASE + "/api/diag/isolation");
    assert.equal(res.status(), 200);
    const { expectedOrg, connections } = await res.json();
    assert.ok(expectedOrg);
    for (const c of connections) assert.deepEqual(c, { role: "altair_tenant", org: expectedOrg });
    await ctx.close();
  });

  await step("lecture seule : pas d'import ni de saisie, accès refusé à l'URL directe d'action", async () => {
    const { ctx, page } = await loginAs("demo.lecture@altair.local");
    await page.waitForURL(BASE + "/");
    await page.goto(BASE + "/ventes");
    await page.getByText("Votre rôle permet la consultation mais pas l'import.").waitFor();
    await page.goto(BASE + "/finance/charges");
    await page.getByText("Votre rôle ne permet pas de saisir des charges.").waitFor();
    assert.equal(await page.getByText("Supprimer").count(), 0);
    await ctx.close();
  });

  await step("gérant restreint : ne voit que son établissement", async () => {
    const { ctx, page } = await loginAs("demo.gerant@altair.local");
    await page.waitForURL(BASE + "/");
    await page.goto(BASE + "/haccp/historique");
    // Un seul restaurant autorisé : pas de liste (tour 119 de l'appli Commande), le filtre envoie toujours le sien.
    const own = async () => {
      await page.locator("#f-from").waitFor();
      assert.equal(await page.locator("#f-e").count(), 0);
      assert.equal(await page.locator("main").getByText("Brasserie Démo").count(), 0);
      return page.locator('form:has(#f-from) input[name="e"]').inputValue();
    };
    const mine = await own();
    assert.match(mine, /^[0-9a-f-]{36}$/);
    await page.goto(BASE + "/administration");
    assert.equal(await page.getByText("Brasserie Démo", { exact: true }).count(), 0);
    await page.goto(BASE + "/haccp/historique?e=00000000-0000-0000-0000-000000000000");
    assert.equal(await own(), mine);
    await ctx.close();
  });

  await step("recherche Ctrl K (UX-05) : pages et fiches selon les droits, raccourcis, « Vos pages »", async () => {
    const d = await loginAs("demo.direction@altair.local");
    await d.page.waitForURL(BASE + "/");
    await d.page.goto(BASE + "/equipe");
    // « Vos pages » s'enregistre une fois la page affichée (effet côté navigateur) : attendre avant de repartir.
    await d.page.locator("main h1").first().waitFor();
    await d.page.waitForFunction(() =>
      Object.keys(localStorage).some(
        (k) => k.startsWith("altair:vos-pages:") && localStorage.getItem(k)?.includes("/equipe"),
      ),
    );
    await d.page.goto(BASE + "/");
    // La loupe d'abord (le clic attend que la page soit prête), le clavier ensuite.
    await d.page.locator("[data-quick-search-open]").click();
    const box = d.page.locator("dialog[data-quick-search]");
    await box.waitFor();
    // « Vos pages » (UX-34) : la dernière page du menu ouverte est proposée avant toute frappe.
    await box.locator('[data-quick-row="recent"]').filter({ hasText: "Équipe" }).first().waitFor();
    await box.getByRole("combobox").fill("camille");
    await box.locator('[data-quick-row="result"]').filter({ hasText: "Camille" }).first().waitFor();
    // Audit 360° (chantier 08, tour 4) : une recherche sans résultat le dit ; la ligne choisie aux flèches reste visible.
    await box.getByRole("combobox").fill("zzqx");
    await box.locator("[data-quick-notice]").filter({ hasText: "Aucun résultat" }).waitFor();
    // Tour 8 : une faute de frappe propose le mot connu le plus proche.
    await box.getByRole("combobox").fill("buerre");
    await box.locator('[data-quick-row="all"]').filter({ hasText: "Vouliez-vous dire « beurre »" }).waitFor();
    // Tour 32 : réseau coupé, la fenêtre le dit et « Réessayer » relance la même recherche.
    await d.ctx.setOffline(true);
    await box.getByRole("combobox").fill("camille");
    await box.locator("[data-quick-retry]").waitFor();
    await d.ctx.setOffline(false);
    await box.locator("[data-quick-retry]").click();
    await box.locator('[data-quick-row="result"]').first().waitFor();
    assert.equal(await box.locator("[data-quick-retry]").count(), 0, "« Réessayer » disparaît après une réponse");
    await box.getByRole("combobox").fill("de");
    await box.locator('[data-quick-row="result"]').first().waitFor();
    for (let i = 0; i < 14; i++) await d.page.keyboard.press("ArrowDown");
    assert.ok(
      await box.locator('[role="option"][aria-selected="true"]').evaluate((o) => {
        const row = o.getBoundingClientRect();
        const list = o.closest("ul").getBoundingClientRect();
        return row.top >= list.top - 1 && row.bottom <= list.bottom + 1;
      }),
      "ligne choisie au clavier visible",
    );
    await box.getByRole("combobox").fill("planning");
    await box.locator('[data-quick-row="page"]').first().waitFor();
    await d.page.keyboard.press("Enter");
    await d.page.waitForURL((u) => u.pathname.startsWith("/planning") || u.pathname.startsWith("/rh"));
    await d.page.locator("main h1").first().waitFor();
    await d.page.keyboard.press("?");
    await d.page.locator("dialog[data-shortcuts-help]").waitFor();
    await d.page.keyboard.press("Escape");
    await d.page.keyboard.press("Control+k");
    await box.waitFor();
    await d.ctx.close();
    // Gérant du Café seulement : Camille (Brasserie) n'apparaît pas.
    const g = await loginAs("demo.gerant@altair.local");
    await g.page.waitForURL(BASE + "/");
    await g.page.locator("[data-quick-search-open]").click();
    const gbox = g.page.locator("dialog[data-quick-search]");
    await gbox.waitFor();
    await gbox.getByRole("combobox").fill("camille");
    await gbox.locator('[data-quick-row="all"]').waitFor();
    await g.page.waitForTimeout(800);
    assert.equal(
      await gbox.locator('[data-quick-row="result"]').filter({ hasText: "Camille" }).count(),
      0,
      "hors de son établissement",
    );
    await g.ctx.close();
  });

  await step("accueil au clavier : le curseur suit les liens, l'enregistrement et le choix du restaurant", async () => {
    const d = await loginAs("demo.direction@altair.local");
    await d.page.waitForURL(BASE + "/");
    const cursorOn = (selector) =>
      d.page.waitForFunction((s) => document.activeElement?.matches(s), selector, { timeout: 15_000 });
    // « Personnaliser » : le curseur entre dans le bloc ouvert, puis revient sur « Enregistrer » après l'envoi.
    await d.page.locator("[data-home-display]").press("Enter");
    await cursorOn("#affichage");
    await d.page.locator('#affichage button[type="submit"]').press("Enter");
    await d.page.locator("#affichage").getByText("Affichage enregistré.").waitFor();
    await cursorOn('#affichage button[type="submit"]');
    // Restaurant : une flèche ouvre la liste sans rien changer, Entrée choisit, et le curseur reste sur la liste.
    await d.page.goto(BASE + "/");
    const place = '[data-restaurant-switcher] select[name="restaurant"]';
    const list = d.page.locator(place).filter({ visible: true });
    const before = await list.inputValue();
    await list.press("ArrowDown");
    await d.page.waitForTimeout(800);
    assert.equal(await list.inputValue(), before, "la première flèche ne change pas de restaurant");
    await d.page.keyboard.press("ArrowDown");
    await d.page.keyboard.press("Enter");
    await d.page.waitForFunction(
      ([s, v]) => document.activeElement?.matches(s) && document.activeElement.value !== v,
      [place, before],
      { timeout: 15_000 },
    );
    await d.ctx.close();
  });

  await step(
    "console de la plateforme : introuvable (404) pour un compte qui n'en est pas administrateur",
    async () => {
      await setCentralPurchasing(false);
      try {
        const ctx = await browser.newContext();
        const p = await ctx.newPage();
        await p.goto(BASE + "/login");
        await p.fill("#email", "demo.direction@altair.local");
        await p.fill("#password", PW);
        await p.click("button[type=submit]");
        await p.waitForURL(BASE + "/");
        await p.goto(BASE + "/plateforme");
        // Page « introuvable » (le statut peut rester 200 quand la page est envoyée en flux après l'écran de chargement).
        await p.getByRole("heading", { name: "Page introuvable" }).waitFor();
        assert.equal(await p.getByText("Administration ALTAIR").count(), 0);
        // Base Achats commune retirée (v0.337) : introuvable pour tous.
        await p.goto(BASE + "/plateforme/achats");
        await p.getByRole("heading", { name: "Page introuvable" }).waitFor();
        // v0.485 : Admin ALTAIR › Développeurs, super-administrateur seulement.
        await p.goto(BASE + "/plateforme/developpeurs");
        await p.getByRole("heading", { name: "Page introuvable" }).waitFor();
        // v0.337 : le restaurant gère lui-même Fournisseurs et Mercuriales.
        await p.goto(BASE + "/fournisseurs");
        await p.getByRole("heading", { name: "Fournisseurs" }).first().waitFor();
        await p.goto(BASE + "/achats/mercuriales");
        await p.getByRole("heading", { name: "Mercuriales" }).first().waitFor();
        // v0.235 : stock et factures restent hors du module d'un restaurant (réglages rendus en v0.337 ; pertes, écarts et ratio matière en v0.393).
        // v0.539 (ACH-01/02) : plus de « Page introuvable » : la page la plus proche du compte, avec un message.
        await p.goto(BASE + "/stocks/seuils");
        await p.waitForURL(BASE + "/stocks/inventaires?reservee=1");
        await p.getByText("Cette page est réservée à l'administration ALTAIR.").waitFor();
        // C11-181 : « Voir le stock » ouvre les inventaires du restaurant, sans parler de page réservée.
        await p.goto(BASE + "/stocks");
        await p.waitForURL(BASE + "/stocks/inventaires");
        await p.goto(BASE + "/achats/factures/nouvelle");
        await p.waitForURL(BASE + "/achats/avoirs?reservee=1");
        // v0.297 : « /achats » (tableau de bord, page de départ des icônes installées avant) conduit un restaurant à l'accueil du module.
        await p.goto(BASE + "/achats");
        await p.waitForURL(BASE + "/achats/accueil");
        assert.equal(await p.getByRole("heading", { name: "Page introuvable" }).count(), 0);
        await p.goto(BASE + "/achats/catalogue");
        const restoNav = p.getByRole("navigation", { name: "Navigation principale" });
        // Audit Achats lot 1 (v0.433, A-01) : menu restaurant court ; avoirs et ratio matière passent en onglets de leur groupe.
        await restoNav.getByRole("link", { name: "Suivi", exact: true }).waitFor();
        await restoNav.getByRole("link", { name: "Inventaire", exact: true }).waitFor();
        assert.equal(
          await restoNav.getByRole("link", { name: "Demandes d'avoir" }).count(),
          0,
          "avoirs sous Suivi, pas dans le menu",
        );
        await p.goto(BASE + "/achats/tableau-de-bord");
        // UX lot 2b (v0.480) : les pages du groupe s'affichent sous l'entrée ouverte de la colonne, plus en onglets dans la page.
        await restoNav.locator("[data-nav-sub]").getByRole("link", { name: "Avoirs" }).waitFor();
        assert.equal(
          await p.locator("main [data-subnav] nav").filter({ visible: true }).count(),
          0,
          "pas d'onglets de page à l'ordinateur",
        );
        await p.goto(BASE + "/stocks/pertes");
        await restoNav.locator("[data-nav-sub]").getByRole("link", { name: "Ratio matière" }).waitFor();
        for (const label of ["Produits et stock", "Factures et avoirs"])
          assert.equal(
            await restoNav.getByRole("link", { name: label, exact: true }).count(),
            0,
            `pas de ${label} pour un restaurant`,
          );
        await p.goto(BASE + "/stocks/inventaires");
        assert.equal(
          await p.getByRole("navigation", { name: "Sections du stock" }).count(),
          0,
          "inventaires sans onglets vers le stock",
        );
        await p.goto(BASE + "/");
        assert.equal(await p.locator('nav a[href="/plateforme"]').count(), 0, "aucun lien Plateforme");
        assert.equal(await p.locator('nav a[href="/plateforme/achats"]').count(), 0, "aucun lien Base Achats");
        assert.equal(
          await p.getByText("Société de test", { exact: true }).count(),
          0,
          "la démonstration n'est pas la société de test",
        );
        await ctx.close();
      } finally {
        await setCentralPurchasing(true);
      }
    },
  );
}

import assert from "node:assert/strict";
import { BASE, PW } from "../lib.mjs";

/** Parcours e2e › Accès : connexion, icône de module, mot de passe. Lancé par tests/e2e/smoke.mjs. */
export default async function parcours({ browser, step, shot, loginAs }) {
  await step("redirection vers /login sans session", async () => {
    const ctx = await browser.newContext(); const p = await ctx.newPage();
    await p.goto(BASE + "/finance/resultat");
    // v0.224 : la page demandée est gardée pour y revenir après la connexion.
    assert.match(p.url(), /\/login\?suite=%2Ffinance%2Fresultat$/);
    await shot(p, "01-login");
    await ctx.close();
  });

  await step("icône d'un module : manifeste propre et retour sur le module après connexion", async () => {
    const ctx = await browser.newContext(); const p = await ctx.newPage();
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

  await step("mot de passe erroné refusé avec message", async () => {
    const { ctx, page } = await loginAs("demo.direction@altair.local", "mauvais-mot-de-passe-1");
    await page.getByText("Identifiant ou mot de passe incorrect.").waitFor();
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

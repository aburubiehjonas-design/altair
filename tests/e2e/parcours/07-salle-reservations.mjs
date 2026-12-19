import { devices } from "playwright";
import assert from "node:assert/strict";
import { BASE, PW, acceptNextConfirm } from "../lib.mjs";

/** Parcours e2e › Salle et réservations : plan de salle, agenda, réservation en ligne, plateformes, service. Lancé par tests/e2e/smoke.mjs. */
export default async function parcours({ browser, step, shot, loginAs }) {
  await step(
    "plan de salle sur téléphone : salle créée, tables ronde et carrée, numéro libre, glisser, enregistré",
    async () => {
      const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(BASE + "/");
      await p.goto(BASE + "/salle");
      await p.getByRole("heading", { name: "Salle (démo)" }).waitFor();
      await p.fill("#n-name", "Terrasse E2E");
      await p.fill("#n-w", "8");
      await p.fill("#n-h", "5,5");
      await p.click("button:has-text('Créer et dessiner')");
      await p.waitForURL(/\/salle\/[0-9a-f-]{36}$/);
      await p.getByRole("button", { name: "Ajouter : Table ronde" }).click();
      // Numéro proposé : le premier libre dans l'établissement (1 à 6 et 10 à 12 sont pris par la salle de démo).
      assert.equal(await p.inputValue("#it-label"), "7");
      await p.getByRole("button", { name: "Plus — Couverts" }).click();
      await p.getByRole("button", { name: "Ajouter : Table carrée" }).click();
      await p.fill("#it-label", "T20");
      await p.locator("#it-label").blur();
      await p.getByRole("button", { name: "Ajouter : Mur" }).click();
      await p.getByRole("button", { name: "+90°" }).click();
      // Glisser la table 7 vers la gauche.
      const t7 = p.locator('g[data-label="7"]');
      await t7.evaluate((el) => el.scrollIntoView({ block: "center" }));
      // Position stabilisée (défilement et rendu terminés) avant de glisser : sur un runner lent, la mesure prise
      // pendant le défilement visait à côté de la table et le geste ne la saisissait pas.
      let b = await t7.boundingBox();
      for (let i = 0; i < 10; i++) {
        await p.waitForTimeout(100);
        const again = await t7.boundingBox();
        if (Math.abs(again.x - b.x) < 0.5 && Math.abs(again.y - b.y) < 0.5) break;
        b = again;
      }
      const drag = async (from) => {
        await p.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
        await p.mouse.down();
        await p.mouse.move(from.x + from.width / 2 - 60, from.y + from.height / 2 + 20, { steps: 6 });
        await p.mouse.up();
      };
      await drag(b);
      const moved = async () => (await t7.boundingBox()).x < b.x - 30;
      for (let i = 0; i < 20 && !(await moved()); i++) await p.waitForTimeout(100);
      if (!(await moved())) {
        // Diagnostic pour la CI (élément sous le doigt, positions), puis un second geste depuis la position mesurée à nouveau.
        const under = await p.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.outerHTML.slice(0, 160) ?? null, {
          x: b.x + b.width / 2,
          y: b.y + b.height / 2,
        });
        console.error(
          `  plan de salle : premier geste sans effet, avant ${JSON.stringify(b)}, après ${JSON.stringify(await t7.boundingBox())}, sous le doigt ${under}`,
        );
        b = await t7.boundingBox();
        await drag(b);
        for (let i = 0; i < 20 && !(await moved()); i++) await p.waitForTimeout(100);
      }
      assert.ok(
        await moved(),
        `la table a été déplacée (${JSON.stringify(b)} → ${JSON.stringify(await t7.boundingBox())})`,
      );
      // Doublon signalé avant l'enregistrement.
      await t7.click();
      await p.fill("#it-label", "T20");
      await p.getByText("Ce numéro est déjà pris dans cette salle.").waitFor();
      await p.fill("#it-label", "3");
      await p.getByText("Ce numéro est déjà pris dans « Salle (démo) ».").waitFor();
      await p.fill("#it-label", "7");
      await p.locator("#it-label").blur();
      await shot(p, "30-plan-de-salle-telephone");
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
      await p.getByRole("button", { name: "Enregistrer le plan" }).click();
      await p.getByText("Plan enregistré : 2 tables, 7 couverts.").waitFor();
      await p.reload();
      await p.locator('g[data-label="T20"]').waitFor();
      assert.equal(await p.locator('g[data-item="wall"]').count(), 1);
      assert.equal(await p.locator('g[data-item="table"]').count(), 2);
      await ctx.close();
    },
  );

  await step("plan de salle : la lecture seule voit le plan sans pouvoir le modifier", async () => {
    const { ctx, page } = await loginAs("demo.lecture@altair.local");
    await page.waitForURL(BASE + "/");
    await page.goto(BASE + "/salle");
    await page.getByRole("heading", { name: "Salle (démo)" }).click();
    await page.waitForURL(/\/salle\/[0-9a-f-]{36}$/);
    await page.getByRole("heading", { name: "Tables" }).waitFor();
    assert.equal(await page.getByRole("button", { name: /Ajouter : Table/ }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Archiver" }).count(), 0);
    await ctx.close();
  });

  await step(
    "réservations sur téléphone : agenda, nouvelle réservation en quelques touches, table proposée, double réservation impossible, arrivée et annulation",
    async () => {
      const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(BASE + "/");
      await p.goto(BASE + "/reservations");
      await p.getByText("Lefèvre (démo)").waitFor();
      await p.getByText("Midi", { exact: false }).first().waitFor();
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
      const d = new Date(`${today}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 2);
      const day = d.toISOString().slice(0, 10);
      const label = new Intl.DateTimeFormat("fr-FR", {
        timeZone: "UTC",
        weekday: "long",
        day: "numeric",
        month: "long",
      }).format(d);
      const book = async (name) => {
        await p.goto(BASE + "/reservations/nouvelle");
        await p.getByRole("button", { name: "Un couvert de plus" }).click(); // 3 couverts
        await p.getByRole("button", { name: label, exact: true }).click();
        await p.getByRole("button", { name: /^Soir/ }).click();
        await p
          .getByRole("group", { name: "Heure d'arrivée" })
          .getByRole("button", { name: /^20:00/ })
          .click();
        await p.fill("#b-name", name);
        await p.fill("#b-phone", "06 00 00 00 01");
      };
      await book("Client E2E");
      await p.getByRole("button", { name: /^Proposée : table 4/ }).click(); // plus petite table libre de 3 places ou plus
      await shot(p, "31-reservation-telephone");
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
      await p.getByRole("button", { name: /^Réserver/ }).click();
      await p.waitForURL(new RegExp(`/reservations\\?.*d=${day}`));
      await p.getByText("Client E2E").waitFor();
      await p.getByText("T. 4").first().waitFor();
      // Même créneau : la table 4 n'est plus proposée et ne peut pas être choisie.
      await book("Autre E2E");
      const t4 = p.getByRole("group", { name: "Tables" }).getByRole("button", { name: /^4 / });
      await t4.waitFor();
      assert.equal(await t4.isDisabled(), true, "table 4 déjà prise");
      // Ouvrir la réservation, arrivée puis retour, annulation avec motif.
      await p.goto(BASE + `/reservations?d=${day}`);
      await p.getByRole("link", { name: /Client E2E/ }).click();
      await p.waitForURL(/\/reservations\/[0-9a-f-]{36}$/);
      await p.getByRole("button", { name: "Arrivée" }).click();
      await p.getByText("Arrivée", { exact: true }).first().waitFor();
      await p.getByRole("button", { name: "Confirmer" }).click();
      await p.fill("#c-reason", "Test e2e");
      await p.getByRole("button", { name: "Annuler la réservation" }).click();
      await p
        .getByText(/Annulée/)
        .first()
        .waitFor();
      await p.getByText("Test e2e").first().waitFor();
      // Vue semaine.
      await p.goto(BASE + `/reservations?d=${day}&v=semaine`);
      await p.getByText(/Semaine du/).waitFor();
      await ctx.close();
    },
  );

  await step("réservations : horaires, fermeture exceptionnelle et lecture seule", async () => {
    const { ctx, page } = await loginAs("demo.direction@altair.local");
    await page.waitForURL(BASE + "/");
    await page.goto(BASE + "/reservations/horaires");
    await page.locator("input[value='Soir']").waitFor();
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + 20);
    await page.fill("#x-day", d.toISOString().slice(0, 10));
    await page.fill("#x-note", "Privatisation E2E");
    await page.getByRole("button", { name: "Ajouter", exact: true }).click();
    await page.getByText("Exception ajoutée.").waitFor();
    await page.getByText(/Privatisation E2E/).waitFor();
    // Rappel la veille (en démonstration, aucun e-mail ne part réellement).
    const rem = page.locator("[data-reminder]");
    await rem.getByRole("checkbox", { name: /Envoyer le rappel par e-mail la veille/ }).check();
    await page.selectOption("#rm-hour", "11");
    await rem.getByRole("button", { name: "Enregistrer le rappel" }).click();
    await rem.getByText("Rappel de la veille activé.").waitFor();
    await ctx.close();
    const ro = await loginAs("demo.lecture@altair.local");
    await ro.page.waitForURL(BASE + "/");
    await ro.page.goto(BASE + "/reservations");
    await ro.page.getByText("Lefèvre (démo)").waitFor();
    assert.equal(await ro.page.getByRole("link", { name: "Nouvelle réservation" }).count(), 0);
    assert.equal(await ro.page.getByRole("button", { name: /^Arrivée/ }).count(), 0);
    await ro.page.goto(BASE + "/reservations/horaires");
    await ro.page.locator("[data-reminder]").getByText("Activé, à partir de 11 h.").waitFor();
    await ro.ctx.close();
  });

  await step(
    "réservation en ligne : ouverture du lien, demande d'un client sur téléphone, demande de groupe vers Commercial",
    async () => {
      const { ctx, page } = await loginAs("demo.direction@altair.local");
      await page.waitForURL(BASE + "/");
      await page.goto(BASE + "/reservations/horaires");
      const card = page.locator("[data-online]");
      await card.getByRole("checkbox", { name: "Ouvrir la réservation en ligne" }).check();
      await card.getByRole("checkbox", { name: /Accepter aussi les demandes de groupe/ }).check();
      await card.getByRole("button", { name: "Enregistrer" }).click();
      await card.getByText("Réservation en ligne ouverte.").waitFor();
      const link = await card.locator("[data-online-link]").getAttribute("href");
      assert.ok(link && link.includes("/reserver/"));
      const path = new URL(link).pathname;
      const mctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
      const m = await mctx.newPage();
      await m.goto(BASE + path);
      await m.getByText("Réserver une table").first().waitFor();
      const d = new Date();
      d.setUTCDate(d.getUTCDate() + 3);
      const day = d.toISOString().slice(0, 10);
      await m.fill("#bk-day", day);
      await m.locator("[data-time]").first().click();
      await m.fill("#bk-name", "Enligne E2E");
      await m.fill("#bk-phone", "0601020304");
      await m.getByRole("button", { name: /^Demander une table/ }).click();
      await m.locator("[data-booking-done]").getByText("Demande envoyée").waitFor();
      await shot(m, "33b-reservation-en-ligne-telephone");
      const overflow = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `débordement horizontal ${overflow}px`);
      // Demande de groupe depuis la même page : elle arrive dans Commercial.
      await m.goto(BASE + path);
      await m.locator("[data-group-link]").click();
      await m.getByText("Groupe, privatisation, séminaire ou fête").waitFor();
      await m.selectOption("#gr-kind", "seminaire");
      await m.fill("#gr-guests", "30");
      await m.fill("#gr-name", "Groupe E2E");
      await m.fill("#gr-company", "Société E2E");
      await m.fill("#gr-email", "groupe.e2e@example.com");
      await m.fill("#gr-msg", "Déjeuner assis, budget 40 € par personne.");
      await m.getByRole("button", { name: "Envoyer ma demande" }).click();
      await m.locator("[data-group-done]").waitFor();
      await mctx.close();
      await page.goto(BASE + "/commercial");
      await page
        .getByText(/Société E2E/)
        .first()
        .waitFor();
      await page.goto(BASE + `/reservations?d=${day}`);
      await page
        .getByText(/Enligne E2E/)
        .first()
        .waitFor();
      // Lien inconnu : page fermée proprement.
      await page.goto(BASE + "/reserver/inconnu");
      await page.getByText(/n'est pas disponible pour le moment/).waitFor();
      await ctx.close();
    },
  );

  await step(
    "bouton « Réserver » : lien Instagram vers TheFork, lien Google vers la page ALTAIR, réservation marquée Google",
    async () => {
      const { ctx, page } = await loginAs("demo.direction@altair.local");
      await page.waitForURL(BASE + "/");
      await page.goto(BASE + "/reservations/horaires");
      const card = page.locator("[data-booking-button]");
      await card.locator("#bb-url-thefork").fill("http://www.thefork.fr/restaurant/demo");
      await card.locator("#bb-instagram").selectOption("thefork");
      await card.getByRole("button", { name: "Enregistrer les boutons" }).click();
      await card.getByText(/Lien TheFork refusé/).waitFor();
      await card.locator("#bb-url-thefork").fill("https://www.thefork.fr/restaurant/demo-r1");
      await card.getByRole("button", { name: "Enregistrer les boutons" }).click();
      await card.getByText(/Boutons « Réserver » enregistrés/).waitFor();
      await page.reload();
      await page.locator('[data-placement="instagram"]').getByText("Mène vers : TheFork").waitFor();
      const insta = await page.locator('[data-button-link="instagram"]').inputValue();
      const google = await page.locator('[data-button-link="google"]').inputValue();
      assert.match(insta, /\/reserver\/[\w-]+\/bouton\/instagram$/);
      const r = await fetch(BASE + new URL(insta).pathname, { redirect: "manual" });
      assert.equal(r.status, 302);
      // v0.636 : le lien vers la plateforme porte les UTM (origine Instagram), pour ses propres statistiques.
      assert.equal(
        r.headers.get("location"),
        "https://www.thefork.fr/restaurant/demo-r1?utm_source=instagram&utm_medium=social&utm_campaign=reserver",
      );
      await shot(page, "33c-bouton-reserver");
      const m = await browser.newContext({ locale: "fr-FR" });
      const mp = await m.newPage();
      await mp.goto(BASE + new URL(google).pathname);
      await mp.waitForURL(/\?via=google$/);
      const d = new Date();
      d.setUTCDate(d.getUTCDate() + 4);
      const day = d.toISOString().slice(0, 10);
      await mp.fill("#bk-day", day);
      await mp.locator("[data-time]").first().click();
      await mp.fill("#bk-name", "Google E2E");
      await mp.fill("#bk-phone", "0601020305");
      await mp.getByRole("button", { name: /^Demander une table/ }).click();
      await mp.locator("[data-booking-done]").waitFor();
      await m.close();
      await page.reload();
      await page
        .locator("[data-booking-sources]")
        .getByText(/Google 1/)
        .waitFor();
      await ctx.close();
    },
  );

  await step(
    "plateformes : TheFork relié (transport de test), réservations dans l'agenda, fichier de secours",
    async () => {
      const { ctx, page } = await loginAs("demo.direction@altair.local");
      await page.waitForURL(BASE + "/");
      await page.goto(BASE + "/reservations/plateformes");
      const tf = page.locator('[data-partner="thefork"]');
      await tf.getByRole("button", { name: "Relier TheFork" }).click();
      await tf.getByText(/TheFork lu : 2 nouvelles/).waitFor();
      await page.reload();
      await page.locator('[data-partner="thefork"]').getByText("Reliée").first().waitFor();
      await page.locator("[data-partner-imports]").getByText("Démonstration (fictif)").first().waitFor();
      const d = new Date();
      d.setUTCDate(d.getUTCDate() + 5);
      const day = d.toISOString().slice(0, 10);
      await page.locator("#pf-file").setInputFiles({
        name: "reservations.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          `plateforme;reference;date;heure;couverts;nom\nopentable;OT-E2E-1;${day};20:00;2;Fichier E2E\n`,
        ),
      });
      await page.getByRole("button", { name: "Lire le fichier" }).click();
      await page
        .locator("[data-partner-file]")
        .getByText(/1 nouvelle\b/)
        .waitFor();
      await page.locator("[data-partner-imports]").waitFor();
      await shot(page, "33d-plateformes");
      await ctx.close();
    },
  );

  await step(
    "service en direct sur téléphone : client sans réservation, changement de table, départ ; fiches clients",
    async () => {
      const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
      const p = await ctx.newPage();
      await p.goto(BASE + "/login");
      await p.fill("#email", "demo.direction@altair.local");
      await p.fill("#password", PW);
      await p.click("button[type=submit]");
      await p.waitForURL(BASE + "/");
      await p.goto(BASE + "/reservations/service");
      await p.getByRole("heading", { name: "Service en direct" }).waitFor();
      // Table 3 : jamais réservée dans la démo, donc libre.
      await p.getByRole("button", { name: "Table 3 : Libre" }).click();
      await p.getByRole("heading", { name: "Client sans réservation" }).waitFor();
      await p.getByRole("button", { name: /^Retirer 1 — Couverts du client/ }).click(); // 2 → 1
      await p.getByRole("button", { name: /^Ajouter 1 — Couverts du client/ }).click(); // 1 → 2
      await p.fill("input[aria-label='Nom du client (facultatif)']", "Passage E2E");
      await p.getByRole("button", { name: "Installer à la table 3" }).click();
      await p.getByText(/2 couverts installés table 3/).waitFor();
      await p.getByRole("button", { name: "Table 3 : Occupée" }).waitFor();
      await shot(p, "32-service-en-direct-telephone");
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
      // Changer de table : 3 → 2 (table 2 jamais réservée dans la démo).
      await p.getByRole("button", { name: "Table 3 : Occupée" }).click();
      await p.getByText("Passage E2E").first().waitFor();
      await p.getByRole("button", { name: "Changer de table" }).click();
      await p.getByText(/Touchez la nouvelle table pour/).waitFor();
      await p.getByRole("button", { name: "Table 2 : Libre" }).click();
      await p.getByText("Passage E2E : table 2.").waitFor();
      await p.getByRole("button", { name: "Table 2 : Occupée" }).waitFor();
      await p.getByRole("button", { name: "Table 3 : Libre" }).waitFor();
      await p.getByRole("button", { name: "Partie : libérer la table" }).click();
      await p.getByText(/Passage E2E parti\(e\)/).waitFor();
      await p.getByRole("button", { name: "Table 2 : Libre" }).waitFor();
      // Fiches clients : l'habitué VIP de la démo, ses allergies et ses visites.
      await p.goto(BASE + "/clients");
      await p.getByRole("link", { name: /Claire Lefèvre \(démo\)/ }).click();
      await p.waitForURL(/\/clients\/[0-9a-f-]{36}$/);
      await p.getByText("Allergies : Fruits à coque").waitFor();
      await p.getByText("Table habituelle : 1").waitFor();
      await p.fill("#c-pref", "Table près de la fenêtre, eau plate");
      await p.fill("#c-tags", "Amateur de vin, Famille");
      await p.getByRole("button", { name: "Enregistrer la fiche" }).click();
      await p.getByText("Fiche enregistrée.").waitFor();
      await p.locator('[data-tag="amateur de vin"]').waitFor();
      await p.getByRole("checkbox", { name: /Accepte les e-mails/ }).check();
      await p.getByRole("button", { name: "Enregistrer les consentements" }).click();
      await p.getByText(/Ajoutez d'abord l'e-mail du client/).waitFor();
      // Doublon de démonstration : fusion dans la fiche de l'habituée, l'e-mail est repris.
      const dup = p.locator("[data-duplicates]");
      await dup.getByRole("link", { name: "C. Lefèvre (démo)" }).waitFor();
      acceptNextConfirm(p);
      await dup.getByRole("button", { name: "Fusionner dans cette fiche" }).click();
      // La carte des doublons disparaît une fois la fusion faite (la page est recalculée).
      await dup.waitFor({ state: "detached" });
      await p.reload();
      assert.equal(await p.locator("#c-email").inputValue(), "lefevre.demo@example.com");
      const overflow2 = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow2 <= 1, `fiche client : pas de défilement horizontal (${overflow2} px)`);
      await shot(p, "33-fiche-client-telephone");
      const csv = await p.evaluate(async () => {
        const r = await fetch("/clients/export");
        return { ok: r.ok, type: r.headers.get("content-type"), text: await r.text() };
      });
      assert.ok(csv.ok && csv.type?.startsWith("text/csv"), "export CSV");
      assert.match(csv.text, /Lefèvre \(démo\);Claire;06 00 00 00 91/);
      assert.match(csv.text, /amateur de vin, famille/);
      // Filtre par étiquette dans la liste.
      await p.goto(BASE + "/clients");
      await p
        .locator("[data-tag-filters]")
        .getByRole("link", { name: /^amateur de vin/ })
        .click();
      await p.waitForURL(/tag=amateur/);
      await p.getByRole("link", { name: /Claire Lefèvre \(démo\)/ }).waitFor();
      await ctx.close();
      const ro = await loginAs("demo.lecture@altair.local");
      await ro.page.waitForURL(BASE + "/");
      await ro.page.goto(BASE + "/reservations/service");
      await ro.page.getByRole("button", { name: "Table 3 : Libre" }).click();
      assert.equal(
        await ro.page.getByRole("button", { name: /^Installer/ }).count(),
        0,
        "lecture seule : pas d'installation",
      );
      const denied = await ro.page.request.get(BASE + "/clients/export");
      assert.equal(denied.status(), 403);
      await ro.ctx.close();
    },
  );
}

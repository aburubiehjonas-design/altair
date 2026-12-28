import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { strToU8, zipSync } from "fflate";
import { BASE, acceptNextConfirm, pickFilter, setCentralPurchasing } from "../lib.mjs";

/** Parcours e2e › Pilotage : tableau de bord, imports, charges, résultat, budget, prévisions, profil. Lancé par tests/e2e/smoke.mjs. */
export default async function parcours({ step, shot, loginAs, owner }) {
  await step("propriétaire : accueil avec bandeau DÉMO, sans lien vers un module « à venir »", async () => {
    await owner.page.waitForURL(BASE + "/");
    await owner.page.getByText("ENVIRONNEMENT DE DÉMONSTRATION").waitFor();
    // v0.747 : le centre de commande du pilotage est retiré ; l'accueil est celui des modules choisis.
    assert.equal(
      await owner.page.locator('main a[href^="/modules/"]').count(),
      0,
      "aucun lien vers un module « à venir » sur l'accueil",
    );
    // Audit 360° chantier 08, tour 25 : Administratif manquait dans « Mes modules » alors que ses tâches sont sur l'accueil.
    await owner.page.locator('[data-packs-home] a[data-pack="administratif"][href="/administratif"]').waitFor();
    // Tour 29 : le nom d'un module d'un seul mot tient sur une ligne, jamais coupé au milieu.
    const lines = await owner.page
      .locator('[data-packs-home] a[data-pack="administratif"] span.line-clamp-2')
      .evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
    assert.equal(lines, 1, "« Administratif » sur une seule ligne");
    // Tour 34 : « 15 min, 30 min, 1 h, Tout » sur une ligne à toutes les largeurs d'ordinateur.
    const size = owner.page.viewportSize();
    for (const width of [1024, 1280]) {
      await owner.page.setViewportSize({ width, height: 800 });
      const tops = await owner.page
        .locator("[data-home-time] a")
        .evaluateAll((els) => new Set(els.map((el) => Math.round(el.getBoundingClientRect().top))).size);
      assert.ok(tops <= 1, `choix du temps sur ${tops} lignes à ${width} px`);
    }
    if (size) await owner.page.setViewportSize(size);
    await shot(owner.page, "02-dashboard");
  });

  await step("propriétaire : import CSV valide puis refus du doublon", async () => {
    const p = owner.page;
    await p.goto(BASE + "/ventes");
    const d = new Date(Date.now() - 86400000 * 2).toISOString().slice(0, 10);
    const csv = `date;reference;categorie;montant_ttc;taux_tva;couverts\n${d};E2E-${Date.now()};Cuisine;110,00;10;2\n`;
    const file = path.join(mkdtempSync(path.join(tmpdir(), "altair-e2e-")), "ventes.csv");
    writeFileSync(file, csv);
    await p.setInputFiles("#file", file);
    await p.click("text=Vérifier et importer");
    await p.getByText("1 ligne importée").waitFor();
    await p.setInputFiles("#file", file);
    await p.click("text=Vérifier et importer");
    await p.getByText(/déjà été importé/).waitFor();
    await shot(p, "03-ventes");
  });

  await step(
    "propriétaire : export Excel « Synthèse » Cashpad rangé dans l'historique mensuel (v0.657.0)",
    async () => {
      const p = owner.page;
      // Classeur minimal à la disposition des exports Cashpad (chiffres inventés) : bloc de titres, en-tête ligne 12.
      const t = (r, v) => `<c r="${r}" t="inlineStr"><is><t>${v}</t></is></c>`;
      const titles = [
        "Chiffre d'affaire par date",
        "Rapport",
        "Restaurant",
        "Regroupement : Par mois",
        "Période",
        "",
        "",
        "",
        "TTC/HT : HT",
      ]
        .map((v, i) =>
          v ? `<row r="${i + 1}">${t(`A${i + 1}`, v.replace("'", "&apos;"))}</row>` : `<row r="${i + 1}"/>`,
        )
        .join("");
      const sheet = `<worksheet><sheetData>${titles}<row r="12">${t("A12", "Date")}${t("B12", "CA")}${t("C12", "Nb couverts")}${t("D12", "Nb tickets")}</row><row r="13"><c r="A13" s="1"><v>46023</v></c><c r="B13"><v>1234.5</v></c><c r="C13"><v>40</v></c><c r="D13"><v>50</v></c></row></sheetData></worksheet>`;
      const xlsx = zipSync({
        "xl/workbook.xml": strToU8(
          '<workbook xmlns:r="r"><sheets><sheet name="CA" sheetId="1" r:id="rId1"/></sheets></workbook>',
        ),
        "xl/_rels/workbook.xml.rels": strToU8(
          '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
        ),
        "xl/styles.xml": strToU8('<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>'),
        "xl/worksheets/sheet1.xml": strToU8(sheet),
      });
      const file = path.join(mkdtempSync(path.join(tmpdir(), "altair-e2e-")), "synthese.xlsx");
      writeFileSync(file, xlsx);
      await p.goto(BASE + "/ventes");
      await p.setInputFiles("#file", file);
      await p.click("text=Vérifier et importer");
      await p
        .locator("[data-history-import]")
        .getByText(/1 mois enregistré/)
        .waitFor();
      await p.getByRole("link", { name: "Voir l'historique mensuel" }).click();
      await p.locator('[data-history-month="2026-01-01"] [data-figure="hist_revenue"]').waitFor();
    },
  );

  await step("propriétaire : fichier invalide rejeté avec numéros de ligne", async () => {
    const p = owner.page;
    await p.goto(BASE + "/ventes");
    const file = path.join(mkdtempSync(path.join(tmpdir(), "altair-e2e-")), "ko.csv");
    writeFileSync(file, "date;reference;montant_ttc;taux_tva\n2026-02-30;X;abc;7\n");
    await p.setInputFiles("#file", file);
    await p.click("text=Vérifier et importer");
    await p.getByText("Ligne 2 (date) : date inexistante").waitFor();
    await p.getByText("Aucune ligne n'a été enregistrée.").first().waitFor();
  });

  await step("propriétaire : saisie de charge avec validation puis succès", async () => {
    const p = owner.page;
    await p.goto(BASE + "/finance/charges");
    await p.fill("#x-label", "Test e2e maintenance");
    await p.selectOption("#x-cat", "cleaning_maintenance");
    await p.fill("#x-ht", "abc");
    await p.click("text=Enregistrer la charge");
    await p.getByText("Montant positif invalide").waitFor();
    await p.fill("#x-ht", "123,45");
    await p.click("text=Enregistrer la charge");
    await p.getByText("Charge « Test e2e maintenance » enregistrée.").waitFor();
    await shot(p, "04-charges");
    // Charge fixe récurrente : saisie une fois, fin de période remplacée par la fin de récurrence.
    await p.fill("#x-label", "Test e2e assurance annuelle");
    await p.selectOption("#x-cat", "insurance");
    await p.selectOption("#x-rec", "yearly");
    assert.equal(await p.locator("#x-to").count(), 0);
    await p.fill("#x-ht", "1200");
    await p.click("text=Enregistrer la charge");
    await p.getByText("Charge « Test e2e assurance annuelle » enregistrée.").waitFor();
    await p.locator('td[data-recurrence="yearly"]').first().waitFor();
    // Achats alimentaires : avertissement de double comptage (K-020) dès le choix de la catégorie.
    await p.selectOption("#x-cat", "food");
    await p.locator("[data-double-count-warning]").waitFor();
  });

  await step("propriétaire : résultat estimé, Connect, administration, module non commencé", async () => {
    const p = owner.page;
    await p.goto(BASE + "/finance/resultat");
    await p.getByText("Détail par catégorie").waitFor();
    await shot(p, "05-resultat");
    await p.goto(BASE + "/connect");
    await p.locator('[data-connector="cashpad"]').getByText("Accès requis").first().waitFor();
    await shot(p, "06-connect");
    // Filtre par catégorie : la caisse seule, avec un état honnête (jamais « connecté » sans test réel).
    await p.locator('[data-connect-filter] [data-family="caisse"]').click();
    await p.waitForURL(BASE + "/connect?categorie=caisse");
    assert.equal(await p.locator('[data-connector="cashpad"]').getAttribute("data-availability"), "access_required");
    assert.equal(await p.locator('[data-connector="pennylane"]').count(), 0);
    await p.locator('[data-connect-filter] [data-family="banque"]').click();
    await p.locator('[data-connector="bank_aggregator"]').getByText("Import des relevés bancaires").first().waitFor();
    await p.goto(BASE + "/administration");
    // Refonte Épure (v0.650) : une ligne repliable par société ; les listes de choix des formulaires (fermés) la
    // citent aussi, d'où le repère de la ligne.
    await p.locator('[data-company-edit-toggle="Holding Démo SAS"]').getByText("Holding Démo SAS").waitFor();
    // Audit Réglages lot 2 (v0.526) : les membres ont leur page « Équipe et accès », l'invitation derrière « + ».
    await p.goto(BASE + "/administration/membres");
    await p.locator("[data-invite-open]").click();
    const inv = p.locator("[data-invite]");
    await inv.locator("#inv-name").fill("Claire Comptable");
    await inv.locator("#inv-email").fill("claire.compta@demo.altair.local");
    // Rôle complet (v0.251) : dans le volet replié sous les rôles par module.
    await inv.getByText("Ou donner un rôle complet").click();
    await inv.locator("#inv-role").selectOption("accountant");
    await inv.getByRole("button", { name: "Inviter" }).click();
    await inv.getByLabel("Lien à copier").waitFor();
    assert.match(await inv.getByLabel("Lien à copier").inputValue(), /\/bienvenue#jeton=/);
    await p
      .locator('[data-member="claire.compta@demo.altair.local"]')
      .getByText(/invitation valable jusqu'au \d{2}\/\d{2}\/\d{4}/)
      .waitFor();
    // Rôles par module (v0.251) : HACCP en modification et Achats en lecture, montrés en pastilles.
    await p.goto(BASE + "/administration/membres");
    await p.locator("[data-invite-open]").click();
    const inv2 = p.locator("[data-invite]");
    await inv2.locator("#inv-name").fill("Karim Modules");
    await inv2.locator("#inv-email").fill("karim.modules@demo.altair.local");
    await inv2.locator('label[for="inv-haccp-modification"]').click();
    await inv2.locator('label[for="inv-achats-lecture"]').click();
    await inv2.getByRole("button", { name: "Inviter" }).click();
    await inv2.getByLabel("Lien à copier").waitFor();
    const karim = p.locator('[data-member="karim.modules@demo.altair.local"]');
    await karim.getByText("HACCP · lecture et modification").waitFor();
    await karim.getByText("Achats · lecture").waitFor();
    await shot(p, "07-administration");
    // Double authentification retirée partout (ADR-205) : plus de carte de réglage dans l'administration.
    assert.equal(await p.locator("[data-mfa-policy]").count(), 0, "aucune carte de double authentification");
    // Journal, consultations sensibles et fichiers téléchargés retirés de la page (05/12) ; le journal reste à sa page.
    assert.equal(
      await p.getByText(/30 derniers événements|Consultations sensibles|Fichiers générés téléchargés/).count(),
      0,
      "plus de journaux sur l'administration",
    );
    await p.goto(BASE + "/administration/journal");
    await p.locator("[data-export-all]").waitFor();
    // C07-142 : le résultat du contrôle tient sur une ligne, la vérification s'ouvre dessous.
    await p.locator("[data-audit-integrity] summary").click();
    await p.getByRole("button", { name: "Vérifier l'intégrité du journal" }).waitFor();
    // Journal lisible (Réglages lot 3, RG-15) : actions en mots, codes rangés dans « Détail technique », filtre par module.
    const firstRow = p.locator("table [data-audit-row]").first();
    await firstRow.waitFor();
    assert.doesNotMatch(
      await firstRow.locator("[data-audit-label]").innerText(),
      /^[a-z_]+\.[a-z_.]+$/,
      "action en mots",
    );
    assert.equal(await p.locator("table [data-audit-row] td code:visible").count(), 0, "codes repliés");
    await p.locator('[data-audit-module="compte"]').click();
    await p.waitForURL(/module=compte/);
    await p.locator('[data-audit-module="compte"][aria-current="page"]').waitFor();
    // Téléphone : le journal passe en cartes, sans tableau à faire défiler de côté.
    await p.setViewportSize({ width: 390, height: 844 });
    await p.goto(BASE + "/administration/journal");
    await p.locator("[data-audit-cards] [data-audit-card]").first().waitFor();
    assert.equal(await p.locator("table:visible").count(), 0, "pas de tableau sur téléphone");
    const jOverflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(jOverflow <= 1, `journal sans défilement de côté sur téléphone (${jOverflow} px)`);
    await p.setViewportSize({ width: 1440, height: 900 });
  });

  // RG-18 (Réglages lot 3) : gérant limité, lecture seule, téléphone et tablette sur les pages Réglages.
  await step("Réglages : gérant limité au Café, lecture seule, téléphone, tablette en portrait", async () => {
    const g = await loginAs("demo.gerant@altair.local");
    await g.page.waitForURL(BASE + "/");
    await g.page.goto(BASE + "/administration");
    await g.page.getByRole("heading", { name: "Mes restaurants" }).waitFor();
    assert.equal(
      await g.page.getByText(/détient .*\s% de/).count(),
      0,
      "gérant limité : aucune participation du groupe",
    );
    assert.equal(
      await g.page.locator('[data-add="holding"]').count(),
      0,
      "gérant limité : pas de participation à créer",
    );
    // Téléphone : Mes restaurants sans défilement de côté.
    await g.page.setViewportSize({ width: 390, height: 844 });
    await g.page.reload();
    const overflow = await g.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, `Mes restaurants sans défilement de côté sur téléphone (${overflow} px)`);
    // Tablette en portrait (1024 px) : la catégorie Réglages reste visible (RG-02).
    await g.page.setViewportSize({ width: 1024, height: 1366 });
    await g.page.goto(BASE + "/administration");
    // À 1024 px la barre des catégories devient un menu déroulant : il affiche « Réglages », et la colonne ses entrées.
    await g.page.locator('text="Réglages" >> visible=true').first().waitFor();
    await g.page
      .locator('nav[aria-label="Navigation principale"] a[href="/administration"] >> visible=true')
      .first()
      .waitFor();
    await g.ctx.close();
    const ro = await loginAs("demo.lecture@altair.local");
    await ro.page.waitForURL(BASE + "/");
    await ro.page.goto(BASE + "/administration");
    await ro.page.getByRole("heading", { name: "Mes restaurants" }).waitFor();
    assert.equal(await ro.page.locator("[data-add], [data-delete-company]").count(), 0, "lecture seule : rien à créer");
    await ro.page.goto(BASE + "/administration/membres");
    assert.equal(await ro.page.locator("[data-invite-open]").count(), 0, "lecture seule : pas d'invitation");
    await ro.ctx.close();
  });

  await step("budget mensuel : objectifs de l'année, budget contre réalisé, lecture seule", async () => {
    await owner.page.goto(BASE + "/finance/budget");
    const vs = owner.page.locator("[data-budget-vs-actual]");
    await vs.getByText(/Budget et réalisé/).waitFor();
    // Le 1er du mois, aucune journée n'est terminée : la page l'annonce et ne compare pas encore.
    const first = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Paris" }).endsWith("-01");
    if (first) await vs.getByText("la comparaison démarre demain").waitFor();
    assert.match(
      await vs.locator('[data-budget-line="revenueHt"] [data-gap]').innerText(),
      first ? /^—$/ : /% de l'objectif/,
    );
    await pickFilter(owner.page, "#b-e", { label: "Brasserie Démo" }, /e=/);
    const month = new Date().toISOString().slice(0, 7);
    const box = owner.page.locator(`[data-budget-month="${month}"]`);
    await box.locator("input[name=foodCostPct]").fill("27,5");
    await box.getByRole("button", { name: "Enregistrer" }).click();
    await box.getByText(/Objectif de .* enregistré\./).waitFor();
    await owner.page.reload();
    assert.equal(
      await owner.page.locator(`[data-budget-month="${month}"] input[name=foodCostPct]`).inputValue(),
      "27,5",
    );
    const ro = await loginAs("demo.lecture@altair.local");
    await ro.page.waitForURL(BASE + "/");
    await ro.page.goto(BASE + "/finance/budget");
    await ro.page.locator("[data-budget-vs-actual]").waitFor();
    assert.equal(
      await ro.page.getByRole("button", { name: "Enregistrer" }).count(),
      0,
      "lecture seule : pas de saisie",
    );
    await ro.ctx.close();
  });

  await step(
    "prévisions : CA prévu par jour, seuil de rentabilité, simulateur « et si », lecture seule possible",
    async () => {
      const p = owner.page;
      await p.goto(BASE + "/finance/previsions?h=7");
      await p
        .locator("[data-forecast]")
        .getByText(/Chiffre d'affaires prévu/)
        .waitFor();
      assert.equal(await p.locator("[data-forecast-day]").count(), 7);
      await p
        .locator("[data-break-even]")
        .getByText(/Seuil de rentabilité/)
        .first()
        .waitFor();
      const sim = p.locator("[data-simulator]");
      await sim.getByLabel("Prix de vente (%)").fill("5");
      await sim.getByRole("button", { name: "Simuler" }).click();
      await p.waitForURL(/[?&]p=5/);
      await p.locator('[data-sim-line="revenue"]').waitFor();
      await shot(p, "70-previsions");
      await p.goto(BASE + "/finance/previsions?f=abc");
      await p.getByText(/Coût nourriture visé\s: nombre invalide/).waitFor();
      const ro = await loginAs("demo.lecture@altair.local");
      await ro.page.waitForURL(BASE + "/");
      await ro.page.goto(BASE + "/finance/previsions");
      await ro.page.locator("[data-simulator]").waitFor();
      await ro.ctx.close();
    },
  );

  await step("profil : page sécurité, CSP avec nonce sans violation", async () => {
    const p = owner.page;
    const violations = [];
    p.on("console", (m) => {
      if (m.type() === "error" && /Content Security Policy|CSP/i.test(m.text())) violations.push(m.text());
    });
    const res = await p.goto(BASE + "/profil");
    assert.match(res.headers()["content-security-policy"] ?? "", /script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    // Double authentification retirée (ADR-205) ; sessions et appareils retirés de la page à la demande du porteur (05/12).
    // Mon compte en une colonne (v0.636.1, demande de Jonas du 19/12) : identité en tête, puis lignes qui s'ouvrent sur place.
    await p.locator("[data-identity]").waitFor();
    await p.locator("[data-password-card] summary").click();
    await p.getByRole("button", { name: "Changer le mot de passe" }).waitFor();
    assert.equal(await p.getByText("Appareils connus").count(), 0, "plus de liste des appareils");
    assert.equal(await p.getByText("Sessions ouvertes").count(), 0, "plus de liste des sessions");
    // Audit 360° (chantier 18) : autres appareils, copie de mes données, fermeture pour le propriétaire, déconnexion.
    await p.locator("[data-devices-link]").waitFor();
    assert.equal(await p.locator("[data-delete-account]").count(), 0, "l'équipe ALTAIR ne se supprime pas d'ici");
    // Propriétaire ordinaire : le compte de démonstration quitte l'équipe achats ALTAIR le temps du contrôle.
    await setCentralPurchasing(false);
    try {
      await p.reload();
      await p.locator("[data-close-account]").waitFor();
      assert.equal(await p.locator("[data-delete-account]").count(), 0, "le propriétaire ferme ou transfère");
    } finally {
      await setCentralPurchasing(true);
    }
    await p.locator("[data-account-logout] button").waitFor();
    const mine = await p.request.get(BASE + "/profil/mes-donnees");
    assert.equal(mine.status(), 200);
    assert.match(mine.headers()["content-type"] ?? "", /spreadsheetml/);
    await p.locator("[data-install-card] summary").click();
    await p.locator("[data-install-card] [data-install]").waitFor();
    const identityBox = await p.locator("[data-identity]").boundingBox();
    const installBox = await p.locator("[data-install-card]").boundingBox();
    assert.ok(installBox && identityBox && identityBox.y < installBox.y, "identité en haut de Mon compte");
    assert.equal(
      await p.getByText("Double authentification", { exact: true }).count(),
      0,
      "plus de carte de double authentification",
    );
    await shot(p, "08-profil");
    await p.goto(BASE + "/profil/appareils");
    await p.locator("[data-current-device]").waitFor();
    await p.goto(BASE + "/");
    await p.goto(BASE + "/finance/resultat");
    assert.deepEqual(violations, [], "aucune violation CSP");
  });

  await step("IA.LTAIR : question, suite, refus d'agir, historique effacé", async () => {
    const { page: p } = await loginAs("demo.direction@altair.local");
    await p.waitForURL(BASE + "/");
    await p.locator("[data-idea-link]").click();
    await p.waitForURL(/\/ialtair/);
    await p.getByText("sans service d'intelligence artificielle").first().waitFor();
    await p.fill("#question", "Quel est mon CA le mois dernier ?");
    await p.press("#question", "Enter");
    await p.waitForURL(/\/ialtair\?c=/);
    await p.locator('[data-bloc="ca"] [data-figure]').first().waitFor();
    assert.match(await p.locator('[data-bloc="ca"] [data-sources]').first().innerText(), /Sources dans ALTAIR/);
    const pose = async (q, bloc) => {
      const n = await p.locator("[data-conversation] > li").count();
      await p.fill("#question", q);
      await p.press("#question", "Enter");
      await p
        .locator("[data-conversation] > li")
        .nth(n + 1)
        .waitFor();
      await p.locator(`[data-conversation] > li:last-child [data-bloc="${bloc}"]`).waitFor();
    };
    await pose("et la semaine dernière ?", "ca");
    await pose("supprime la facture 12", "action");
    await shot(p, "02-ialtair");
    acceptNextConfirm(p);
    await p.getByRole("button", { name: "Effacer la conversation" }).click();
    await p.waitForURL(/effacee=1/);
    await p.getByText("Conversation effacée.").waitFor();
  });
}

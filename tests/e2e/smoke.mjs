/**
 * Parcours de bout en bout sur l'application lancée (pnpm build && pnpm start, base de démo).
 * Usage : BASE_URL=http://localhost:3000 DEMO_PASSWORD=... pnpm test:e2e
 * Utilise Playwright (bibliothèque) ; SCREENSHOTS=dossier pour enregistrer des captures.
 */
import { chromium, devices } from "playwright";
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHmac } from "node:crypto";
import pg from "pg";
import { PDFDocument, StandardFonts } from "pdf-lib";

/** Établissement « Brasserie Démo » sur une page HACCP (le choix s'applique sans bouton depuis H-05) : ouvert par l'adresse. */
async function pickBrasserie(p) {
  if (!(await p.locator("#h-e").count())) return;
  const v = await p.locator("#h-e option", { hasText: "Brasserie Démo" }).getAttribute("value");
  const u = new URL(p.url());
  if (u.searchParams.get("e") === v) return;
  u.searchParams.set("e", v);
  await p.goto(u.toString());
}

/** Code TOTP (RFC 6238, SHA-1, 6 chiffres, 30 s) d'une clé base32 affichée à l'écran : comme une application d'authentification. */
function totpCode(b32, now = Date.now()) {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of b32.replace(/[\s=]/g, "").toUpperCase()) bits += A.indexOf(ch).toString(2).padStart(5, "0");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)));
  const h = createHmac("sha1", key).update(msg).digest();
  const o = h[h.length - 1] & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PW = process.env.DEMO_PASSWORD;
if (!PW) { console.error("DEMO_PASSWORD requis"); process.exit(2); }
const SHOTS = process.env.SCREENSHOTS;
const results = [];
let e2eSupplier = "";
const step = async (name, fn) => {
  try { await fn(); results.push(["✓", name]); }
  catch (e) {
    results.push(["✗", name, e.message.split("\n")[0]]);
    // Détail pour la CI : sélecteur attendu (journal d'appel de Playwright) et adresse de chaque page ouverte.
    console.error(`✗ ${name}\n${e.message.split("\n").slice(0, 12).join("\n")}`);
    for (const c of browser.contexts()) for (const pg of c.pages()) console.error(`  page ouverte : ${pg.url()}`);
    if (SHOTS) for (const c of browser.contexts()) for (const pg of c.pages()) await pg.screenshot({ path: path.join(SHOTS, `echec-${results.length}.png`), fullPage: true }).catch(() => {});
  }
};

// Caméra simulée : la borne de pointage prend une photo (réglage « À chaque pointage » choisi plus loin).
const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + ".png"), fullPage: true }); };

async function loginAs(email, password = PW) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "fr-FR", colorScheme: "dark" });
  const page = await ctx.newPage();
  await page.goto(BASE + "/login");
  await page.fill("#email", email);
  await page.fill("#password", password);
  await page.click("button[type=submit]");
  return { ctx, page };
}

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

// v0.233 : Fournisseurs, Mercuriales et Meilleur prix sont réservés à la centrale d'achat ALTAIR
// (super-administrateur ou responsable des achats). Les comptes de démonstration qui créent
// fournisseurs et tarifs dans ce parcours reçoivent donc le rôle « responsable des achats ».
async function setCentralPurchasing(on) {
  const sql = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await sql.connect();
  try {
    await sql.query("UPDATE users SET platform_purchasing = $1 WHERE email IN ('demo.direction@altair.local', 'demo.gerant@altair.local')", [on]);
  } finally { await sql.end(); }
}
await setCentralPurchasing(true);
const owner = await loginAs("demo.direction@altair.local");
await step("propriétaire : tableau de bord avec bandeau DÉMO et chiffres traçables", async () => {
  await owner.page.waitForURL(BASE + "/");
  await owner.page.getByText("ENVIRONNEMENT DE DÉMONSTRATION").waitFor();
  // La démo couvre du 1er janvier N-2 au jour même : le mois en cours a des ventes, même le 1er du mois.
  assert.match(await owner.page.locator('[data-figure="revenue_ttc"] [data-value]').innerText(), /€/);
  // Comparaison N-1 : l'an dernier est couvert, la valeur s'affiche.
  assert.match(await owner.page.locator('[data-figure="revenue_ttc"] [data-last-year]').innerText(), /N-1 : [\d\s\u202f]+,\d{2}/);
  await owner.page.locator('[data-figure="operating_result"] summary').click();
  assert.ok(await owner.page.locator('[data-figure="operating_result"]').getByText(/Donnée estimée/).isVisible());
  assert.ok(await owner.page.locator('[data-figure="operating_result"]').getByText("CA HT − charges").isVisible());
  // Sans réglage personnel, le propriétaire a l'accueil « Direction » (lot 7, UX-003) : trésorerie, factures, avis ; pas les réservations.
  await owner.page.locator("[data-dashboard-layout=direction]").waitFor();
  for (const t of ["banque", "factures", "avis"]) assert.ok(await owner.page.locator(`[data-tile="${t}"]`).isVisible(), `tuile ${t}`);
  assert.equal(await owner.page.locator('[data-tile="reservations"]').count(), 0, "la fonction Direction masque les réservations");
  assert.equal(await owner.page.locator('main a[href^="/modules/"]').count(), 0, "aucun lien vers un module « à venir » sur le centre de commande");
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
  await p.getByText("1 ligne(s) importée(s)").waitFor();
  await p.setInputFiles("#file", file);
  await p.click("text=Vérifier et importer");
  await p.getByText(/déjà été importé/).waitFor();
  await shot(p, "03-ventes");
});

await step("propriétaire : fichier invalide rejeté avec numéros de ligne", async () => {
  const p = owner.page;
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
  await p.locator('[data-connector="cashpad"]').getByText("API non confirmée").waitFor();
  await shot(p, "06-connect");
  // Filtre par catégorie : la caisse seule, avec un état honnête (jamais « connecté » sans test réel).
  await p.locator('[data-connect-filter] [data-family="caisse"]').click();
  await p.waitForURL(BASE + "/connect?categorie=caisse");
  assert.equal(await p.locator('[data-connector="cashpad"]').getAttribute("data-availability"), "unavailable");
  assert.equal(await p.locator('[data-connector="pennylane"]').count(), 0);
  await p.locator('[data-connect-filter] [data-family="banque"]').click();
  await p.locator('[data-connector="bank_aggregator"]').getByText("Import des relevés bancaires").first().waitFor();
  await p.goto(BASE + "/administration");
  await p.getByText("Holding Démo SAS").first().waitFor();
  const inv = p.locator("[data-invite]");
  await inv.locator("#inv-name").fill("Claire Comptable");
  await inv.locator("#inv-email").fill("claire.compta@demo.altair.local");
  // Rôle complet (v0.251) : dans le volet replié sous les rôles par module.
  await inv.getByText("Ou donner un rôle complet").click();
  await inv.locator("#inv-role").selectOption("accountant");
  await inv.getByRole("button", { name: "Inviter" }).click();
  await inv.getByLabel("Lien à copier").waitFor();
  assert.match(await inv.getByLabel("Lien à copier").inputValue(), /\/bienvenue#jeton=/);
  await p.locator('[data-member="claire.compta@demo.altair.local"]').getByText("invitation en attente").waitFor();
  // Rôles par module (v0.251) : HACCP en modification et Achats en lecture, montrés en pastilles.
  await p.goto(BASE + "/administration");
  const inv2 = p.locator("[data-invite]");
  await inv2.locator("#inv-name").fill("Karim Modules");
  await inv2.locator("#inv-email").fill("karim.modules@demo.altair.local");
  await inv2.locator("#inv-haccp-modification").check();
  await inv2.locator("#inv-achats-lecture").check();
  await inv2.getByRole("button", { name: "Inviter" }).click();
  await inv2.getByLabel("Lien à copier").waitFor();
  const karim = p.locator('[data-member="karim.modules@demo.altair.local"]');
  await karim.getByText("HACCP · lecture et modification").waitFor();
  await karim.getByText("Achats · lecture").waitFor();
  await shot(p, "07-administration");
  // Double authentification retirée partout (ADR-205) : plus de carte de réglage dans l'administration.
  assert.equal(await p.locator("[data-mfa-policy]").count(), 0, "aucune carte de double authentification");
  // Journal, consultations sensibles et fichiers téléchargés retirés de la page (05/12) ; le journal reste à sa page.
  assert.equal(await p.getByText(/30 derniers événements|Consultations sensibles|Fichiers générés téléchargés/).count(), 0, "plus de journaux sur l'administration");
  await p.locator("[data-audit-journal-link]").click();
  await p.waitForURL(/\/administration\/journal/);
  await p.getByRole("button", { name: "Vérifier l'intégrité du journal" }).waitFor();
  // ALTAIR Mail (v0.160) : plus de module « à venir » ; boîte de réception ouverte, connexion Google en attente sans application.
  await p.goto(BASE + "/boite-mail/boites");
  await p.getByRole("heading", { name: "Boîtes mail reliées" }).waitFor();
});

await step("budget mensuel : objectifs de l'année, budget contre réalisé, tuile d'accueil, lecture seule", async () => {
  await owner.page.goto(BASE + "/");
  await owner.page.locator('[data-tile="budget"]').getByText("Budget du mois (CA HT)").waitFor();
  await owner.page.goto(BASE + "/finance/budget");
  const vs = owner.page.locator("[data-budget-vs-actual]");
  await vs.getByText(/Budget et réalisé/).waitFor();
  assert.match(await vs.locator('[data-budget-line="revenueHt"] [data-gap]').innerText(), /% de l'objectif/);
  await owner.page.selectOption("#b-e", { label: "Brasserie Démo" });
  await owner.page.getByRole("button", { name: "Afficher" }).click();
  const month = new Date().toISOString().slice(0, 7);
  const box = owner.page.locator(`[data-budget-month="${month}"]`);
  await box.locator("input[name=foodCostPct]").fill("27,5");
  await box.getByRole("button", { name: "Enregistrer" }).click();
  await box.getByText(/Objectif de .* enregistré\./).waitFor();
  await owner.page.reload();
  assert.equal(await owner.page.locator(`[data-budget-month="${month}"] input[name=foodCostPct]`).inputValue(), "27,5");
  const ro = await loginAs("demo.lecture@altair.local");
  await ro.page.waitForURL(BASE + "/");
  await ro.page.goto(BASE + "/finance/budget");
  await ro.page.locator("[data-budget-vs-actual]").waitFor();
  assert.equal(await ro.page.getByRole("button", { name: "Enregistrer" }).count(), 0, "lecture seule : pas de saisie");
  await ro.ctx.close();
});

await step("prévisions : CA prévu par jour, seuil de rentabilité, simulateur « et si », lecture seule possible", async () => {
  const p = owner.page;
  await p.goto(BASE + "/finance/previsions?h=7");
  await p.locator("[data-forecast]").getByText(/Chiffre d'affaires prévu/).waitFor();
  assert.equal(await p.locator("[data-forecast-day]").count(), 7);
  await p.locator("[data-break-even]").getByText(/Seuil de rentabilité/).first().waitFor();
  const sim = p.locator("[data-simulator]");
  await sim.getByLabel("Prix de vente (%)").fill("5");
  await sim.getByRole("button", { name: "Simuler" }).click();
  await p.waitForURL(/[?&]p=5/);
  await p.locator('[data-sim-line="revenue"]').waitFor();
  await shot(p, "70-previsions");
  await p.goto(BASE + "/finance/previsions?f=abc");
  await p.getByText(/Food cost visé : nombre invalide/).waitFor();
  const ro = await loginAs("demo.lecture@altair.local");
  await ro.page.waitForURL(BASE + "/");
  await ro.page.goto(BASE + "/finance/previsions");
  await ro.page.locator("[data-simulator]").waitFor();
  await ro.ctx.close();
});

await step("profil : page sécurité, CSP avec nonce sans violation", async () => {
  const p = owner.page;
  const violations = [];
  p.on("console", (m) => { if (m.type() === "error" && /Content Security Policy|CSP/i.test(m.text())) violations.push(m.text()); });
  const res = await p.goto(BASE + "/profil");
  assert.match(res.headers()["content-security-policy"] ?? "", /script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
  // Double authentification retirée (ADR-205) ; sessions et appareils retirés de la page à la demande du porteur (05/12).
  await p.getByText("Changer le mot de passe").first().waitFor();
  assert.equal(await p.getByText("Appareils connus").count(), 0, "plus de liste des appareils");
  assert.equal(await p.getByText("Sessions ouvertes").count(), 0, "plus de liste des sessions");
  // Installation sur le téléphone : carte en tête de page, sans la liste d'étapes (05/12).
  await p.locator("[data-install-card] [data-install]").waitFor();
  const installBox = await p.locator("[data-install-card]").boundingBox();
  const identityBox = await p.locator("section", { has: p.getByText("Identité", { exact: true }) }).last().boundingBox();
  assert.ok(installBox && identityBox && installBox.y < identityBox.y, "carte d'installation en haut du profil");
  assert.equal(await p.getByText("Double authentification", { exact: true }).count(), 0, "plus de carte de double authentification");
  await shot(p, "08-profil");
  await p.goto(BASE + "/");
  await p.goto(BASE + "/finance/resultat");
  assert.deepEqual(violations, [], "aucune violation CSP");
});

await step("achats : fournisseur, facture à 2 lignes avec totaux exacts, historique des prix", async () => {
  const p = owner.page;
  const name = `Primeur E2E ${Date.now()}`;
  e2eSupplier = name;
  await p.goto(BASE + "/fournisseurs?nouveau=1");
  await p.locator("[data-supplier-lookup]").waitFor();
  await p.fill("#s-name", name);
  await p.fill("#s-paymentTermsDays", "30");
  await p.click("button:has-text('Créer le fournisseur')");
  await p.waitForURL(/\/fournisseurs\/[0-9a-f-]{36}/);
  await p.click("text=Saisir une facture");
  await p.waitForURL(/achats\/factures\/nouvelle/);
  await p.fill("#i-num", `E2E-${Date.now()}`);
  await p.fill("#i-date", "2026-11-05");
  await p.fill('[aria-label="Désignation ligne 1"]', "Tomates E2E");
  await p.fill('[aria-label="Quantité ligne 1"]', "2,5");
  await p.fill('[aria-label="Prix unitaire HT ligne 1"]', "12,345");
  await p.click("text=Ajouter une ligne");
  await p.fill('[aria-label="Désignation ligne 2"]', "Vin E2E");
  await p.selectOption('[aria-label="Catégorie ligne 2"]', "beverage");
  await p.selectOption('[aria-label="Unité ligne 2"]', "bouteille");
  await p.fill('[aria-label="Quantité ligne 2"]', "6");
  await p.fill('[aria-label="Prix unitaire HT ligne 2"]', "8,90");
  await p.selectOption('[aria-label="TVA ligne 2"]', "0.20");
  await p.getByText("100,00 €").first().waitFor().catch(() => {});
  await shot(p, "09-saisie-facture");
  await p.click("button:has-text('Enregistrer la facture')");
  await p.waitForURL(/achats\/factures\/[0-9a-f-]{36}\?cree=1/);
  // 30,86 + 53,40 = 84,26 HT ; TVA 1,70 + 10,68 = 12,38 ; TTC 96,64
  await p.getByText("96,64 €").first().waitFor();
  await p.getByText("Échéance").waitFor();
  // Lu dans la case qui suit « Échéance » : la date du jour (création) peut aussi valoir 05/12/2026.
  assert.equal((await p.locator("dt", { hasText: "Échéance" }).locator("xpath=following-sibling::dd[1]").innerText()).trim(), "05/12/2026", "échéance = date + 30 j");
  await shot(p, "10-facture");
  await p.goto(BASE + "/achats/prix");
  await p.getByText("Tomates E2E").waitFor();
  // Prix depuis Pennylane : page ouverte sans Pennylane relié (état vide, aucun appel).
  await p.getByRole("link", { name: "Prix depuis Pennylane" }).click();
  await p.getByRole("heading", { name: "Prix depuis Pennylane" }).waitFor();
  await p.getByText("Aucune facture fournisseur lue").waitFor();
  // Hausses de prix (v0.397) : page ouverte depuis le menu Achats.
  await p.goto(BASE + "/achats/prix/hausses");
  await p.getByRole("heading", { name: "Hausses de prix" }).waitFor();
});

await step("stocks : brouillon d'inventaire compté puis supprimé", async () => {
  const p = owner.page;
  await p.goto(BASE + "/stocks/inventaires");
  await p.click('[data-modal-open="nouvel-inventaire"]');
  await p.fill("#n-label", "E2E");
  await p.getByRole("button", { name: /Commencer l.inventaire/ }).click();
  await p.waitForURL(/\/stocks\/inventaires\/[0-9a-f-]{36}/);
  await p.fill('[aria-label="Quantité Tomates E2E"]', "2,5");
  await p.getByText(/1 \/ \d+ produits comptés/).waitFor();
  await p.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await p.getByText(/enregistré/i).first().waitFor();
  await shot(p, "11-inventaire");
  await p.click("button:has-text('Supprimer ce brouillon')");
  await p.waitForURL(/\/stocks\/inventaires$/);
});

await step("stocks : produit créé, seuils, perte déclarée, stock et export", async () => {
  const p = owner.page;
  const name = `Crème E2E ${Date.now()}`;
  await p.goto(BASE + "/stocks/produits/nouveau");
  await p.fill("#p-name", name);
  await p.selectOption("#p-unit", "L");
  // Famille choisie dans la liste (v0.258) : « Nouvelle famille… » ouvre la saisie.
  await p.selectOption("#p-family", "__new__");
  await p.fill('[aria-label="Nom de la nouvelle famille"]', "Crèmerie");
  await p.fill("#p-zone", "Chambre froide");
  await p.fill("#p-pack", "Carton");
  await p.fill("#p-packsize", "6");
  await p.fill("#p-price", "4,20");
  // Code-barres EAN-13 valide (clé GS1 calculée), unique à chaque exécution.
  const body = ("200" + String(Date.now()).slice(-9)).padStart(12, "0");
  const key = (10 - ([...body].reverse().reduce((t, c, i) => t + Number(c) * (i % 2 === 0 ? 3 : 1), 0) % 10)) % 10;
  const ean = body + key;
  await p.fill("#p-barcode", "123");
  await p.click("button:has-text('Créer le produit')");
  await p.getByText(/Code-barres : 8, 12, 13 ou 14 chiffres/).waitFor();
  assert.equal(await p.inputValue("#p-name"), name, "la saisie reste après une erreur");
  assert.equal(await p.inputValue("#p-price"), "4,20");
  // Le formulaire rendu par le serveur reste branché sur l'action serveur (envoi possible avant le chargement du JavaScript).
  const ssr = await (await p.request.get(BASE + "/stocks/produits/nouveau")).text();
  assert.match(ssr, /<form[^>]*method="POST"/i, "formulaire produit en POST côté serveur");
  assert.match(ssr, /name="\$ACTION_ID_/, "action serveur présente dans le HTML");
  await p.fill("#p-barcode", ean);
  await p.click("button:has-text('Créer le produit')");
  await p.waitForURL(/\/stocks\/produits\/[0-9a-f-]{36}\?cree=1/);
  await p.getByText("4,20 € / L").first().waitFor();
  await p.fill(`[aria-label="Stock minimum ${name}"]`, "3");
  await p.fill(`[aria-label="Stock cible ${name}"]`, "12");
  await p.click("button:has-text('Enregistrer les seuils')");
  await p.getByText(/Seuils enregistrés/).waitFor();
  await p.fill("#l-qty", "50");
  await p.selectOption("#l-unit", "cl");
  await p.selectOption("#l-reason", "peremption");
  await p.click("button:has-text('Déclarer la perte')");
  await p.getByText("Perte enregistrée : 2,10 € HT.").waitFor(); // 0,5 L × 4,20
  await shot(p, "13-produit");
  await p.goto(BASE + "/stocks?q=" + encodeURIComponent("Crème E2E"));
  await p.getByText(name).first().waitFor();
  await shot(p, "14-stock");
  const csv = await p.request.get(BASE + "/stocks/export");
  assert.equal(csv.status(), 200);
  assert.ok((await csv.text()).includes("Crème E2E"), "export CSV contient le produit");
  await p.goto(BASE + "/stocks/pertes");
  // Dans le tableau des déclarations (le formulaire « Nouvelle déclaration », fermé, liste aussi le produit).
  await p.locator("table").getByText(name).first().waitFor();
  // Scan à l'inventaire (code tapé, comme une douchette) : le produit est retrouvé.
  await p.goto(BASE + "/stocks/inventaires");
  await p.click('[data-modal-open="nouvel-inventaire"]');
  await p.fill("#n-label", "E2E scan");
  await p.getByRole("button", { name: /Commencer l.inventaire/ }).click();
  await p.waitForURL(/\/stocks\/inventaires\/[0-9a-f-]{36}/);
  await p.click("[data-barcode-open]");
  await p.fill("[data-barcode-input]", ean);
  await p.press("[data-barcode-input]", "Enter");
  await p.locator("[data-scan-result]").getByText(`${name} : saisissez la quantité comptée.`).waitFor();
  await p.locator(`[aria-label="Quantité ${name}"]`).waitFor();
  await shot(p, "14b-inventaire-scan");
  await p.click("button:has-text('Supprimer ce brouillon')");
  await p.waitForURL(/\/stocks\/inventaires$/);
  await p.goto(BASE + "/recherche?q=" + ean);
  await p.locator('[data-search-group="produits"]').getByRole("link", { name }).waitFor();
});

await step("commandes : bon de commande, réception partielle, facture préremplie, demande d'avoir soldée", async () => {
  const p = owner.page;
  await p.goto(BASE + "/achats/commandes/nouvelle");
  await p.selectOption("#o-sup", { label: e2eSupplier });
  await p.click("button:has-text('Continuer')");
  await p.waitForURL(/\/achats\/commandes\/[0-9a-f-]{36}$/);
  await p.fill('[aria-label="Quantité Tomates E2E"]', "3");
  await p.getByText("37,04 €").first().waitFor(); // 3 × 12,345 = 37,035 → 37,04
  await shot(p, "15-commande");
  await p.click("button:has-text('Valider la commande')");
  await p.getByText(/Commande BC-\d{4}-\d{4} validée/).waitFor();
  await p.reload();
  await p.getByText("Réceptionner la livraison").waitFor();
  // Bon de livraison photographié : lu sans clé d'IA (OCR local, simulé en CI), comparé à la commande, réception préremplie.
  await p.locator("[data-supplier-control]").getByText("Aucun bon de livraison lu pour cette commande.").waitFor();
  await p.setInputFiles('[aria-label="Photo ou PDF du bon de livraison"]', { name: "bl.png", mimeType: "image/png", buffer: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("ALTAIR-OCR:BON DE LIVRAISON N° BL-E2E\nTomates E2E 2 kg 12,345 24,69\nTotal HT 24,69", "utf8")]) });
  await p.getByText(/Bon de livraison lu/).first().waitFor();
  await p.locator("[data-supplier-control]").getByText(/lu sur le serveur ALTAIR/).waitFor();
  // v0.257 : on touche le produit, la fenêtre s'ouvre au centre (quantité, prix, commentaire, date limite, lot).
  await p.locator('[data-reception-line="Tomates E2E"]').click();
  const modal = p.locator("[data-reception-modal]");
  await modal.waitFor();
  await modal.locator('[aria-label="Quantité reçue Tomates E2E"]').fill("2");
  await modal.getByText(/en moins : ajouté à la demande d'avoir/).waitFor();
  await modal.locator("summary").click();
  const dlc = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
  await modal.locator('[aria-label="Date limite Tomates E2E"]').fill(dlc);
  await modal.locator('[aria-label="Numéro de lot Tomates E2E"]').fill("LOT-E2E");
  await modal.locator("[data-reception-save]").click();
  await p.locator('[data-reception-line="Tomates E2E"][data-state="ecart"]').waitFor();
  // v0.433 (A-05) : date, heure et n° de BL sont repliés sous « Reçue aujourd'hui… · modifier ».
  await p.locator("[data-reception-details] summary").click();
  await p.fill("#r-bl", "BL-E2E");
  const orderUrl = p.url().split("?")[0];
  // v0.250 : la tomate manquante crée la demande d'avoir toute seule, ouverte pour être relue et envoyée d'un clic.
  await p.click("button:has-text('Valider la réception')");
  await p.getByText(/Écart à la livraison : demande DA-\d{4}-\d{4} créée automatiquement \(12,35 € HT\)/).waitFor();
  const creditUrl = p.url().split("?")[0];
  await p.locator('[data-credit-line="Tomates E2E"]').getByText("Produit manquant").waitFor();
  await p.goto(orderUrl);
  await p.goto(BASE + "/stocks/dates-limites");
  await p.locator('tr[data-expiry="Tomates E2E"]').getByText("LOT-E2E").waitFor();
  await p.goto(orderUrl);
  await p.click("text=Saisir la facture");
  await p.waitForURL(/achats\/factures\/nouvelle\?commande=/);
  await p.getByText(/Facture de la commande BC-/).waitFor();
  await p.fill("#i-num", `FC-E2E-${Date.now()}`);
  await p.click("button:has-text('Enregistrer la facture')");
  await p.waitForURL(/achats\/factures\/[0-9a-f-]{36}\?cree=1/);
  await p.getByText("24,69 €").first().waitFor();
  // Demande d'avoir de la tomate manquante (créée à la réception), puis avoir reçu.
  await p.goto(creditUrl);
  await p.getByText("12,35 €").first().waitFor(); // 1 kg manquant × 12,345 = 12,35
  await shot(p, "16-demande-avoir");
  await p.getByRole("button", { name: /Marquer comme envoyée|Déjà envoyée autrement/ }).click();
  await p.getByText("Envoyée", { exact: true }).first().waitFor();
  // Photo du produit jointe à la demande, visible sur la fiche et sur le document imprimable.
  const crPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGM4EWCAFTEMLQkAMKhSAe3LdZMAAAAASUVORK5CYII=", "base64");
  await p.setInputFiles("#cr-photo", { name: "tomates.png", mimeType: "image/png", buffer: crPng });
  await p.getByRole("button", { name: "Joindre la photo" }).click();
  await p.getByText("Photo ajoutée à la demande.").waitFor();
  const crImg = p.locator("[data-credit-photos] img").first();
  await crImg.waitFor();
  const crSrc = await crImg.getAttribute("src");
  // Lue par le navigateur (comme l'image affichée) : le contexte API de Playwright réutilisait une connexion keep-alive
  // déjà fermée par le serveur (ECONNRESET sur main, 06/12/2026) ; le navigateur rejoue seul une requête GET sur socket périmé.
  const crRes = await p.evaluate(async (src) => { const r = await fetch(src, { cache: "no-store" }); return { status: r.status, type: r.headers.get("content-type") ?? "" }; }, crSrc);
  assert.equal(crRes.status, 200);
  assert.match(crRes.type, /^image\//);
  await shot(p, "16b-demande-avoir-photo");
  await p.click("text=Saisir l'avoir reçu");
  await p.getByText(/Avoir de la demande DA-/).waitFor();
  await p.fill("#i-num", `AV-E2E-${Date.now()}`);
  await p.getByRole("button", { name: /Enregistrer l.avoir/ }).click();
  await p.waitForURL(/achats\/factures\/[0-9a-f-]{36}\?cree=1/);
  await p.click("text=demande d'avoir");
  await p.getByText("Avoir reçu", { exact: true }).first().waitFor();
  // Commander à nouveau depuis la commande reçue : brouillon prérempli.
  await p.goto(orderUrl);
  await p.locator("[data-reorder-form]").getByRole("button", { name: "Commander à nouveau" }).click();
  await p.waitForURL(/achats\/commandes\/[0-9a-f-]{36}\?ok=recommande/);
  await p.getByText("Nouveau brouillon prérempli depuis la commande précédente.").waitFor();
  assert.notEqual(p.url().split("?")[0], orderUrl.split("?")[0]);
});

await step("menus : fiche technique avec coût par portion et food cost exacts", async () => {
  const p = owner.page;
  await p.goto(BASE + "/menus/nouvelle");
  await p.fill("#r-name", `Salade E2E ${Date.now()}`);
  await p.fill("#r-portions", "2");
  await p.fill("#r-price", "11,00");
  await p.click("text=Ajouter un ingrédient");
  await p.selectOption('[aria-label="Ingrédient 1"]', { label: "Tomates E2E" });
  await p.selectOption('[aria-label="Unité 1"]', "g");
  await p.fill('[aria-label="Quantité 1"]', "500");
  // 0,5 kg × 12,345 = 6,1725 → 3,08625 par portion ; HT 10,00 → food cost 30,9 %
  await p.getByText("30,9 %").first().waitFor();
  await p.click("button:has-text('Enregistrer la fiche')");
  await p.waitForURL(/\/menus\/[0-9a-f-]{36}\?cree=1/);
  await p.getByText("3,09 €").first().waitFor();
  await p.getByText("30,9 %").first().waitFor();
  await shot(p, "12-fiche-technique");
  const recipeUrl = p.url().replace(/\?.*$/, "");
  // Fiche de fabrication pour 4 portions : 500 g × 2 = 1 kg
  await p.click("text=Fiche de fabrication");
  await p.waitForURL(/\/fabrication$/);
  await p.getByText("500 g").first().waitFor();
  await p.fill("#f-portions", "4");
  await p.click("button:has-text('Recalculer')");
  await p.getByText("1 kg", { exact: true }).waitFor();
  await shot(p, "19-fiche-fabrication");
  // Duplication, puis la copie sert de préparation dans une autre fiche
  await p.goto(recipeUrl);
  await p.click("button:has-text('Dupliquer')");
  await p.getByText("Copie créée.").waitFor();
  await p.goto(BASE + "/menus/nouvelle");
  await p.fill("#r-name", `Assiette E2E ${Date.now()}`);
  await p.click("text=Ajouter un ingrédient");
  const copyOption = await p.locator('[aria-label="Ingrédient 1"] optgroup[label="Préparations"] option', { hasText: "(copie)" }).first().getAttribute("value");
  await p.selectOption('[aria-label="Ingrédient 1"]', copyOption);
  await p.fill('[aria-label="Quantité 1"]', "1");
  await p.getByText("3,09 €").first().waitFor(); // 1 portion de la copie : 6,1725 / 2 = 3,08625
  await p.click("button:has-text('Enregistrer la fiche')");
  await p.waitForURL(/\/menus\/[0-9a-f-]{36}\?cree=1/);
  await p.getByText("préparation", { exact: true }).first().waitFor();
  await p.goto(BASE + "/menus");
  await p.getByText("Salade E2E").first().waitFor();
});

await step("tarifs et alertes : mercuriale CSV, hausse > 20 % signalée, valorisation CUMP", async () => {
  const p = owner.page;
  // Seuil de hausse réglable (ADR-090) : 20 % pour l'organisation pendant ce parcours.
  await p.goto(BASE + "/achats/reglages");
  await p.fill("#pc-riseThresholdPct", "20");
  await p.click("button:has-text('Enregistrer les seuils')");
  await p.getByText("Seuils d'achat enregistrés").first().waitFor();
  await p.goto(BASE + "/fournisseurs");
  await p.getByRole("link", { name: e2eSupplier }).first().click();
  await p.click("text=Importer une mercuriale");
  await p.waitForURL(/\/fournisseurs\/[0-9a-f-]{36}\/tarifs$/);
  // Fichier choisi (ou déposé à la souris) : lu aussitôt, sans autre clic (v0.206).
  await p.setInputFiles("#t-file", { name: "mercuriale.csv", mimeType: "text/csv", buffer: Buffer.from("Mercuriale E2E\nDésignation;Prix HT;Unité\nTomates E2E;15,90;kg\nCarottes nouvelles E2E;3,00;KG\n", "utf8") });
  await p.getByText("Hausse > 20 %").first().waitFor();
  await p.getByText("+28,8 %").waitFor(); // 12,345 → 15,90
  // Produit absent d'ALTAIR : proposé à la création, famille et unité devinées.
  await p.getByText("Nouveau produit", { exact: true }).waitFor();
  await p.getByText("Fruits et légumes · par kg").waitFor();
  await shot(p, "19-mercuriale");
  await p.click("button:has-text('Enregistrer : 1 prix et 1 nouveau produit')");
  await p.getByText(/1 produit créé · 2 prix mis à jour, dont 1 hausse/).waitFor();
  // Suppression de toute la mercuriale proposée sur la fiche du fournisseur (v0.217), sans l'exécuter ici.
  await p.goto(p.url().replace(/\/tarifs$/, ""));
  await p.locator("[data-supplier-mercuriale-delete] button").getByText("Supprimer toute la mercuriale").waitFor();
  // Achats › Mercuriales : choisir le fournisseur suffit (sans Entrée) pour afficher la suppression de toute sa mercuriale.
  await p.goto(BASE + "/achats/mercuriales");
  await p.getByLabel("Fournisseur", { exact: true }).selectOption({ label: e2eSupplier });
  await p.waitForURL(/fournisseur=[0-9a-f-]{36}/);
  await p.locator("[data-mercuriale-delete] button").getByText("Supprimer toute la mercuriale").waitFor();
  // Masquer une ligne dans Commandes (v0.222), puis la réafficher : elle reste dans la mercuriale.
  { const u = new URL(p.url()); u.searchParams.set("vue", "references"); u.searchParams.set("q", "Tomates E2E"); await p.goto(u.toString()); }
  await p.locator("[data-mercuriale=references] button", { hasText: "Masquer" }).first().click();
  await p.locator("[data-offer-hidden]").first().waitFor();
  await p.locator("[data-mercuriale=references] button", { hasText: "Afficher" }).first().click();
  await p.locator("[data-mercuriale=references] button", { hasText: "Masquer" }).first().waitFor();
  await p.goto(BASE + "/alertes");
  await p.getByText("Tomates E2E : +28,8 %").waitFor();
  await p.getByText(/Plus de 20 % sur 90 jours/).first().waitFor();
  await shot(p, "20-alertes");
  // Retour au défaut du cahier des charges (champ vide = hériter).
  await p.goto(BASE + "/achats/reglages");
  await p.fill("#pc-riseThresholdPct", "");
  await p.click("button:has-text('Enregistrer les seuils')");
  await p.getByText("Seuils d'achat enregistrés").first().waitFor();
  await p.reload();
  await p.locator('[data-purchase-control="organisation"] [data-origin="riseThresholdPct"]').getByText("(cahier des charges)").waitFor();
  await p.goto(BASE + "/stocks/inventaires");
  await p.getByText("Coût moyen pondéré (CUMP)").click();
  await p.click("button:has-text('Enregistrer la méthode')");
  await p.getByText("Méthode de valorisation enregistrée").waitFor();
  await p.goto(BASE + "/stocks");
  await p.getByText("Coût moyen pondéré (CUMP) · estimation de gestion").waitFor();
  await p.goto(BASE + "/stocks/inventaires");
  await p.getByText("Dernier prix d'achat", { exact: true }).click();
  await p.click("button:has-text('Enregistrer la méthode')");
  await p.getByText("Méthode de valorisation enregistrée").waitFor();
});

let first = "";
await step("équipe : fiche salarié, contrat CDI, NIR chiffré, avenant, registre du personnel", async () => {
  const p = owner.page;
  first = `E2E${Date.now().toString().slice(-6)}`;
  // Audit RH R-13 : embauche en 8 champs par défaut, fiche complète en un lien.
  await p.goto(BASE + "/equipe/nouveau");
  await p.waitForSelector("[data-quick-hire]");
  await p.goto(BASE + "/equipe/nouveau?complet=1");
  await p.selectOption("#e-team", "Cuisine");
  await p.fill("#e-firstName", first);
  await p.fill("#e-birthName", "Testeur");
  await p.fill("#e-ss", "2 90 02 2A 004 011 19");
  await p.fill("#e-birthDate", "1990-02-15");
  // v0.271 : le CDI rempli depuis la trame de l'avocat exige lieu, pays de naissance et nationalité.
  await p.fill("#e-birthPlace", "Ajaccio");
  await p.fill("#e-birthCountry", "France");
  await p.selectOption("#e-nationality", "française");
  await p.fill("#e-addressLine", "2 avenue Fictive");
  await p.fill("#e-postalCode", "75000");
  await p.fill("#e-city", "Paris");
  await p.fill("#e-email", `${first.toLowerCase()}@exemple.test`);
  // v0.264 : poste choisi dans la liste HCR, classification remplie et verrouillée.
  await p.selectOption("#c_k-position", "Employé polyvalent");
  await p.locator("[data-position-locked]", { hasText: "I-2" }).waitFor();
  await p.fill("#c_k-startDate", "2026-01-05");
  await p.fill("#c_k-weeklyHours", "39");
  await p.fill("#c_k-hourlyRateGross", "12,50");
  assert.equal(await p.inputValue("#c_k-monthlyGross"), "2134,17", "salaire mensuel calculé (39 h, heures majorées HCR)");
  await p.click("button:has-text('Créer le salarié')");
  await p.waitForURL(/\/equipe\/[0-9a-f-]{36}\?cree=1/);
  await p.getByText("Fiche salarié créée.").waitFor();
  await p.getByText(/^•+1119$/).waitFor();
  await p.click("text=Afficher en clair");
  await p.getByText("290022A00401119").waitFor();
  await shot(p, "21-fiche-salarie");
  // Erreur 2482472772 (v0.216) : l'onglet Congés plantait dès qu'un compteur s'affichait.
  await p.getByRole("navigation", { name: "Sections de la fiche" }).getByRole("link", { name: "Congés et Absences", exact: true }).click();
  await p.locator("[data-leave-summary]").waitFor();
  assert.equal(await p.getByText("Une erreur est survenue").count(), 0, "onglet Congés de la fiche salarié affiché");
  await p.getByRole("navigation", { name: "Sections de la fiche" }).getByRole("link", { name: "Contrats", exact: true }).click();
  // Fiche v0.206 : Actions › Déclarer un changement › Créer un avenant › Suivant.
  await p.locator("[data-menu=contrat-actions] summary").click();
  await p.getByRole("menuitem", { name: "Déclarer un changement" }).click();
  await p.getByRole("button", { name: "Suivant" }).click();
  await p.fill("#k-startDate", "2026-06-01");
  await p.fill("#k-weeklyHours", "35");
  // Avenant daté dans le passé (FIN-013) : motif obligatoire, effet chiffré affiché après enregistrement.
  await p.fill('input[name="retroReason"]', "Passage à 35 h convenu en mai");
  await p.getByRole("button", { name: "Enregistrer l'avenant" }).click();
  await p.locator("[data-retro-impact]").waitFor();
  await p.getByText("Avenant n° 1").first().waitFor();
  await p.getByText(/^31 mai 2026/).first().waitFor();
  await p.goto(BASE + "/equipe?q=" + first);
  await p.getByRole("link", { name: `${first} Testeur` }).waitFor();
  await shot(p, "22-equipe");
  const csv = await p.request.get(BASE + "/equipe/registre");
  assert.equal(csv.status(), 200);
  const body = await csv.text();
  assert.ok(body.includes(`Testeur;;${first}`), "ligne du registre");
  assert.ok(!body.includes("290022A"), "pas de NIR dans le registre");
});

await step("planning : shift, repos, alerte HCR, publication, vue jour", async () => {
  const p = owner.page;
  await p.goto(BASE + "/planning?semaine=2026-11-23");
  await p.waitForLoadState("networkidle");
  // Bouton + d'une case : volet « Créer un shift » (v0.208), sans changer de page.
  const drawer = p.locator("[data-create-drawer]");
  await p.getByRole("button", { name: `Ajouter un shift pour ${first} Testeur le 23/11` }).click({ force: true });
  await drawer.locator("#ns-start").fill("10:00");
  await drawer.locator("#ns-end").fill("23:30");
  await drawer.getByRole("button", { name: "Ajouter une pause" }).click();
  await drawer.getByLabel("Nom du shift").fill("Fermeture");
  await drawer.getByRole("button", { name: "Ajouter", exact: true }).click();
  await drawer.waitFor({ state: "detached" });
  await p.getByText("10h00 - 23h30 (30mn)").first().waitFor();
  await p.getByText(`${first} Testeur : 13h le 23/11 : 11h maximum par jour`).waitFor();
  await p.getByRole("button", { name: `Ajouter un shift pour ${first} Testeur le 24/11` }).click({ force: true });
  await drawer.locator("#ns-start").fill("08:00"); await drawer.locator("#ns-end").fill("12:00");
  await drawer.getByRole("button", { name: "Ajouter", exact: true }).click();
  await p.getByText(`${first} Testeur : Repos de 8h30 avant le 24/11 : 11 h minimum`).waitFor();
  const row = p.locator("tr", { has: p.getByRole("link", { name: `${first} Testeur` }) });
  // Repos hebdomadaire par le volet, onglet « Nouvelle absence ».
  await p.getByRole("button", { name: `Ajouter un shift pour ${first} Testeur le 25/11` }).click({ force: true });
  await drawer.getByRole("tab", { name: "Nouvelle absence" }).click();
  await drawer.locator("[data-absence-kind]").click();
  await drawer.getByRole("button", { name: "Repos hebdomadaire", exact: true }).click();
  await drawer.getByRole("button", { name: "Ajouter", exact: true }).click();
  await row.locator("td[data-drop$='|2026-11-25'] [data-absence=repos_hebdo]").waitFor();
  await p.click("button:has-text('Publier la semaine'), button:has-text('Republier')");
  await p.getByText("Planning publié.").waitFor();
  await p.getByText(/Publié le/).waitFor();
  await shot(p, "23-planning-semaine");
  await p.getByRole("link", { name: "Jour", exact: true }).click();
  await p.getByRole("link", { name: "Lun 23/11" }).click();
  await p.getByText("Qui travaille le lundi 23/11").waitFor();
  // v0.285 : dessiner un shift en glissant sur une ligne vide de la frise, puis tirer son bord droit.
  const track = p.locator("[data-day-track^='equipe:']").first();
  const tb = await track.boundingBox();
  const xAt = (min) => tb.x + ((min - 360) / 1200) * tb.width;
  await p.mouse.move(xAt(9 * 60 + 2), tb.y + tb.height / 2); await p.mouse.down();
  await p.mouse.move(xAt(12 * 60 + 2), tb.y + tb.height / 2, { steps: 8 });
  assert.match(await p.locator("[data-track-draw]").innerText(), /9h00 - 12h00/);
  await p.mouse.up();
  await p.locator("[data-planning-toast]", { hasText: "Shift ajouté." }).waitFor();
  const drawn = p.locator("[data-timeline-shift]", { hasText: "9h00 - 12h00" });
  await drawn.waitFor();
  const eb = await drawn.locator("[data-edge=end]").boundingBox();
  await p.mouse.move(eb.x + eb.width / 2, eb.y + eb.height / 2); await p.mouse.down();
  await p.mouse.move(eb.x + eb.width / 2 + (tb.width / 1200) * 60, eb.y + eb.height / 2, { steps: 8 }); await p.mouse.up();
  await p.locator("[data-timeline-shift]", { hasText: "9h00 - 13h00" }).waitFor();
  await shot(p, "24-planning-jour");
  // v0.285 : sur la grille de la semaine, tirer le bord droit d'un shift change sa fin (pas de 15 min tous les 10 px).
  await p.getByRole("link", { name: "Semaine", exact: true }).click();
  await p.waitForLoadState("networkidle");
  const sh = row.locator("td[data-drop$='|2026-11-24'] [data-shift-id]", { hasText: "8h00 - 12h00" });
  await sh.hover();
  const hb = await sh.locator("[data-shift-edge=end]").boundingBox();
  await p.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2); await p.mouse.down();
  await p.mouse.move(hb.x + hb.width / 2 + 20, hb.y + hb.height / 2, { steps: 5 });
  assert.match(await p.locator("[data-shift-resize-preview]").innerText(), /8h00 - 12h30/);
  await p.mouse.up();
  await row.locator("td[data-drop$='|2026-11-24'] [data-shift-id]", { hasText: "8h00 - 12h30" }).waitFor();
  assert.equal(await p.locator("[data-shift-popover]").count(), 0, "étirer n'ouvre pas la fenêtre du shift");
  // Heures réelles : validation du shift du 23/11, puis vue Heures et budget.
  await p.getByRole("link", { name: "Semaine", exact: true }).click();
  await p.waitForLoadState("networkidle");
  // Clic sur le shift : petite fenêtre ; « Plus d'options » pour valider les heures réelles.
  await row.locator("[data-shift-id]", { hasText: "10h00 - 23h30" }).click();
  await p.locator("[data-shift-popover]").getByRole("link", { name: "Plus d'options" }).click();
  await p.fill("#va-end", "23:45");
  await p.click("button:has-text('Valider le shift')");
  await row.locator("[data-shift-validated-mark]").first().waitFor();
  // v0.422 : « Valider le shift » directement dans la petite fenêtre (shift du 24/11), sans « Plus d'options ».
  const marks = await p.locator("[data-shift-validated-mark]").count();
  await row.locator("td[data-drop$='|2026-11-24'] [data-shift-id]", { hasText: "8h00 - 12h30" }).click();
  await p.locator("[data-shift-popover] [data-quick-validate]").click();
  await p.waitForFunction(([n]) => document.querySelectorAll("[data-shift-validated-mark]").length > n, [marks]);
  await p.locator("[data-stats-toggle]").click();
  await p.getByRole("link", { name: "Heures et budget par salarié" }).click();
  await p.fill("#bu-sales", "12 000");
  await p.fill("#bu-hours", "180");
  await p.click("button:has-text('Enregistrer le budget')");
  await p.getByText("Budget de la semaine enregistré.").waitFor();
  await p.getByText("Prévu : 12 000,00 €").waitFor();
  await p.getByRole("heading", { name: "Par salarié" }).waitFor();
  await shot(p, "25-heures-budget");
  // Le panneau du bas (v0.361) reste ouvert d'une page à l'autre : le refermer pour que les cases de la grille restent visibles.
  await p.locator("[data-stats-toggle]").click();
  await p.locator("[data-stats-dock]").waitFor({ state: "detached" });
});

await step("planning rapide : shift prédéfini, glisser-déposer, suppression en masse, impression, dépublier", async () => {
  const p = owner.page;
  await p.goto(BASE + "/planning?semaine=2026-11-23");
  await p.waitForLoadState("networkidle");
  await p.locator("[data-more-menu] summary").click();
  await p.getByRole("link", { name: "Horaires types" }).click();
  await p.waitForURL(/\/planning\/modeles/);
  await p.waitForLoadState("networkidle");
  await p.fill("#tp-new-name", "Matin e2e");
  await p.fill("#tp-new-start", "07:00");
  await p.fill("#tp-new-end", "15:00");
  await p.fill("#tp-new-break", "30");
  await p.getByLabel("Vert").check();
  await p.click("button:has-text('Ajouter le shift prédéfini')");
  await p.locator("[data-templates]").getByText("Matin e2e").waitFor();
  await p.goto(BASE + "/planning?semaine=2026-11-23");
  await p.waitForLoadState("networkidle");
  await p.locator("[data-week-number]", { hasText: "S. 48" }).waitFor();
  // La petite question « vous a fait gagner du temps ? » peut apparaître en bas à droite, au-dessus des cases à viser.
  await p.addStyleTag({ content: '[role=dialog][aria-label="Une petite question"]{display:none!important}' });
  const row = p.locator("tr", { has: p.getByRole("link", { name: `${first} Testeur` }) });
  // Glisser le shift prédéfini sur le jeudi 26/11.
  const cell = row.locator("td[data-drop$='|2026-11-26']");
  // Le bandeau de coût (v0.134) repousse la grille : palette et case doivent être à l'écran ensemble, un glisser-déposer
  // HTML5 ne fait pas défiler la page en cours de route.
  await p.locator("[data-template-palette]").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await p.locator("[data-template-palette] [data-template-id]").first().dragTo(cell);
  await cell.getByText("7h00 - 15h00 (30mn)").waitFor();
  // Laisser la page se rafraîchir et le message du dépôt s'effacer : un nouveau rendu pendant le glisser l'annulerait.
  await p.waitForLoadState("networkidle");
  await cell.getByRole("status").waitFor({ state: "detached" }).catch(() => {});
  // Puis déplacer ce shift au vendredi 27/11.
  // Moitié gauche de la case = Déplacer, moitié droite = Dupliquer, sans pop-up (v0.343).
  const LEFT = { targetPosition: { x: 8, y: 20 } };
  await cell.locator("[data-shift-id]").first().dragTo(row.locator("td[data-drop$='|2026-11-27']"), LEFT);
  await row.locator("td[data-drop$='|2026-11-27']").getByText("7h00 - 15h00 (30mn)").waitFor();
  assert.equal(await cell.getByText("7h00 - 15h00").count(), 0);
  // Glisser le repos du mercredi au jeudi (le bloc suit), puis le remettre.
  await p.waitForLoadState("networkidle");
  await row.locator("td[data-drop$='|2026-11-25'] [data-absence]").dragTo(cell, LEFT);
  await cell.locator("[data-absence=repos_hebdo]").waitFor();
  assert.equal(await row.locator("td[data-drop$='|2026-11-25'] [data-absence]").count(), 0);
  await p.waitForLoadState("networkidle");
  await cell.locator("[data-absence]").dragTo(row.locator("td[data-drop$='|2026-11-25']"), LEFT);
  await row.locator("td[data-drop$='|2026-11-25'] [data-absence=repos_hebdo]").waitFor();
  // Suppression de plusieurs shifts cochés sur la grille : seul celui du vendredi.
  await p.getByRole("button", { name: "Sélectionner" }).click();
  await row.locator("td[data-drop$='|2026-11-27'] [data-shift-id] input[type=checkbox]").check();
  p.once("dialog", (d) => d.accept());
  await p.locator("[data-selection-bar]").getByRole("button", { name: "Supprimer" }).click();
  await p.locator("[data-planning-toast]", { hasText: /1 shift\(s\) supprimé\(s\)/ }).waitFor();
  await row.locator("td[data-drop$='|2026-11-27'] [data-shift-id]").waitFor({ state: "detached" });
  // Impression : PDF de la semaine, puis seulement la cuisine.
  const href = await p.locator("[data-print]").getAttribute("href");
  const pdf = await p.request.get(BASE + href);
  assert.equal(pdf.status(), 200);
  assert.equal((await pdf.body()).subarray(0, 5).toString(), "%PDF-");
  // Export du mois pour la comptable (menu « ⋯ ») : formulaire mois → PDF.
  const est = await p.locator("[data-month-export] input[name=e]").getAttribute("value");
  assert.equal(await p.locator("[data-month-export] input[name=mois]").inputValue(), "2026-11");
  const month = await p.request.get(`${BASE}/planning/export-mois?e=${est}&mois=2026-11`);
  assert.equal(month.status(), 200);
  assert.equal(month.headers()["content-type"], "application/pdf");
  assert.equal((await month.body()).subarray(0, 5).toString(), "%PDF-");
  // Bande d'heures (v0.241) : activée pour le restaurant puis désactivée, le solde de chaque salarié s'affiche.
  await p.goto(`${BASE}/planning/bande-heures?e=${est}`);
  await p.locator("[data-hour-bank-toggle] button[aria-checked=false]").click();
  await p.locator("[data-hour-bank-toggle] button[aria-checked=true]").waitFor();
  assert.ok(await p.locator("[data-hour-bank-row]").count() > 0, "soldes de la bande d'heures");
  await p.locator("[data-hour-bank-toggle] button[aria-checked=true]").click();
  await p.locator("[data-hour-bank-toggle] button[aria-checked=false]").waitFor();
  // Dépublier : le planning n'est plus visible des salariés.
  await p.goto(BASE + "/planning?semaine=2026-11-23");
  await p.waitForLoadState("networkidle");
  await p.getByRole("button", { name: "Dépublier", exact: true }).click();
  await p.getByText(/Planning dépublié/).waitFor();
  await p.getByRole("button", { name: "Publier la semaine" }).click();
  await p.getByText("Planning publié.").first().waitFor();
  await shot(p, "25b-planning-rapide");
});

await step("équipe : masquer du planning, supprimer une fiche créée par erreur", async () => {
  const p = owner.page;
  // Masquer : le salarié de test disparaît du planning tant qu'il n'a rien de planifié la semaine affichée.
  await p.goto(BASE + "/equipe?q=" + first);
  await p.getByRole("link", { name: `${first} Testeur` }).click();
  await p.waitForLoadState("networkidle");
  await p.getByRole("navigation", { name: "Sections de la fiche" }).getByRole("link", { name: "Planification et accès" }).click();
  await p.getByRole("button", { name: "Masquer du planning" }).click();
  await p.getByText("Salarié masqué du planning.").waitFor();
  await p.goto(BASE + "/planning?semaine=2026-12-07");
  await p.locator("[data-hidden-employees]", { hasText: `${first} Testeur` }).waitFor();
  await p.locator("[data-hidden-employees]").getByRole("link", { name: `${first} Testeur` }).click();
  await p.waitForLoadState("networkidle");
  await p.getByRole("navigation", { name: "Sections de la fiche" }).getByRole("link", { name: "Planification et accès" }).click();
  await p.getByRole("button", { name: "Afficher au planning" }).click();
  await p.getByText("Salarié de nouveau affiché au planning.").waitFor();
  // Supprimer : seulement une fiche sans contrat, pointage ni document.
  await p.goto(BASE + "/equipe/nouveau?complet=1");
  await p.selectOption("#e-team", "Salle");
  await p.fill("#e-firstName", "Doublon");
  await p.fill("#e-birthName", "Erreur");
  await p.getByLabel("Saisir le contrat maintenant").uncheck();
  await p.click("button:has-text('Créer le salarié')");
  await p.waitForURL(/\/equipe\/[0-9a-f-]{36}\?cree=1/);
  await p.waitForLoadState("networkidle");
  await p.getByRole("navigation", { name: "Sections de la fiche" }).getByRole("link", { name: "Planification et accès" }).click();
  p.once("dialog", (d) => d.accept());
  await p.locator("[data-delete-employee]").getByRole("button", { name: "Supprimer la fiche" }).click();
  await p.waitForURL(/\/equipe\?supprime=1/);
  await p.getByText("Fiche salarié supprimée.").waitFor();
  assert.equal(await p.getByRole("link", { name: "Doublon ERREUR" }).count() + await p.getByRole("link", { name: "Doublon Erreur" }).count(), 0);
});

await step("planning : notes du jour, signatures, publication par équipe, PDF publié archivé", async () => {
  const p = owner.page;
  await p.goto(BASE + "/planning?semaine=2026-11-23");
  await p.waitForLoadState("networkidle");
  // « Notes et événements » de retour sous les dates (v0.267) ; état des signatures de la semaine publiée.
  await p.locator("[data-notes-row]").waitFor();
  await p.locator("[data-signatures-summary]").waitFor();
  // v0.272 : envoi à signer par semaine ou par mois.
  await p.locator("[data-send-signature]").click();
  await p.locator("[data-period-toggle]").waitFor();
  await p.goto(BASE + "/planning?semaine=2026-11-23");
  await p.waitForLoadState("networkidle");
  // La semaine est publiée : on retire la cuisine seule, puis on la republie.
  const cuisine = p.locator("[data-team-publish='Cuisine']");
  await cuisine.getByRole("button", { name: "Dépublier Cuisine" }).click();
  await p.getByText(/Planning Cuisine dépublié/).waitFor();
  await p.reload();
  await p.locator("[data-team-status='Cuisine']", { hasText: "Non publié" }).waitFor();
  await p.getByText(/Publié pour/).first().waitFor();
  await p.locator("[data-team-publish='Cuisine']").getByRole("button", { name: "Publier Cuisine" }).click();
  await p.getByText(/Planning Cuisine publié/).waitFor();
  await p.reload();
  const href = await p.locator("[data-published-pdf]").getAttribute("href");
  const pdf = await p.request.get(BASE + href);
  assert.equal(pdf.status(), 200);
  assert.equal((await pdf.body()).subarray(0, 5).toString(), "%PDF-");
  await shot(p, "25c-planning-notes-equipes");
});

await step("documents RH : mentions employeur, contrat et avenant en PDF", async () => {
  const p = owner.page;
  // v0.285 : les mentions employeur sont sur la fiche de l'établissement (Administration) ; l'ancienne adresse y renvoie.
  await p.goto(BASE + "/equipe/employeur");
  await p.waitForURL(/\/administration\/etablissements\//);
  const estForm = p.locator("[data-establishment-edit]");
  await estForm.locator("#ee-siret").fill("123 456 789 00007");
  await estForm.locator("#ee-addr").fill("1 rue de l'Exemple");
  await estForm.locator("#ee-cp").fill("75000");
  await estForm.locator("#ee-city").fill("Paris");
  await estForm.getByRole("button", { name: "Enregistrer" }).click();
  await p.getByText("Fiche de l'établissement enregistrée.").waitFor();
  await p.waitForLoadState("networkidle");
  const emForm = p.locator("#mentions-employeur");
  await emForm.locator("#em-representativeName").fill("Direction Démo");
  await emForm.locator("#em-representativeTitle").fill("Gérant");
  await emForm.locator("#em-urssaf").fill("URSSAF Île-de-France");
  await emForm.locator("#em-urssafNumber").fill("117000000123");
  await emForm.getByRole("button", { name: "Enregistrer" }).click();
  await p.getByText("Mentions employeur enregistrées.").waitFor();
  // Signature de l'employeur tracée à la souris (v0.102), apposée ensuite sur les documents générés.
  // La page se réaffiche après l'enregistrement des mentions (nouveau nom du représentant) : un tracé fait pendant ce
  // réaffichage était perdu sur la CI. On attend la page stable, et on retrace au plus 3 fois si l'envoi n'aboutit pas.
  const saved = p.getByText(/Signature enregistrée : elle sera apposée/);
  for (let attempt = 1; ; attempt++) {
    await p.waitForLoadState("networkidle");
    const pad = p.getByRole("img", { name: /Signature de Direction Démo/ });
    await pad.waitFor();
    await pad.scrollIntoViewIfNeeded();
    const box = await pad.boundingBox();
    await p.mouse.move(box.x + 30, box.y + 80); await p.mouse.down();
    await p.mouse.move(box.x + 120, box.y + 40, { steps: 8 }); await p.mouse.move(box.x + 220, box.y + 90, { steps: 8 }); await p.mouse.up();
    await p.getByRole("button", { name: /^(Enregistrer|Remplacer) la signature$/ }).click();
    try { await saved.waitFor({ timeout: 10_000 }); break; } catch (e) { if (attempt >= 3) throw e; }
  }
  await p.goto(BASE + "/equipe?q=" + first);
  await p.getByRole("link", { name: `${first} Testeur` }).click();
  await p.getByRole("navigation", { name: "Sections de la fiche" }).getByRole("link", { name: "Documents" }).click();
  // Fiche v0.206 : « Ajouter un document » › Générer un document (modèles remplis avec la fiche).
  await p.locator("[data-menu=ajouter-document] summary").click();
  await p.getByRole("menuitem", { name: "Générer un document" }).click();
  await p.getByText("Attestation employeur", { exact: true }).waitFor();
  await shot(p, "26-documents-rh");
  const models = await p.locator("input[name=model]").evaluateAll((els) => els.map((x) => x.value));
  const links = models.filter((v) => /^(contrat|avenant|attestation)~/.test(v)).map((v) => { const [k, c] = v.split("~"); return `${new URL(p.url()).pathname}/document?type=${k}${c ? `&c=${c}` : ""}`; });
  assert.equal(links.length, 3, "contrat, avenant, attestation");
  for (const href of links) {
    const r = await p.request.get(BASE + href);
    assert.equal(r.status(), 200);
    assert.equal(r.headers()["content-type"], "application/pdf");
    assert.equal((await r.body()).subarray(0, 5).toString(), "%PDF-");
  }
  for (const k of ["releve_heures", "avertissement", "acompte"]) assert.ok(models.some((v) => v.startsWith(`${k}~`)), k);
  await p.locator("label", { hasText: "Attestation employeur" }).click();
  // v0.285 : signature enregistrée → glisser la signature, puis « Signer et tamponner ».
  await p.locator("[data-sign-placement]").waitFor();
  const drag = p.locator("[data-drag=signature]");
  const db = await drag.boundingBox();
  await p.mouse.move(db.x + 20, db.y + 20); await p.mouse.down(); await p.mouse.move(db.x + 60, db.y + 30, { steps: 6 }); await p.mouse.up();
  assert.notEqual(await p.locator("input[name=sigDx]").inputValue(), "0", "signature déplacée");
  await p.getByRole("button", { name: /Signer et tamponner/ }).click();
  await p.getByText("Document généré et rangé dans les documents du salarié.").waitFor();
  await p.locator("td", { hasText: /^Attestation employeur/ }).first().waitFor();
  await p.getByText("Dossier salarié numérique").waitFor();
  await p.getByText("Accusé de réception de la DPAE").waitFor();
  const base = links[0].split("?")[0], c = new URL(BASE + links[0]).searchParams.get("c");
  for (const q of [`type=avertissement&c=${c}&warningKind=retard&rank=1&date=2026-11-20&detail=40+minutes`, `type=acompte&c=${c}&amount=150&month=2026-12`, "type=releve_heures&month=2026-11"]) {
    const r = await p.request.get(`${BASE}${base}?${q}`);
    assert.equal(r.status(), 200, q);
    assert.equal((await r.body()).subarray(0, 5).toString(), "%PDF-");
  }
  const bad = await p.request.get(`${BASE}${base}?type=avertissement&c=${c}&warningKind=retard&rank=1`);
  assert.notEqual(bad.status(), 200, "date des faits obligatoire");
});

/** Cases d'accès salarié cochées exactement (une case décochée pendant l'hydratation pouvait revenir cochée sur la CI). */
async function setAccessParts(p, wanted) {
  // v0.337 : cases par module ; seules les cases affichées sont vérifiées (l'ancien « Espace salarié » n'est plus proposé).
  // On attend les cases (le clic sur l'onglet « Planification et accès » n'a peut-être pas fini de charger la page).
  await p.locator("input[name=parts][value=haccp]").first().waitFor();
  await p.waitForLoadState("networkidle");
  const all = await p.locator("input[name=parts]").evaluateAll((els) => els.map((e) => e.value));
  const ok = async () => { for (const v of all) if ((await p.locator(`input[name=parts][value=${v}]`).isChecked()) !== wanted.includes(v)) return false; return true; };
  for (let i = 0; i < 5 && !(await ok()); i++) {
    for (const v of all) { const box = p.locator(`input[name=parts][value=${v}]`); if (wanted.includes(v)) await box.check(); else await box.uncheck(); }
    await p.waitForTimeout(200);
  }
  assert.equal(await ok(), true, `cases d'accès ${wanted.join("+")}`);
}

await step("espace salarié : invitation, planning publié, bulletin, demande d'absence, plus de messagerie", async () => {
  const p = owner.page;
  await p.goto(BASE + "/equipe?q=" + first);
  await p.getByRole("link", { name: `${first} Testeur` }).click();
  await p.getByRole("navigation", { name: "Sections de la fiche" }).getByRole("link", { name: "Planification et accès" }).click();
  // « Mon planning » est cochée par défaut (v0.233) ; v0.337 : modules exacts, ici Mon planning + HACCP.
  await setAccessParts(p, ["planning", "haccp"]);
  await p.getByRole("button", { name: "Ouvrir l'accès", exact: true }).click();
  const invite = await p.getByLabel("Lien à copier").inputValue();
  assert.match(invite, /\/bienvenue#jeton=[\w-]{40,}$/);
  await p.getByRole("navigation", { name: "Sections de la fiche" }).getByRole("link", { name: "Documents" }).click();
  await p.getByRole("link", { name: "Déposer un bulletin" }).click();
  await p.selectOption("#f-cat", "bulletin");
  await p.fill("#f-period", "2026-10");
  await p.setInputFiles("#f-file", { name: "bulletin-octobre.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%fictif\n") });
  await p.click("button:has-text('Importer le document')");
  await p.getByText("Fichier déposé.").waitFor();
  // Le salarié, sur téléphone.
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
  const m = await ctx.newPage();
  await m.goto(invite.replace(/^https?:\/\/[^/]+/, BASE));
  await m.getByText(`Bonjour ${first} Testeur`).waitFor();
  await m.fill("#password", "MotDePasseSalarie-2026");
  await m.fill("#confirm", "MotDePasseSalarie-2026");
  await m.click("button:has-text('Créer mon accès')");
  // v0.276 : Espace salarié et Mon planning réunis dans l'application « Mon espace ».
  await m.waitForURL(/\/mon-planning$/);
  await m.goto(BASE + "/moi?date=2026-11-23");
  await m.waitForURL(/\/mon-planning\?date=2026-11-23$/);
  await m.getByText("10:00 – 23:30").waitFor();
  await m.getByText(/Validé/).first().waitFor();
  await shot(m, "27-salarie-mes-shifts");
  // Compte avec un autre module que Mon planning : le planning de l'équipe reste consultable.
  await m.getByRole("link", { name: "Voir le planning de l'équipe" }).waitFor();
  await m.goto(BASE + "/");
  await m.waitForURL(/\/mon-planning$/);
  await m.goto(BASE + "/equipe");
  await m.waitForURL(/acces-refuse/);
  // v0.376 : jamais enfermé sur ce refus (application PLANNING) : compte nommé, déconnexion et son propre planning.
  await m.locator("[data-acces-compte]").waitFor();
  await m.locator("[data-acces-deconnexion]").waitFor();
  await m.getByRole("link", { name: "Voir mon planning" }).waitFor();
  await m.goto(BASE + "/moi/profil");
  await m.waitForURL(/\/mon-planning\/moi$/);
  await m.goto(BASE + "/mon-planning/documents");
  await m.getByText("Fiche de paie de octobre 2026").waitFor();
  await m.locator("[data-generate]").getByText("Attestation employeur").waitFor();
  await m.goto(BASE + "/mon-planning/absences");
  const d = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10);
  await m.fill("#ab-start", d);
  // En CI (polices Linux, Chromium mobile), le formulaire peut recouvrir son propre bouton au moment du clic :
  // on essaie le clic, puis on soumet le formulaire comme le ferait la touche Entrée, en notant les positions.
  const absenceSubmit = m.getByRole("button", { name: "Envoyer la demande" });
  try { await absenceSubmit.click({ timeout: 5000 }); }
  catch {
    console.error("  clic « Envoyer la demande » intercepté :", JSON.stringify({ bouton: await absenceSubmit.boundingBox(), date: await m.locator("#ab-start").boundingBox(), vue: m.viewportSize() }));
    await m.locator("form", { has: m.locator("#ab-start") }).evaluate((f) => f.requestSubmit());
  }
  await m.getByText("Demande envoyée à votre responsable.").waitFor();
  await shot(m, "28-salarie-profil");
  // Messagerie entre membres retirée (v0.192) : la page n'existe plus et aucun onglet n'y mène.
  await m.goto(BASE + "/messages");
  await m.getByRole("heading", { name: "Page introuvable" }).waitFor();
  // Pointage par QR code : la direction l'active, la borne affiche le code, le salarié le scanne avec son téléphone.
  await p.goto(BASE + "/pointeuse/reglages");
  const qrCard = p.locator("[data-clock-qr]");
  await qrCard.getByRole("checkbox", { name: /Proposer le pointage par QR code/ }).check();
  await qrCard.getByRole("button", { name: "Enregistrer" }).click();
  await qrCard.getByText(/QR code activé/).waitFor();
  // Photo à la borne (v0.412, audit RH-002) : « Au hasard » par défaut ; on passe à « À chaque pointage » pour tester la photo plus loin.
  const photoCard = p.locator("[data-photo-mode]");
  assert.ok(await photoCard.getByRole("radio", { name: /Au hasard/ }).isChecked());
  await photoCard.getByRole("radio", { name: "À chaque pointage" }).check();
  await photoCard.getByRole("button", { name: "Enregistrer" }).click();
  await photoCard.getByText("Réglage de la photo enregistré.").waitFor();
  await p.goto(BASE + "/pointeuse/borne");
  const qrUrl = await p.locator("[data-kiosk-qr]").getAttribute("data-qr-url");
  assert.match(qrUrl ?? "", /\/moi\/pointer\?b=[0-9a-f-]{36}&t=[\w-]{22}$/);
  await m.goto(qrUrl.replace(/^https?:\/\/[^/]+/, BASE));
  await m.locator("[data-qr-punch]").getByText(`Bonjour ${first}`).waitFor();
  await m.getByRole("button", { name: "Arrivée" }).click();
  await m.locator("[data-qr-done]").getByText(/pointage « Arrivée » enregistré/).waitFor();
  await shot(m, "29b-salarie-pointage-qr");
  await m.goto(BASE + "/moi/pointer?b=00000000-0000-0000-0000-000000000000&t=faux");
  await m.getByText(/QR code|pas activé|expiré/).first().waitFor();
  await ctx.close();
  // La direction accepte la demande.
  await p.goto(BASE + "/equipe/demandes");
  const card = p.locator("section", { hasText: `${first} Testeur` });
  await card.getByRole("button", { name: "Accepter" }).click();
  await p.locator("li", { hasText: `${first} Testeur` }).getByText("Acceptée").waitFor();
});

await step("e-mails Gmail et signature électronique d'un contrat", async () => {
  const p = owner.page;
  // Envoi simulé (ALTAIR_MAIL_TRANSPORT=log) : la file d'e-mails est lue en base pour récupérer le lien et le code.
  const sql = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await sql.connect();
  const mail = async (kind, to) => (await sql.query("SELECT subject, text FROM email_outbox WHERE kind = $1 AND to_email = $2 ORDER BY created_at DESC LIMIT 1", [kind, to])).rows[0];
  try {
    await p.goto(BASE + "/equipe/emails");
    await p.fill("#ml-address", "restaurant.demo@gmail.com");
    await p.fill("#ml-sender", "Restaurant démo");
    await p.fill("#ml-password", "abcd efgh ijkl mnop");
    await p.click("button:has-text('Enregistrer et tester')");
    await p.getByText(/Connexion réussie/).waitFor();
    await shot(p, "30-emails-gmail");
    // Un e-mail en échec se renvoie d'un clic.
    const [{ organization_id: mailOrg }] = (await sql.query("SELECT organization_id FROM integration_connections WHERE provider = 'gmail' AND public_config->>'address' = 'restaurant.demo@gmail.com'")).rows;
    await sql.query("INSERT INTO email_outbox (organization_id, kind, to_email, subject, text, status, attempts, last_error) VALUES ($1, 'planning', 'renvoi.e2e@test.local', 'Planning e2e', 't', 'echec', 5, 'Gmail limite temporairement les envois')", [mailOrg]);
    await p.reload();
    await p.locator("[data-mail-retry] button").first().click();
    // Une fois envoyé, l'e-mail n'a plus de bouton « Renvoyer » : sa ligne passe à « Envoyé ».
    await p.locator("li", { hasText: "renvoi.e2e@test.local" }).getByText("Envoyé", { exact: true }).waitFor();
    if ((await sql.query("SELECT status FROM email_outbox WHERE to_email = 'renvoi.e2e@test.local'")).rows[0].status !== "envoye") throw new Error("e-mail renvoyé non envoyé");
    await p.goto(BASE + "/equipe?q=" + first);
    await p.getByRole("link", { name: `${first} Testeur` }).click();
    await p.getByRole("navigation", { name: "Sections de la fiche" }).getByRole("link", { name: "Documents" }).click();
    // Fiche v0.211 : Ajouter un document › Générer › modèle « Contrat de travail » › Envoyer pour signature.
    await p.locator("[data-menu=ajouter-document] summary").click();
    await p.getByRole("menuitem", { name: "Générer un document" }).click();
    await p.locator("label", { hasText: "Contrat de travail" }).first().click();
    await p.getByRole("button", { name: "Envoyer au salarié pour signature" }).click();
    await p.getByText("Document envoyé pour signature : le salarié a reçu le lien par e-mail.").waitFor();
    const to = `${first.toLowerCase()}@exemple.test`;
    const link = /#jeton=([\w-]+)/.exec((await mail("signature_demande", to)).text)[1];
    const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
    const m = await ctx.newPage();
    await m.goto(`${BASE}/signer#jeton=${link}`);
    await m.getByText(`Signataire : ${first} Testeur`).waitFor();
    assert.ok(!m.url().includes("jeton"), "jeton retiré de l'adresse");
    const [popup] = await Promise.all([m.waitForEvent("popup"), m.getByRole("button", { name: "Ouvrir le document (PDF)" }).click()]);
    await popup.waitForLoadState().catch(() => {});
    await popup.close();
    await m.getByRole("button", { name: "Recevoir mon code" }).click();
    await m.getByText(/Code envoyé à/).waitFor();
    const code = /(\d{6})/.exec((await mail("signature_code", to)).subject)[1];
    await m.fill("#sg-code", code);
    await m.fill("#sg-name", `${first} Testeur`);
    await m.check("input[name=consent]");
    await shot(m, "31-signature-salarie");
    await m.click("button:has-text('Signer le document')");
    await m.getByText(/Document signé/).first().waitFor();
    await ctx.close();
    await p.reload();
    await p.locator("#signatures").getByText(/^Signé le/).first().waitFor();
    const href = await p.locator("#signatures").getByRole("link", { name: "Voir l'exemplaire signé" }).first().getAttribute("href");
    const r = await p.request.get(BASE + href);
    assert.equal(r.headers()["content-type"], "application/pdf");
    assert.match((await PDFDocument.load(await r.body())).getSubject() ?? "", /^Signé électroniquement/, "exemplaire scellé");
    assert.ok((await mail("signature_faite", "restaurant.demo@gmail.com")).subject.includes(first), "copie à l'employeur");
  } finally { await sql.end(); }
});

await step("inscription publique d'un restaurant : compte créé et activé tout de suite, accueil des modules, textes juridiques", async () => {
  // Depuis v0.201 (décision du porteur) : aucun e-mail de confirmation ni lien ; la personne arrive connectée sur son accueil.
  const sql = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await sql.connect();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "fr-FR", colorScheme: "dark" });
  try {
    await sql.query("INSERT INTO platform_settings (id, signup_open) VALUES (1, true) ON CONFLICT (id) DO UPDATE SET signup_open = true");
    const email = `inscription.${Date.now()}@exemple.test`;
    const p = await ctx.newPage();
    await p.goto(BASE + "/login");
    await p.getByRole("link", { name: "Créer un compte pour mon restaurant" }).click();
    await p.waitForURL(BASE + "/inscription");
    // v0.348 : plus de choix de modules à l'inscription (écran de choix à la première connexion), SIRET en premier.
    assert.equal(await p.locator('input[name="packs"]').count(), 0);
    await p.locator("#siret").waitFor();
    await p.fill("#companyName", "SAS Essai E2E");
    await p.fill("#establishmentName", "Bistrot E2E");
    await p.fill("#city", "Nantes");
    await p.fill("#firstName", "Alex");
    await p.fill("#lastName", "Essai");
    await p.fill("#email", email);
    await p.fill("#password", "InscriptionE2E-2026");
    await p.fill("#confirm", "InscriptionE2E-2026");
    await p.getByRole("checkbox", { name: /J.accepte les/ }).check();
    await shot(p, "29c-inscription");
    // Temps de saisie minimum (3 secondes) : un formulaire validé plus vite est refusé.
    await p.waitForTimeout(3200);
    await p.getByRole("button", { name: /Créer mon compte/ }).click();
    await p.waitForURL((u) => u.pathname === "/");
    const row = (await sql.query("SELECT count(*)::int AS n FROM email_outbox WHERE to_email = $1", [email])).rows[0];
    assert.equal(row.n, 0, "aucun e-mail de confirmation");
    const [u] = (await sql.query("SELECT email_verification_pending FROM users WHERE email = $1", [email])).rows;
    assert.equal(u.email_verification_pending, false, "compte activé");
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
    const [o] = (await sql.query("SELECT o.module_packs, o.modules_chosen_at IS NOT NULL AS chosen FROM organizations o JOIN memberships m ON m.organization_id = o.id JOIN users u ON u.id = m.user_id WHERE u.email = $1", [email])).rows;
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
    await sql.end();
    await ctx.close();
  }
});

await step("téléphone : installation, barre d'onglets, inventaire avec boutons − / +", async () => {
  const manifest = await owner.page.request.get(BASE + "/manifest.webmanifest");
  const m = await manifest.json();
  assert.ok(m.icons.some((i) => i.sizes === "512x512"), "icône 512 px");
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
  assert.equal(await p.getByText("Installez ALTAIR sur votre iPhone").count(), 0, "encadré d'installation retiré (porteur, 05/12/2026)");
  // Onglets de la fonction Direction (lot 7) ; l'inventaire s'ouvre depuis le menu Stocks.
  await tabs.getByRole("link", { name: "Résultat" }).waitFor();
  assert.equal(await tabs.getByRole("link", { name: "Inventaire" }).count(), 0);
  await p.goto(BASE + "/stocks/inventaires");
  await p.click('[data-modal-open="nouvel-inventaire"]');
  await p.fill("#n-label", "E2E téléphone");
  await p.getByRole("button", { name: /Commencer l.inventaire/ }).click();
  await p.waitForURL(/\/stocks\/inventaires\/[0-9a-f-]{36}/);
  await p.fill('[aria-label="Rechercher un produit"]', "Tomates E2E");
  const plus = p.getByRole("button", { name: "Ajouter 1 — Quantité Tomates E2E" });
  await plus.click(); await plus.click();
  assert.equal(await p.inputValue('[aria-label="Quantité Tomates E2E"]'), "2");
  await p.getByRole("button", { name: "Retirer 1 — Quantité Tomates E2E" }).click();
  assert.equal(await p.inputValue('[aria-label="Quantité Tomates E2E"]'), "1");
  await shot(p, "17-inventaire-telephone");
  await p.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await p.getByText(/Brouillon enregistré : 1 article/).waitFor();
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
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
  await p.click("button:has-text('Supprimer le brouillon')");
  // Panier au téléphone (v0.301) : tout tient dans la largeur, même avec un nom de fournisseur très long ; date = un seul bouton.
  await p.goto(BASE + "/achats/catalogue");
  if (await p.locator("[data-catalog]").count()) {
    await p.locator("[data-add]").first().click();
    await p.locator("[data-cart-banner]").click();
    await p.locator("[data-cart-supplier]").first().waitFor();
    assert.equal(await p.locator("[data-module-header]").isVisible(), false, "un seul en-tête dans le panier");
    assert.equal(await p.locator("[data-cart-day]").count(), 0, "jours fermés tant que le bouton n'est pas touché");
    await p.evaluate(() => { for (const el of document.querySelectorAll("[data-cart-supplier] .truncate, [data-cart-summary] li .truncate")) el.textContent = "Fournisseur au nom vraiment très long pour vérifier la largeur du téléphone"; });
    await p.locator("[data-cart-date-button]").first().click();
    await p.locator('[data-cart-day][aria-pressed="true"]').first().waitFor();
    const overflow3 = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow3 <= 1, `panier : pas de défilement horizontal (${overflow3} px)`);
    await p.locator("[data-cart] button[aria-label^='Retirer un']").first().click();
  }
  await ctx.close();
});

await step("ordinateur : module Achats (menu en sections, panier à droite, date de livraison au panier, déclarations)", async () => {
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
    assert.equal(await delivery.locator('[data-cart-day][data-ok="0"]').count(), 0, "aucun jour impossible proposé");
    await shot(p, "18a-panier-ordinateur");
    await p.getByRole("button", { name: /Ajouter d.autres produits/ }).click();
    await p.locator("[data-catalog]").waitFor();
  }
  await p.goto(BASE + "/stocks/pertes");
  await p.getByRole("heading", { name: "Déclarations" }).waitFor();
  await p.locator("[data-status-tabs]").getByRole("link", { name: /DLC dépassée/ }).waitFor();
});

await step("ordinateur : importer fournisseurs et articles (aperçu, import), bon de commande PDF", async () => {
  const p = owner.page;
  await p.goto(BASE + "/fournisseurs");
  await p.locator("[data-suppliers-import]").click();
  await p.getByRole("heading", { name: /Importer mes fournisseurs/ }).waitFor();
  await p.setInputFiles("#cat-files", [
    { name: "fournisseurs.csv", mimeType: "text/csv", buffer: Buffer.from("Fournisseur;E-mail des commandes;Minimum de commande\nBoisson - Cave e2e;commandes@cave-e2e.example;150\n", "utf8") },
    { name: "articles.csv", mimeType: "text/csv", buffer: Buffer.from("Nom du fournisseur;Nom;Code article;Prix HT;Conditionnement de facturation;Statut\nBoisson - Cave e2e;Eau e2e;E2E1;12;Colis x24;enabled\n", "utf8") },
    // Planning fournisseurs (v0.225) : règle « A/C · 15 h », franco, cas particulier, jours de livraison.
    { name: "planning.csv", mimeType: "text/csv", buffer: Buffer.from("Groupe;Fournisseur;Commande;Franco;Cas particulier;Lun;Mar;Mer;Jeu;Ven;Sam;Dim\nBoisson;Boisson - Cave e2e;A/C · 15 h;150,00 € HT;Commande le samedi pour le lundi e2e;LIV;LIV;;;LIV;;\n", "utf8") },
  ]);
  await p.locator("[data-catalogue-preview]").waitFor({ timeout: 20000 });
  await p.locator("[data-catalogue-row]", { hasText: "Cave e2e" }).waitFor();
  await p.locator("[data-catalogue-row]", { hasText: "Cave e2e" }).locator("[data-catalogue-planning]").getByText("J+2 · avant 15 h").waitFor();
  await p.locator("[data-catalogue-import]").click();
  await p.locator("[data-catalogue-done]").waitFor({ timeout: 60000 });
  await shot(p, "18b-import-fournisseurs");
  await p.goto(BASE + "/fournisseurs?vue=planning");
  await p.locator('[data-planning-section="boisson"] [data-planning-row="Cave e2e"]').getByText("Commande le samedi pour le lundi e2e").waitFor();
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

await step("tablette : module Achats (accueil, catalogue et panier, historique, réceptions, planning, mercuriales), récurrentes, import d'inventaire", async () => {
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
  await p.getByRole("heading", { name: "Bonjour." }).waitFor();
  await p.locator('nav[aria-label="Module Achats"]').getByRole("link", { name: "Commande" }).waitFor();
  await shot(p, "18b-achats-accueil-tablette");
  await p.goto(BASE + "/achats/catalogue");
  if (await p.locator("[data-catalog]").count()) {
    await p.locator("[data-catalog-item] img").first().waitFor(); // image du produit mise automatiquement
    await p.getByRole("button", { name: "Affichage en grille" }).click();
    await p.getByRole("button", { name: "Affichage en liste" }).click();
    await p.locator("[data-add]").first().click();
    await p.locator("[data-cart-banner]").click();
    await p.locator("[data-cart]").getByText("Mon panier").waitFor();
    await p.locator("[data-cart-supplier]").first().waitFor();
    await shot(p, "18c-panier-tablette");
    await p.getByRole("button", { name: "Brouillon" }).click();
    await p.locator("[data-cart-done]").waitFor();
    await p.locator("[data-cart-done]").getByText("Brouillon").first().waitFor();
  } else await p.getByText("Aucun produit à commander").waitFor();
  await p.goto(BASE + "/achats/commandes");
  await p.locator("[data-status-tabs]").getByRole("link", { name: /Brouillons/ }).waitFor();
  await shot(p, "18d-historique-commandes-tablette");
  await p.goto(BASE + "/achats/receptions");
  await p.locator("[data-status-tabs]").getByRole("link", { name: /À recevoir/ }).waitFor();
  await shot(p, "18e-receptions-tablette");
  // v0.337 : chaque restaurant gère lui-même fournisseurs, mercuriales et meilleur prix (plus de centrale d'achat ALTAIR).
  await setCentralPurchasing(false);
  try {
    for (const path of ["/fournisseurs?vue=planning", "/achats/mercuriales", "/achats/comparatif", "/achats/reglages", "/stocks/produits/nouveau"]) {
      await p.goto(BASE + path);
      assert.equal(await p.getByRole("heading", { name: "Page introuvable" }).count(), 0, `${path} ouvert au restaurant`);
    }
    await p.goto(BASE + "/achats/accueil");
    assert.ok(await p.locator('a[href="/achats/mercuriales"], a[href="/fournisseurs"]').count() > 0, "mercuriales et fournisseurs proposés au restaurant");
    // Lot Achats 1 (v0.407) : tableau de bord des achats ouvert au restaurant, chiffres traçables, jamais de 0 inventé.
    await p.goto(BASE + "/achats/tableau-de-bord");
    await p.getByRole("heading", { name: "Tableau de bord des achats" }).waitFor();
    await p.locator('[data-figure="purchases_week"]').waitFor();
    await p.locator('[data-figure="purchases_month"]').waitFor();
    await p.locator("[data-months]").waitFor();
    await shot(p, "18f-tableau-de-bord-achats");
  } finally { await setCentralPurchasing(true); }
  assert.equal(await p.getByRole("link", { name: "Demandes de prix" }).count(), 0, "demandes de prix retirées");
  await p.goto(BASE + "/achats/demandes-de-prix");
  await p.waitForURL(/\/achats\/commandes$/);
  await p.goto(BASE + "/achats/commandes/recurrentes");
  await p.getByRole("heading", { name: "Commandes récurrentes" }).waitFor();
  // Import d'inventaire : CSV en grammes, converti en kilos dans l'aperçu ; rien n'est écrit avant la confirmation.
  await p.goto(BASE + "/stocks/inventaires/importer");
  await p.setInputFiles("#i-file", { name: "inventaire-e2e.csv", mimeType: "text/csv", buffer: Buffer.from("Désignation;Quantité;Unité\nTomates E2E;2500;g\n", "utf8") });
  await p.click("button:has-text('Lire le fichier')");
  await p.locator("[data-import-preview]").waitFor();
  await p.getByText("Unité convertie").first().waitFor();
  await p.getByText("2,5 kg").first().waitFor();
  await shot(p, "18h-import-inventaire");
  await p.getByRole("button", { name: /Créer l.inventaire en brouillon/ }).click();
  await p.waitForURL(/\/stocks\/inventaires\/[0-9a-f-]{36}\?import=1/);
  await p.getByText("Inventaire importé : vérifiez puis validez.").waitFor();
  await p.click("button:has-text('Supprimer ce brouillon')");
  await p.waitForURL(/\/stocks\/inventaires$/);
  await ctx.close();
});

await step("téléphone : module Achats, onglets du bas du module, catalogue en cartes, réceptions par date", async () => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  await p.goto(BASE + "/achats/catalogue");
  const tabs = p.locator('nav[aria-label="Module Achats"]');
  for (const name of ["Commande", "Réception", "Menu", "Inventaire", "Recettes"]) await tabs.getByRole("link", { name }).waitFor();
  await shot(p, "18i-commander-telephone");
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `catalogue : pas de défilement horizontal (${overflow} px)`);
  await tabs.getByRole("link", { name: "Réception" }).click();
  await p.waitForURL(/\/achats\/receptions/);
  await shot(p, "18j-receptions-telephone");
  await tabs.getByRole("link", { name: "Inventaire" }).click();
  await p.waitForURL(/\/stocks\/inventaires/);
  await p.locator("[data-status-tabs]").getByRole("link", { name: /Terminés/ }).waitFor();
  await shot(p, "18k-inventaires-telephone");
  await tabs.getByRole("link", { name: "Recettes" }).click();
  await p.waitForURL(/\/menus/);
  await p.locator("[data-recipe-cards]").waitFor();
  await shot(p, "18l-recettes-telephone");
  await tabs.getByRole("link", { name: "Menu" }).click();
  await p.waitForURL(/\/achats\/accueil/);
  await ctx.close();
});

await step("HACCP sur téléphone : tournée des températures, hors plage avec action corrective, contrôle à réception", async () => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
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
  assert.equal(await p.getByText("relevé(s) enregistré(s)").count(), 0, "bloqué tant que l'action corrective manque");
  await p.getByLabel("Action corrective Frigo cuisine (démo)").fill("Porte mal fermée : refermée, contrôle refait 30 min après");
  await p.click("button:has-text('Enregistrer les relevés')");
  await p.getByText("2 relevé(s) enregistré(s), dont 1 hors plage : action corrective ouverte et responsables prévenus.").waitFor();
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
  assert.equal(await p.getByText("État des enregistrements").isVisible(), false, "accueil HACCP téléphone : tableau détaillé réservé à l'ordinateur");
  assert.equal(await p.locator("nav[aria-label='Sections HACCP']").isVisible(), false, "accueil HACCP téléphone : pas d'onglets en haut");
  await p.locator("[data-more-phone] summary").waitFor();
  const words = await p.evaluate(() => document.querySelector("main").innerText.split(/\s+/).filter((w) => /\p{L}|\d/u.test(w)).length);
  assert.ok(words <= 150, `accueil HACCP téléphone : ${words} mots (150 au plus)`);
  await ctx.close();
});

await step("HACCP : téléphone appairé qui ouvre directement l'HACCP de l'établissement, sans code ni salarié", async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "fr-FR" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  await p.goto(BASE + "/haccp");
  await pickBrasserie(p);
  await p.locator("[data-module-tile]").first().waitFor();
  assert.equal(await p.locator("[data-module-tile]").count(), 6);
  const est = new URL(p.url()).searchParams.get("e");
  await p.goto(BASE + "/haccp/appareils" + (est ? `?e=${est}` : ""));
  await p.fill('input[name="name"]', "Téléphone cuisine (e2e)");
  await p.click("button:has-text(\"Créer le code d'appairage\")");
  const code = await p.locator("[data-pairing-code]").getAttribute("data-pairing-code");
  await shot(p, "74-haccp-appareils");
  await ctx.close();

  const phone = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
  const m = await phone.newPage();
  await m.goto(BASE + "/tablette?code=" + code);
  await m.click("button:has-text(\"Appairer l'appareil\")");
  // Aucun code ni nom à choisir : l'accueil HACCP s'ouvre directement.
  await m.waitForURL(/\/haccp$/);
  await m.locator("[data-tablet-home]").waitFor();
  assert.equal(await m.locator("[data-module-tile]").count(), 6);
  const overflow = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `accueil HACCP téléphone : pas de défilement horizontal (${overflow} px)`);
  await shot(m, "75-haccp-telephone-direct");
  // Le reste d'ALTAIR reste fermé sur cet appareil.
  await m.goto(BASE + "/equipe");
  await m.waitForURL(/\/haccp$/);
  await m.goto(BASE + "/tablette");
  await m.waitForURL(/\/haccp$/);
  await m.goto(BASE + "/haccp/appareils"); await m.waitForURL(/\/haccp$/);
  // v0.267 : l'application d'un autre module demande sa propre connexion (icône séparée sur le même téléphone).
  for (const other of ["/achats/accueil", "/pointeuse"]) { await m.goto(BASE + other); await m.waitForURL(new RegExp(`/login\\?suite=${encodeURIComponent(other)}$`)); }
  if (await m.locator('a[href^="/achats"], a[href^="/pointeuse"], a[href^="/taches"], a[href^="/maintenance"], a[href="/haccp/appareils"]').count()) throw new Error("Tablette HACCP : lien vers un autre module");
  await phone.close();
});

await step("Achats : une page « Tablettes et téléphones », l'appareil lié s'ouvre directement sur les achats ; l'ancienne page générale renvoie au module", async () => {
  const ctx = await browser.newContext({ locale: "fr-FR" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  await p.goto(BASE + "/tablettes");
  await p.waitForURL(/\/haccp\/appareils/);
  await p.goto(BASE + "/achats/appareils");
  await pickBrasserie(p);
  await p.fill('input[name="name"]', "Réserve (e2e)");
  await p.click("button:has-text(\"Créer le code d'appairage\")");
  const code = await p.locator("[data-pairing-code]").getAttribute("data-pairing-code");
  await ctx.close();

  const tab = await browser.newContext({ ...devices["iPad Mini"], locale: "fr-FR" });
  const m = await tab.newPage();
  await m.goto(BASE + "/tablette?code=" + code);
  await m.click("button:has-text(\"Appairer l'appareil\")");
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
  if (await m.locator('a[href="/achats/appareils"], a[href^="/haccp"], a[href^="/pointeuse"], a[href^="/planning"], a[href^="/equipe"]').count()) throw new Error("Tablette Achats : lien vers un autre module");
  await tab.close();
});

await step("même téléphone appairé en Achats puis en HACCP : chaque module garde son appairage (v0.253)", async () => {
  const ctx = await browser.newContext({ locale: "fr-FR" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  const newCode = async (url, name) => {
    await p.goto(BASE + url);
    await pickBrasserie(p);
    await p.fill('input[name="name"]', name);
    await p.click("button:has-text(\"Créer le code d'appairage\")");
    return p.locator("[data-pairing-code]").getAttribute("data-pairing-code");
  };
  const achatsCode = await newCode("/achats/appareils", "Téléphone double Achats (e2e)");
  const haccpCode = await newCode("/haccp/appareils", "Téléphone double HACCP (e2e)");
  await ctx.close();

  const phone = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
  const m = await phone.newPage();
  await m.goto(BASE + "/tablette?code=" + achatsCode);
  await m.click("button:has-text(\"Appairer l'appareil\")");
  await m.waitForURL(/\/achats\/accueil$/);
  // QR code HACCP scanné ensuite : le formulaire s'affiche (avant : retour direct sur Achats).
  await m.goto(BASE + "/tablette?code=" + haccpCode);
  await m.click("button:has-text(\"Appairer l'appareil\")");
  await m.waitForURL(/\/haccp$/);
  await m.locator("[data-tablet-home]").waitFor();
  assert.equal(await m.locator('link[rel="manifest"]').getAttribute("href"), "/api/pwa/haccp");
  // v0.258 : zoom impossible sur téléphone et tablette.
  const vp = await m.locator('meta[name="viewport"]').getAttribute("content");
  assert.match(vp, /maximum-scale=1/); assert.match(vp, /user-scalable=no/);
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
  await m.fill("#email", "demo.direction@altair.local"); await m.fill("#password", PW); await m.click("button[type=submit]");
  await m.waitForURL(/\/mon-planning$/);
  await m.goto(BASE + "/haccp");
  await m.locator("[data-tablet-home]").waitFor();
  await m.goto(BASE + "/mon-planning");
  await m.click('button[aria-label="Se déconnecter"]:visible');
  await m.waitForURL(/\/login\?suite=%2Fmon-planning$/);
  await phone.close();
});

await step("HACCP sur téléphone : nettoyage, liste de contrôle avec un « Non », contrôle d'huile non conforme", async () => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  const pick = () => pickBrasserie(p);
  await p.goto(BASE + "/haccp/nettoyage"); await pick();
  await p.click("button:has-text('Plans de travail et planches')");
  await p.locator("button:has-text('Sols')").first().click();
  await p.click("button:has-text('Valider 2 poste(s) nettoyé(s)')");
  await p.getByText("2 poste(s) nettoyé(s) enregistré(s).").waitFor();
  await shot(p, "42-haccp-nettoyage-mobile");
  await p.goto(BASE + "/haccp/checklists"); await pick();
  await p.locator("a:has-text('Remplir')").first().click();
  await p.waitForURL(/\/haccp\/checklists\/[0-9a-f-]+$/);
  await p.click("button:has-text('Tout le reste en « Oui »')");
  await p.locator('[role="radiogroup"]').nth(1).getByRole("radio", { name: "Non", exact: true }).click();
  await p.getByPlaceholder("Ce qui a été fait (obligatoire)").fill("Frigo 2 relevé plus tard");
  await p.click("button:has-text('Valider la liste de contrôle')");
  await p.waitForURL(/resultats\/[0-9a-f-]+\?ok=1/);
  await p.getByText("Liste de contrôle enregistrée.").waitFor();
  await p.getByText("Frigo 2 relevé plus tard").waitFor();
  await shot(p, "43-haccp-checklist-mobile");
  await p.goto(BASE + "/haccp/huiles"); await pick();
  await p.fill("#oil-p", "27");
  await p.fill("#oil-a", "Huile changée");
  await p.click("button:has-text('Enregistrer')");
  await p.getByText("Enregistré : non conforme, avec l'action corrective.").waitFor();
  const scrollW = await p.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(scrollW <= 392, `huiles : pas de défilement horizontal (${scrollW}px)`);
  await shot(p, "44-haccp-huiles-mobile");
  await ctx.close();
});

await step("HACCP sur téléphone : étiquette photographiée, recherche par lot, refroidissement, dossier PDF", async () => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  const pick = () => pickBrasserie(p);
  await p.goto(BASE + "/haccp/tracabilite?mode=detaillee"); await pick();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGM4EWCAFTEMLQkAMKhSAe3LdZMAAAAASUVORK5CYII=", "base64");
  // Le champ photo n'a d'effet qu'une fois la page hydratée : on attend qu'elle soit au repos, et on réessaie une fois.
  await p.waitForLoadState("networkidle");
  await p.setInputFiles("#tr-photo", { name: "etiquette.png", mimeType: "image/png", buffer: png });
  if (!(await p.getByText(/photo\(s\) prête/).waitFor({ timeout: 5000 }).then(() => true, () => false))) {
    await p.setInputFiles("#tr-photo", []);
    await p.setInputFiles("#tr-photo", { name: "etiquette.png", mimeType: "image/png", buffer: png });
  }
  await p.getByText(/1 photo\(s\) prête/).waitFor();
  // Plusieurs photos par étiquette (v0.249) : une deuxième depuis la galerie.
  await p.setInputFiles("#tr-gallery", { name: "etiquette-2.png", mimeType: "image/png", buffer: png });
  await p.getByText(/2 photo\(s\) prête/).waitFor();
  await p.click("button:has-text('Utilisé en production')");
  await p.fill("#tr-p", "Lardons fumés (e2e)");
  await p.fill("#tr-l", "E2E-LOT-42");
  await p.fill("#tr-pr", "Quiche du jour");
  await p.click("label:has-text('Gluten')");
  await p.click("button:has-text('Enregistrer')");
  await p.getByText("Étiquette enregistrée avec 2 photos.").waitFor();
  await p.fill('main input[name="q"]', "e2e-lot");
  await p.click("button:has-text('Rechercher')");
  await p.waitForURL(/q=e2e-lot/);
  // Ajouter une photo après coup, puis en retirer une : il en reste deux.
  const photos = p.locator("[data-trace-photos]").first();
  await photos.locator("img").nth(1).waitFor();
  await photos.locator('input[type="file"]').setInputFiles({ name: "etiquette-3.png", mimeType: "image/png", buffer: png });
  await photos.locator("img").nth(2).waitFor();
  p.once("dialog", (d) => d.accept());
  await photos.getByRole("button", { name: /Retirer la photo 1/ }).click();
  await p.waitForFunction(() => document.querySelectorAll("[data-trace-photos] img").length === 2);
  await p.getByText("Lardons fumés (e2e)").waitFor();
  const src = await p.locator('img[alt^="Lardons fumés (e2e) : photo"]').first().getAttribute("src");
  const img = await p.request.get(BASE + src);
  assert.equal(img.status(), 200);
  assert.match(img.headers()["content-type"], /^image\//);
  let scrollW = await p.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(scrollW <= 392, `traçabilité : pas de défilement horizontal (${scrollW}px)`);
  await shot(p, "45-haccp-tracabilite-mobile");
  // Refroidissement rapide (v0.325) : départ, un point intermédiaire, fin ; la sortie de zone de danger est au registre.
  await p.goto(BASE + "/haccp/refroidissement"); await pick();
  await p.fill("#cr-p", "Blanquette (e2e)");
  await p.fill("#cr-q", "6");
  await p.fill("#cr-t", "66");
  await p.click("button:has-text('Démarrer le refroidissement')");
  await p.getByText(/Refroidissement démarré à 66,0 °C/).waitFor();
  await p.reload();
  await p.getByText("En cours (1)").waitFor();
  const measure = p.locator('[data-testid="cooling-measure"]');
  await measure.locator("[data-temp-input]").fill("30");
  await measure.locator('button[value="point"]').click();
  await p.getByText("Point ajouté : 30,0 °C.").waitFor();
  await measure.locator("[data-temp-input]").fill("8");
  await measure.locator('button[value="fin"]').click();
  await p.waitForURL(/fin=/);
  await p.getByText(/Blanquette \(e2e\) : sous 10 °C en \d+ min \(à \d\d:\d\d\), fin à 8,0 °C\. Conforme\./).waitFor();
  await p.locator('[data-testid="cooling-register"]').getByText("Blanquette (e2e)").waitFor();
  scrollW = await p.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(scrollW <= 392, `refroidissement : pas de défilement horizontal (${scrollW}px)`);
  await shot(p, "45b-haccp-refroidissement-mobile");
  await p.goto(BASE + "/haccp/temperatures-produit"); await pick();
  await p.click("button:has-text('Température à cœur (froid)')");
  await p.fill("#pt-p", "Taboulé (e2e)");
  await p.fill("#pt-t", "6");
  await p.fill("#pt-a", "Remis en chambre froide");
  await p.click("button:has-text('Enregistrer')");
  await p.getByText("Enregistré : non conforme, avec l'action corrective.").waitFor();
  scrollW = await p.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(scrollW <= 392, `températures produit : pas de défilement horizontal (${scrollW}px)`);
  await shot(p, "46-haccp-temperatures-produit-mobile");
  await p.goto(BASE + "/haccp/dossier");
  const [dl] = await Promise.all([p.waitForEvent("download"), p.click("button:has-text('Télécharger le PDF')")]);
  assert.match(dl.suggestedFilename(), /^dossier-haccp-.*\.pdf$/);
  const pdf = await import("node:fs").then((fs) => dl.path().then((f) => fs.readFileSync(f)));
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  await ctx.close();
});

await step("HACCP automatique : sonde de démonstration hors plage, action corrective ouverte puis close, recherche d'un lot", async () => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  const pick = () => pickBrasserie(p);
  await p.goto(BASE + "/haccp/sondes"); await pick();
  await p.fill("#sn-name", "Sonde e2e");
  await p.click("button:has-text('Créer la sonde et son jeton')");
  await p.getByText("Sonde « Sonde e2e » ajoutée.").waitFor();
  assert.match(await p.getByLabel("Lien à copier").inputValue(), /^alts_/);
  await p.reload();
  const row = p.locator("tr", { hasText: "Sonde e2e" });
  await row.getByLabel("Température de démonstration").fill("9");
  await row.locator("button:has-text('Envoyer une mesure de démonstration')").click();
  await row.getByText("Mesure hors plage enregistrée : action corrective ouverte au registre.").waitFor();
  let scrollW = await p.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(scrollW <= 392, `sondes : pas de défilement horizontal (${scrollW}px)`);
  await p.goto(BASE + "/haccp/actions-correctives"); await pick();
  const card = p.locator("section", { hasText: "Mesure de la sonde « Sonde e2e »" });
  await card.getByLabel("Action menée").fill("Porte refermée, produits contrôlés à cœur (e2e)");
  await card.locator("button:has-text('Clore avec cette action')").click();
  // Close : elle quitte la liste « À traiter » et apparaît dans « Closes » avec l'action menée.
  await card.waitFor({ state: "detached" });
  await p.goto(p.url().replace(/#.*$/, "") + (p.url().includes("?") ? "&" : "?") + "vue=closes");
  await p.getByText("Porte refermée, produits contrôlés à cœur (e2e)").first().waitFor();
  scrollW = await p.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(scrollW <= 392, `actions correctives : pas de défilement horizontal (${scrollW}px)`);
  await shot(p, "47-haccp-actions-correctives-mobile");
  await p.goto(BASE + "/haccp/tracabilite/lot?q=E2E-LOT");
  await p.getByText("Lardons fumés (e2e)").waitFor();
  await ctx.close();
});

await step("HACCP comme sur tablette : étiquettes en rafale complétées, suivi jour par jour, historique et export Excel", async () => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  const pick = () => pickBrasserie(p);
  await p.goto(BASE + "/haccp/tracabilite"); await pick();
  await p.click("a:has-text('Rafale')");
  await p.waitForURL(/mode=rafale/);
  await p.waitForLoadState("networkidle");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGM4EWCAFTEMLQkAMKhSAe3LdZMAAAAASUVORK5CYII=", "base64");
  // v0.426 : chaque photo prise s'affiche en vignette, on retire une ratée, puis on enregistre la série.
  for (const n of ["a", "b", "c"]) await p.setInputFiles("#tr-burst", [{ name: `${n}.png`, mimeType: "image/png", buffer: png }]);
  await p.getByText("3 photos à enregistrer").waitFor();
  await p.getByRole("button", { name: "Retirer la photo 2", exact: true }).click();
  await p.getByText("2 photos à enregistrer").waitFor();
  await p.click("button:has-text('Enregistrer les 2 étiquettes')");
  await p.getByText("2 étiquettes enregistrées.").waitFor();
  await p.reload();
  await p.locator("a:has-text('Compléter')").first().click();
  await p.waitForURL(/completer=/);
  await p.getByText("Compléter l'étiquette").waitFor();
  await p.waitForLoadState("networkidle");
  await p.fill("#tr-p", "Beurre doux (e2e rafale)");
  await p.fill("#tr-l", "E2E-RAFALE");
  await p.click("button:has-text(\"Enregistrer l'étiquette complétée\")");
  await p.getByText("Étiquette complétée.").waitFor();
  await p.goto(BASE + "/haccp/suivi"); await pick();
  await p.getByRole("rowheader", { name: "Relevés de température" }).waitFor();
  await p.goto(BASE + "/haccp/historique?m=tracabilite"); await pick();
  await p.fill("#h-q", "e2e-rafale");
  await p.click("button:has-text('Rechercher')");
  await p.getByText("Beurre doux (e2e rafale)").first().waitFor();
  const href = await p.locator("a:has-text('Export Excel')").getAttribute("href");
  const res = await p.request.get(BASE + href);
  assert.equal(res.status(), 200);
  assert.match(await res.text(), /Beurre doux \(e2e rafale\)/);
  await ctx.close();
});

await step("compte Cuisine sur téléphone : HACCP seulement, tâche faite, panne avec photo, réparée par la direction", async () => {
  const p = owner.page;
  await p.goto(BASE + "/equipe?q=Sacha");
  await p.getByRole("link", { name: "Sacha Fictif" }).click();
  await p.waitForURL(/\/equipe\/[0-9a-f-]+/);
  await p.waitForLoadState("networkidle");
  // HACCP seulement : case « HACCP » seule (v0.163, accès cumulables). Vérifié avant l'envoi : une case décochée
  // pendant l'hydratation pouvait revenir cochée sur la CI.
  await p.getByRole("navigation", { name: "Sections de la fiche" }).getByRole("link", { name: "Planification et accès" }).click();
  await setAccessParts(p, ["haccp"]);
  await p.getByRole("button", { name: "Ouvrir l'accès", exact: true }).click();
  const invite = await p.getByLabel("Lien à copier").inputValue();
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
  const m = await ctx.newPage();
  await m.goto(invite.replace(/^https?:\/\/[^/]+/, BASE));
  await m.fill("#password", "CuisineDemo-2026!");
  await m.fill("#confirm", "CuisineDemo-2026!");
  await m.click("button:has-text('Créer mon accès')");
  await m.waitForURL(/\/haccp$/);
  const tabs = m.getByRole("navigation", { name: "Raccourcis" });
  for (const t of ["HACCP", "Relevés", "Service", "Panne", "Pointer"]) await tabs.getByRole("link", { name: t }).waitFor();
  for (const url of ["/moi", "/stocks", "/equipe", "/finance/resultat", "/pointeuse", "/pointeuse/codes"]) {
    await m.goto(BASE + url);
    await m.waitForURL(/acces-refuse/);
  }
  await m.goto(BASE + "/taches");
  const row = m.locator("li", { hasText: "Vérifier les DLC de la chambre froide (démo)" });
  await row.getByRole("button", { name: /Marquer .* comme fait/ }).click();
  await m.locator("li", { hasText: "✓ Vérifier les DLC de la chambre froide (démo)" }).waitFor();
  await shot(m, "47-cuisine-taches-mobile");
  await m.goto(BASE + "/maintenance/panne");
  await m.click("button:has-text('Lave-vaisselle (démo)')");
  await m.click("button:has-text('Bloquant (à l')");
  await m.fill("#is-t", "Ne chauffe plus au rinçage (e2e)");
  await m.setInputFiles("#is-photo", { name: "panne.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGM4EWCAFTEMLQkAMKhSAe3LdZMAAAAASUVORK5CYII=", "base64") });
  await m.locator('img[alt="Photo de la panne"]').waitFor();
  await m.click("button:has-text('Signaler la panne')");
  await m.waitForURL(/\/maintenance\/pannes\/[0-9a-f-]+\?ok=1/);
  await m.getByText("Panne signalée.", { exact: false }).waitFor();
  const scrollW = await m.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(scrollW <= 392, `panne : pas de défilement horizontal (${scrollW}px)`);
  await shot(m, "48-cuisine-panne-mobile");
  const issueUrl = m.url().replace(/\?.*$/, "");
  // Borne « shifts du jour » (v0.176, sans code) : carte, détail du shift, « Commencer mon shift », photo 3-2-1 obligatoire puis signature.
  await ctx.grantPermissions(["camera"], { origin: BASE });
  // v0.248 : la caméra n'est ouverte qu'une fois (pas de nouvelle demande d'autorisation à chaque photo).
  await m.addInitScript(() => {
    const md = navigator.mediaDevices, orig = md.getUserMedia.bind(md);
    window.__gum = 0;
    md.getUserMedia = (c) => { window.__gum += 1; return orig(c); };
  });
  await m.goto(BASE + "/pointeuse/borne");
  const tile = m.locator("[data-kiosk-card]", { hasText: "Camille EXEMPLE" });
  await tile.getByRole("button").click();
  await m.getByRole("dialog").getByText("Détails du shift").waitFor();
  await m.getByRole("button", { name: "Commencer mon shift" }).click();
  await m.getByRole("dialog").getByText("Contrôle de photo").waitFor();
  const sigPad = m.getByRole("img", { name: "Signez dans le cadre" });
  await sigPad.waitFor({ timeout: 15000 });
  const sbox = await sigPad.boundingBox();
  await m.mouse.move(sbox.x + 30, sbox.y + 80); await m.mouse.down();
  await m.mouse.move(sbox.x + 120, sbox.y + 40, { steps: 8 }); await m.mouse.move(sbox.x + 220, sbox.y + 90, { steps: 8 }); await m.mouse.up();
  await m.getByRole("button", { name: "Signer" }).click();
  await m.getByRole("status").filter({ hasText: /Bon service Camille : arrivée enregistrée à/ }).waitFor();
  await m.locator('[data-kiosk-card="en_cours"]', { hasText: "Camille EXEMPLE" }).waitFor();
  await shot(m, "50-pointeuse-borne-mobile");
  // Deuxième photo (pause, abandonnée à la signature pour ne rien enregistrer) : même caméra, aucune nouvelle ouverture.
  await m.locator("[data-kiosk-card]", { hasText: "Camille EXEMPLE" }).getByRole("button").click();
  await m.getByRole("button", { name: "Commencer ma pause" }).click();
  await m.getByRole("img", { name: "Signez dans le cadre" }).waitFor({ timeout: 15000 });
  await m.getByRole("dialog").getByRole("button", { name: "Fermer" }).click();
  assert.equal(await m.evaluate(() => window.__gum), 1);
  await ctx.close();
  await p.goto(BASE + "/pointeuse");
  await p.locator("tr", { hasText: "Camille Exemple" }).getByText("Présent", { exact: true }).waitFor();
  await shot(p, "51-pointeuse-jour");
  // Émargement : la ligne de Camille montre l'heure pointée.
  await p.goto(BASE + "/pointeuse/emargement");
  await p.locator("tr", { hasText: "Camille EXEMPLE" }).getByText(/^en cours$/i).first().waitFor();
  await shot(p, "51b-emargement");
  await p.goto(BASE + "/pointeuse/semaine");
  await p.locator("tr", { hasText: "Camille Exemple" }).waitFor();
  // « Codes PIN » retirés (v0.431, audit R-03) : l'ancienne adresse mène aux réglages de la borne.
  await p.goto(BASE + "/pointeuse/codes");
  await p.waitForURL(/\/pointeuse\/reglages/);
  await p.locator("[data-photo-mode]").waitFor();
  // Préparation de la paie du mois et export pour le cabinet.
  // Paie : une semaine compte dans le mois de son lundi (le pointage du jour peut relever du mois précédent).
  const monday = new Date(Date.now() - ((new Date().getUTCDay() + 6) % 7) * 86400000);
  await p.goto(BASE + `/pointeuse/paie?m=${monday.toISOString().slice(0, 7)}`);
  await p.locator("[data-payroll]").waitFor();
  const href = await p.locator("[data-payroll-export]").getAttribute("href");
  const csv = await p.request.get(BASE + href);
  assert.equal(csv.status(), 200);
  assert.match(await csv.text(), /^\uFEFFSalarié;Équipe;Contrat;Heures hebdo contrat;Heures travaillées/);
  // Même tableau que l'export du mois pour la comptable, en PDF et en Excel.
  for (const [sel, type, magic] of [["[data-payroll-month-pdf]", "application/pdf", "%PDF"], ["[data-payroll-month-xlsx]", "spreadsheetml", "PK"]]) {
    const r = await p.request.get(BASE + await p.locator(sel).getAttribute("href"));
    assert.equal(r.status(), 200);
    assert.match(r.headers()["content-type"], new RegExp(type));
    assert.equal((await r.body()).subarray(0, magic.length).toString("latin1"), magic);
  }
  await p.goto(BASE + "/alertes");
  await p.getByText(/panne\(s\) bloquante\(s\)/).waitFor();
  // Devis du réparateur en PDF (lu automatiquement), validé par la direction ; étapes de la panne.
  await p.goto(issueUrl);
  const quotePdf = await (async () => {
    const d = await PDFDocument.create(); const pg1 = d.addPage(); const f = await d.embedFont(StandardFonts.Helvetica);
    ["LAVAGE PRO SERVICE", "Devis N° LP-204", "Total HT 210,00 EUR", "TVA 20% 42,00", "Total TTC 252,00 EUR"].forEach((t, i) => pg1.drawText(t, { x: 50, y: 760 - i * 18, size: 11, font: f }));
    return Buffer.from(await d.save());
  })();
  await p.setInputFiles("#qf-doc", { name: "devis.pdf", mimeType: "application/pdf", buffer: quotePdf });
  await p.fill("#qf-r", "Lavage Pro Service");
  await p.getByRole("button", { name: "Ajouter le devis" }).click();
  await p.getByText(/Lu dans le PDF : 210,00\s€ HT, 252,00\s€ TTC/).waitFor();
  await p.getByRole("button", { name: "Valider le devis" }).click();
  await p.locator('[data-quote="valide"]').waitFor();
  await p.locator('[data-stage="valide"]').waitFor();
  await shot(p, "49b-maintenance-devis-valide");
  await p.fill("#in-desc", "Résistance de rinçage remplacée");
  await p.fill("#in-c", "245,80");
  await p.getByRole("button", { name: "Enregistrer l'intervention" }).click();
  await p.getByText("Intervention enregistrée.").waitFor();
  // Réparée, facture attendue ; facture déposée (montant saisi) : panne clôturée, coûts du mois.
  await p.goto(issueUrl);
  await p.locator('[data-stage="reparee"]').waitFor();
  await p.getByText("Réparée : facture du réparateur attendue.").waitFor();
  await p.getByText("Déposer ou saisir la facture").click();
  await p.fill("#if-ht", "215,50");
  await p.getByRole("button", { name: "Rattacher la facture" }).click();
  await p.locator('[data-stage="cloturee"]').waitFor();
  await p.goto(BASE + "/maintenance");
  await p.getByText("Aucune panne en cours.").waitFor();
  await p.getByText(/215,50/).first().waitFor();
  await shot(p, "49-maintenance-registre");
  await p.goto(BASE + "/maintenance/couts");
  await p.locator("[data-year-total]").getByText(/215,50/).waitFor();
  await p.locator("[data-repairers]").getByText("Lavage Pro Service").waitFor();
  await shot(p, "49c-maintenance-couts");
});

await step("plan de salle sur téléphone : salle créée, tables ronde et carrée, numéro libre, glisser, enregistré", async () => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  await p.goto(BASE + "/salle");
  await p.getByRole("heading", { name: "Salle (démo)" }).waitFor();
  await p.fill("#n-name", "Terrasse E2E");
  await p.fill("#n-w", "8"); await p.fill("#n-h", "5,5");
  await p.click("button:has-text('Créer et dessiner')");
  await p.waitForURL(/\/salle\/[0-9a-f-]{36}$/);
  await p.getByRole("button", { name: "Ajouter : Table ronde" }).click();
  // Numéro proposé : le premier libre dans l'établissement (1 à 6 et 10 à 12 sont pris par la salle de démo).
  assert.equal(await p.inputValue("#it-label"), "7");
  await p.getByRole("button", { name: "Plus — Couverts" }).click();
  await p.getByRole("button", { name: "Ajouter : Table carrée" }).click();
  await p.fill("#it-label", "T20"); await p.locator("#it-label").blur();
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
    await p.mouse.move(from.x + from.width / 2, from.y + from.height / 2); await p.mouse.down();
    await p.mouse.move(from.x + from.width / 2 - 60, from.y + from.height / 2 + 20, { steps: 6 }); await p.mouse.up();
  };
  await drag(b);
  const moved = async () => (await t7.boundingBox()).x < b.x - 30;
  for (let i = 0; i < 20 && !(await moved()); i++) await p.waitForTimeout(100);
  if (!(await moved())) {
    // Diagnostic pour la CI (élément sous le doigt, positions), puis un second geste depuis la position mesurée à nouveau.
    const under = await p.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.outerHTML.slice(0, 160) ?? null, { x: b.x + b.width / 2, y: b.y + b.height / 2 });
    console.error(`  plan de salle : premier geste sans effet, avant ${JSON.stringify(b)}, après ${JSON.stringify(await t7.boundingBox())}, sous le doigt ${under}`);
    b = await t7.boundingBox();
    await drag(b);
    for (let i = 0; i < 20 && !(await moved()); i++) await p.waitForTimeout(100);
  }
  assert.ok(await moved(), `la table a été déplacée (${JSON.stringify(b)} → ${JSON.stringify(await t7.boundingBox())})`);
  // Doublon signalé avant l'enregistrement.
  await t7.click();
  await p.fill("#it-label", "T20");
  await p.getByText("Ce numéro est déjà pris dans cette salle.").waitFor();
  await p.fill("#it-label", "3");
  await p.getByText("Ce numéro est déjà pris dans « Salle (démo) ».").waitFor();
  await p.fill("#it-label", "7"); await p.locator("#it-label").blur();
  await shot(p, "30-plan-de-salle-telephone");
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
  await p.getByRole("button", { name: "Enregistrer le plan" }).click();
  await p.getByText("Plan enregistré : 2 table(s), 7 couvert(s).").waitFor();
  await p.reload();
  await p.locator('g[data-label="T20"]').waitFor();
  assert.equal(await p.locator('g[data-item="wall"]').count(), 1);
  assert.equal(await p.locator('g[data-item="table"]').count(), 2);
  await ctx.close();
});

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

await step("réservations sur téléphone : agenda, nouvelle réservation en quelques touches, table proposée, double réservation impossible, arrivée et annulation", async () => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  await p.goto(BASE + "/reservations");
  await p.getByText("Lefèvre (démo)").waitFor();
  await p.getByText("Midi", { exact: false }).first().waitFor();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
  const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 2);
  const day = d.toISOString().slice(0, 10);
  const label = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(d);
  const book = async (name) => {
    await p.goto(BASE + "/reservations/nouvelle");
    await p.getByRole("button", { name: "Un couvert de plus" }).click(); // 3 couverts
    await p.getByRole("button", { name: label, exact: true }).click();
    await p.getByRole("button", { name: /^Soir/ }).click();
    await p.getByRole("group", { name: "Heure d'arrivée" }).getByRole("button", { name: /^20:00/ }).click();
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
  await p.getByText(/Annulée/).first().waitFor();
  await p.getByText("Test e2e").first().waitFor();
  // Vue semaine.
  await p.goto(BASE + `/reservations?d=${day}&v=semaine`);
  await p.getByText(/Semaine du/).waitFor();
  await ctx.close();
});

await step("réservations : horaires, fermeture exceptionnelle et lecture seule", async () => {
  const { ctx, page } = await loginAs("demo.direction@altair.local");
  await page.waitForURL(BASE + "/");
  await page.goto(BASE + "/reservations/horaires");
  await page.locator("input[value='Soir']").waitFor();
  const d = new Date(); d.setUTCDate(d.getUTCDate() + 20);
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

await step("réservation en ligne : ouverture du lien, demande d'un client sur téléphone, demande de groupe vers Commercial", async () => {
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
  const d = new Date(); d.setUTCDate(d.getUTCDate() + 3); const day = d.toISOString().slice(0, 10);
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
  await page.getByText(/Société E2E/).first().waitFor();
  await page.goto(BASE + `/reservations?d=${day}`);
  await page.getByText(/Enligne E2E/).first().waitFor();
  // Lien inconnu : page fermée proprement.
  await page.goto(BASE + "/reserver/inconnu");
  await page.getByText(/n'est pas disponible pour le moment/).waitFor();
  await ctx.close();
});

await step("bouton « Réserver » : lien Instagram vers TheFork, lien Google vers la page ALTAIR, réservation marquée Google", async () => {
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
  assert.equal(r.headers.get("location"), "https://www.thefork.fr/restaurant/demo-r1");
  await shot(page, "33c-bouton-reserver");
  const m = await browser.newContext({ locale: "fr-FR" });
  const mp = await m.newPage();
  await mp.goto(BASE + new URL(google).pathname);
  await mp.waitForURL(/\?via=google$/);
  const d = new Date(); d.setUTCDate(d.getUTCDate() + 4); const day = d.toISOString().slice(0, 10);
  await mp.fill("#bk-day", day);
  await mp.locator("[data-time]").first().click();
  await mp.fill("#bk-name", "Google E2E");
  await mp.fill("#bk-phone", "0601020305");
  await mp.getByRole("button", { name: /^Demander une table/ }).click();
  await mp.locator("[data-booking-done]").waitFor();
  await m.close();
  await page.reload();
  await page.locator("[data-booking-sources]").getByText(/Google 1/).waitFor();
  await ctx.close();
});

await step("plateformes : TheFork relié (transport de test), réservations dans l'agenda, fichier de secours", async () => {
  const { ctx, page } = await loginAs("demo.direction@altair.local");
  await page.waitForURL(BASE + "/");
  await page.goto(BASE + "/reservations/plateformes");
  const tf = page.locator('[data-partner="thefork"]');
  await tf.getByRole("button", { name: "Relier TheFork" }).click();
  await tf.getByText(/TheFork lu : 2 nouvelle\(s\)/).waitFor();
  await page.reload();
  await page.locator('[data-partner="thefork"]').getByText("Reliée").first().waitFor();
  await page.locator("[data-partner-imports]").getByText("Démonstration (fictif)").first().waitFor();
  const d = new Date(); d.setUTCDate(d.getUTCDate() + 5); const day = d.toISOString().slice(0, 10);
  await page.locator("#pf-file").setInputFiles({ name: "reservations.csv", mimeType: "text/csv", buffer: Buffer.from(`plateforme;reference;date;heure;couverts;nom\nopentable;OT-E2E-1;${day};20:00;2;Fichier E2E\n`) });
  await page.getByRole("button", { name: "Lire le fichier" }).click();
  await page.locator("[data-partner-file]").getByText(/1 nouvelle\(s\)/).waitFor();
  await page.locator("[data-partner-imports]").waitFor();
  await shot(page, "33d-plateformes");
  await ctx.close();
});

await step("service en direct sur téléphone : client sans réservation, changement de table, départ ; fiches clients", async () => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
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
  await p.getByText(/2 couvert\(s\) installé\(s\) table 3/).waitFor();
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
  p.once("dialog", (d) => d.accept());
  await dup.getByRole("button", { name: "Fusionner dans cette fiche" }).click();
  // La carte des doublons disparaît une fois la fusion faite (la page est recalculée).
  await dup.waitFor({ state: "detached" });
  await p.reload();
  assert.equal(await p.locator("#c-email").inputValue(), "lefevre.demo@example.com");
  const overflow2 = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow2 <= 1, `fiche client : pas de défilement horizontal (${overflow2} px)`);
  await shot(p, "33-fiche-client-telephone");
  const csv = await p.evaluate(async () => { const r = await fetch("/clients/export"); return { ok: r.ok, type: r.headers.get("content-type"), text: await r.text() }; });
  assert.ok(csv.ok && csv.type?.startsWith("text/csv"), "export CSV");
  assert.match(csv.text, /Lefèvre \(démo\);Claire;06 00 00 00 91/);
  assert.match(csv.text, /amateur de vin, famille/);
  // Filtre par étiquette dans la liste.
  await p.goto(BASE + "/clients");
  await p.locator("[data-tag-filters]").getByRole("link", { name: /^amateur de vin/ }).click();
  await p.waitForURL(/tag=amateur/);
  await p.getByRole("link", { name: /Claire Lefèvre \(démo\)/ }).waitFor();
  await ctx.close();
  const ro = await loginAs("demo.lecture@altair.local");
  await ro.page.waitForURL(BASE + "/");
  await ro.page.goto(BASE + "/reservations/service");
  await ro.page.getByRole("button", { name: "Table 3 : Libre" }).click();
  assert.equal(await ro.page.getByRole("button", { name: /^Installer/ }).count(), 0, "lecture seule : pas d'installation");
  const denied = await ro.page.request.get(BASE + "/clients/export");
  assert.equal(denied.status(), 403);
  await ro.ctx.close();
});

await step("banque sur téléphone : trésorerie, import d'un relevé sans doublon, classement, flux prévu ; lecture seule", async () => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  await p.goto(BASE + "/banque/releves"); // v0.459 : relevés importés = secours sans Pennylane
  await p.locator("[data-figure='bank.balance']").waitFor();
  await p.getByText(/Solde prévu sur 30 jours/).waitFor();
  await shot(p, "34-tresorerie-telephone");
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date()).split("-").reverse().join("/");
  const csv = `Date;Libellé;Débit;Crédit\n${today};PRLV ASSURANCE E2E;-123,45;\n${today};VIREMENT RECU E2E;;50,00\n`;
  const upload = async () => {
    await p.goto(BASE + "/banque/import");
    await p.setInputFiles("input[type=file]", { name: "releve-e2e.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf-8") });
    await p.getByRole("button", { name: "Importer le relevé" }).click();
  };
  await upload();
  await p.getByText("2 opération(s) ajoutée(s).").waitFor();
  await upload();
  await p.getByText("0 opération(s) ajoutée(s), 2 déjà présente(s) ignorée(s).").waitFor();
  // v0.151 : liste des relevés importés ; suppression du relevé vide (doublon), le premier reste.
  await p.reload();
  const empty = p.locator("[data-bank-import='releve-e2e.csv']").filter({ hasText: "0 opération(s)" });
  await empty.waitFor();
  p.once("dialog", (d) => d.accept());
  await empty.getByRole("button", { name: "Supprimer ce relevé" }).click();
  await p.getByText("Relevé supprimé : 0 opération(s) retirée(s).").waitFor();
  await p.goto(BASE + "/banque/operations?q=E2E");
  await p.getByText("PRLV ASSURANCE E2E").waitFor();
  const row = p.locator("li", { hasText: "PRLV ASSURANCE E2E" });
  await row.getByRole("combobox", { name: "Catégorie" }).selectOption("frais_generaux");
  await p.waitForTimeout(500);
  await p.reload();
  assert.equal(await p.locator("li", { hasText: "PRLV ASSURANCE E2E" }).getByRole("combobox", { name: "Catégorie" }).inputValue(), "frais_generaux");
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
  assert.equal(await ro.page.getByRole("link", { name: /Importer un relevé/ }).count(), 0, "lecture seule : pas d'import");
  await ro.ctx.close();
  const gerant = await loginAs("demo.gerant@altair.local");
  await gerant.page.waitForURL(BASE + "/");
  await gerant.page.goto(BASE + "/banque");
  assert.equal(await gerant.page.locator("[data-figure='bank.balance']").count(), 0, "le gérant n'a pas accès à la banque");
  await gerant.ctx.close();
});

await step("Pennylane en lecture seule : connexion par jeton (simulé), comparaison avec ALTAIR, déconnexion", async () => {
  const p = owner.page;
  await p.goto(BASE + "/banque/pennylane");
  await p.getByText("Non connecté").first().waitFor();
  await p.fill("#pl-token", "jeton_e2e_lecture_seule_0123456789");
  await p.getByRole("button", { name: "Connecter Pennylane" }).click();
  await p.getByText(/Connecté à Société de démonstration/).waitFor();
  await p.reload();
  await p.getByText("Connecté", { exact: true }).first().waitFor();
  await p.locator("[data-pl-invoice='PL-F-001']").getByText("Absente d'ALTAIR").waitFor();
  await p.getByText(/Comptes bancaires et soldes/).first().waitFor();
  assert.ok(!(await p.content()).includes("jeton_e2e_lecture_seule_0123456789"), "le jeton n'est jamais réaffiché");
  await p.locator("[data-figure='pennylane.supplier_due']").waitFor();
  await shot(p, "35-pennylane");
  await p.getByRole("button", { name: "Lire Pennylane maintenant" }).click();
  await p.getByText(/Lecture terminée/).waitFor();
  // Trésorerie automatique (v0.144) : solde, transactions classées et échéancier lus dans Pennylane.
  await p.goto(BASE + "/banque/tresorerie"); // ancienne adresse : renvoie vers la Trésorerie unique /banque
  await p.waitForURL(/\/banque(\?|$)/);
  await p.locator("[data-figure='cash.balance']").getByText(/18\s?450,25/).waitFor();
  await p.getByText("Compte courant démo").first().waitFor();
  await p.getByText("PRLV URSSAF").waitFor();
  await p.getByRole("link", { name: "90 jours" }).click();
  await p.waitForURL(/h=90/);
  await shot(p, "35b-tresorerie");
  await p.goto(BASE + "/banque/pennylane");
  p.once("dialog", (d) => d.accept());
  await p.getByRole("button", { name: "Déconnecter Pennylane et effacer les pièces lues" }).click();
  await p.getByText(/Pennylane déconnecté\. Jeton effacé et \d+ pièce\(s\)/).waitFor();
  await p.getByText("Déconnecté", { exact: true }).waitFor();
});

await step("centre des connexions : santé, historique, synchronisation automatique, déconnexion avec effacement", async () => {
  const p = owner.page;
  await p.goto(BASE + "/connect/cashpad");
  await p.getByText("Connexion directe non disponible").waitFor();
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
  await p.locator("[data-held]").getByText(/Comptes bancaires et soldes/).first().waitFor();
  await row.locator('select[name="enabled"]').selectOption("1");
  await row.locator('select[name="intervalHours"]').selectOption("6");
  await row.getByRole("button", { name: "Enregistrer" }).click();
  await p.getByText("Synchronisation automatique activée (toutes les 6 h).").waitFor();
  await row.getByRole("button", { name: "Synchroniser maintenant" }).click();
  await p.getByText(/Synchronisation terminée/).waitFor();
  await shot(p, "35b-connect-pennylane");
  p.once("dialog", (d) => d.accept());
  await row.getByRole("button", { name: "Déconnecter et effacer les données lues" }).click();
  await p.getByText(/Pennylane déconnecté\. Accès effacé, \d+ donnée\(s\) lue\(s\) effacée\(s\), \d+ ligne\(s\) d'historique effacée\(s\)/).waitFor();
  assert.equal(await p.locator('li[data-health="healthy"]').count(), 0);
});

await step("comptes à relier : état réel de chaque source, Google en attente sans application, secours actif pour la caisse", async () => {
  const p = owner.page;
  await p.goto(BASE + "/connect/comptes");
  await p.locator("[data-accounts-progress]").waitFor();
  assert.equal(await p.locator("[data-account]").count(), 9);
  assert.equal(await p.locator('[data-account="boite_mail"]').getAttribute("data-state"), "waiting");
  assert.equal(await p.locator('[data-account="google"]').getAttribute("data-state"), "waiting");
  assert.equal(await p.locator('[data-account="google"] [data-account-action]').count(), 0);
  assert.equal(await p.locator('[data-account="caisse"]').getAttribute("data-state"), "fallback");
  assert.equal(await p.locator('[data-account="reseaux"]').getAttribute("data-state"), "waiting");
  await p.locator('[data-account="pennylane"] [data-account-action]').click();
  await p.waitForURL(/\/(banque\/pennylane|connect\/pennylane)$/);
  await shot(p, "35c-comptes-a-relier");
});

await step("devis sur téléphone : création en TTC, envoi, accord en ligne du client, acompte reçu", async () => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  await p.goto(BASE + "/devis");
  await p.getByText(/Repas de fin d'année \(démo\)/).first().waitFor();
  await p.goto(BASE + "/devis/nouveau");
  await p.fill("#q-title", "Anniversaire E2E");
  await p.fill("#q-guests", "20");
  await p.fill("#q-cname", "Client Devis E2E");
  await p.fill("#q-cmail", "client.devis.e2e@example.com");
  await p.fill("#l-0-qty", "20");
  await p.fill("#l-0-price", "45,00");
  await p.getByRole("button", { name: "+ Forfait vins / apéritif" }).click();
  await p.fill("#l-1-price", "12,50");
  // 20 × 45 + 20 × 12,50 = 1 150,00 TTC
  await p.locator("[data-quote-total='1150.00']").waitFor();
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
  await shot(p, "36-devis-telephone");
  await p.getByRole("button", { name: "Créer le devis" }).click();
  await p.waitForURL(/\/devis\/[0-9a-f-]{36}$/);
  await p.getByText("Brouillon", { exact: true }).waitFor();
  const send = p.getByRole("button", { name: /Envoyer au client par e-mail|Marquer envoyé et obtenir le lien/ });
  await send.click();
  const link = await p.getByLabel("Lien à copier").inputValue();
  assert.match(link, /\/devis-client#jeton=/);
  const pub = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
  const c = await pub.newPage();
  await c.goto(link.replace(/^https?:\/\/[^/]+/, BASE));
  await c.getByRole("heading", { name: "Anniversaire E2E" }).waitFor();
  await c.getByText(/1.150,00.€/).first().waitFor();
  await c.fill("#ans-name", "Client Devis E2E");
  await c.check("input[name=consent]");
  await c.getByRole("button", { name: "Accepter le devis" }).click();
  await c.getByText(/Votre accord est enregistré/).waitFor();
  await shot(c, "37-devis-client-accepte");
  await pub.close();
  await p.reload();
  await p.getByText(/Accepté en ligne par Client Devis E2E/).waitFor();
  await p.getByRole("button", { name: /Acompte de 345,00.€ reçu/ }).click();
  await p.getByText("Acompte noté reçu.").waitFor();
  await ctx.close();
  const ro = await loginAs("demo.lecture@altair.local");
  await ro.page.waitForURL(BASE + "/");
  await ro.page.goto(BASE + "/devis?f=tous");
  await ro.page.getByText("Anniversaire E2E").first().waitFor();
  assert.equal(await ro.page.getByRole("link", { name: /Nouveau devis/ }).count(), 0, "lecture seule : pas de création");
  await ro.ctx.close();
});

await step("commercial sur téléphone : demande notée, appel, relance, devis créé depuis la demande", async () => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  await p.goto(BASE + "/commercial");
  await p.getByText(/Anniversaire 40 ans \(démo\)/).first().waitFor();
  await p.getByText(/Relance en retard/).first().waitFor();
  await p.getByRole("link", { name: /^À relancer/ }).click();
  await p.getByText(/Anniversaire 40 ans \(démo\)/).first().waitFor();
  let overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
  await shot(p, "52-commercial-liste");
  await p.goto(BASE + "/commercial?vue=colonnes&f=tous");
  await p.locator("[data-kanban]").getByRole("region", { name: "Nouvelle demande" }).waitFor();
  overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `colonnes : pas de défilement de la page (${overflow} px)`);
  await p.goto(BASE + "/commercial/nouveau");
  await p.fill("#l-title", "Séminaire E2E");
  await p.selectOption("#l-kind", "seminaire");
  await p.fill("#l-guests", "25");
  await p.fill("#l-budget", "1 800");
  await p.fill("#l-contact", "Contact Commercial E2E");
  await p.fill("#l-email", "commercial.e2e@example.com");
  await p.getByRole("button", { name: "Enregistrer la demande" }).click();
  await p.waitForURL(/\/commercial\/[0-9a-f-]{36}$/);
  await p.getByText("Nouvelle demande", { exact: true }).first().waitFor();
  await p.fill("#act-text", "Appel : veut un devis avec forfait boissons.");
  await p.getByRole("button", { name: "Ajouter", exact: true }).click();
  await p.getByText("Ajouté à l'historique.").waitFor();
  await p.reload();
  await p.getByText("Contacté", { exact: true }).first().waitFor();
  overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
  await shot(p, "53-commercial-demande");
  await p.getByRole("link", { name: "Créer le devis" }).click();
  await p.waitForURL(/\/devis\/nouveau/);
  assert.equal(await p.inputValue("#q-title"), "Séminaire E2E");
  assert.equal(await p.inputValue("#q-cname"), "Contact Commercial E2E");
  await p.fill("#l-0-price", "40,00");
  await p.getByRole("button", { name: "Créer le devis" }).click();
  await p.waitForURL(/\/devis\/[0-9a-f-]{36}$/);
  await p.getByRole("link", { name: "Voir la demande commerciale" }).click();
  await p.waitForURL(/\/commercial\/[0-9a-f-]{36}$/);
  await p.getByText(/1.000,00.€/).first().waitFor();
  await ctx.close();
  const ro = await loginAs("demo.lecture@altair.local");
  await ro.page.waitForURL(BASE + "/");
  await ro.page.goto(BASE + "/commercial?f=tous");
  await ro.page.getByText("Séminaire E2E").first().waitFor();
  assert.equal(await ro.page.getByRole("link", { name: /^Nouvelle demande/ }).count(), 0, "lecture seule : pas de création");
  await ro.ctx.close();
});

await step("investissements sur téléphone : simulation de rachat calculée en direct, variante, lecture interdite au gérant", async () => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  await p.goto(BASE + "/investissements");
  await p.getByText(/Rachat d'un bistrot voisin \(démo\)/).first().waitFor();
  await p.goto(BASE + "/investissements/nouveau");
  await p.waitForLoadState("networkidle");
  await p.selectOption("#s-est", { index: 1 });
  await p.locator("[data-baseline]").getByText(/Dans ALTAIR, du/).waitFor();
  await p.selectOption("#s-est", "");
  await p.fill("#s-name", "Rachat E2E");
  await p.fill("#s-price", "300 000");
  await p.fill("#s-fees", "25 000");
  await p.fill("#s-works", "40 000");
  await p.fill("#s-workingCapital", "15 000");
  await p.fill("#s-equity", "80 000");
  await p.fill("#s-loanRatePct", "4,5");
  await p.fill("#s-loanYears", "7");
  await p.fill("#s-ebe", "120 000");
  await p.fill("#s-adjustments", "10 000");
  await p.fill("#s-ownerPay", "40 000");
  await p.fill("#s-maintenanceCapex", "5 000");
  // 300 000 € sur 7 ans à 4,5 % : 4 170,05 € par mois ; (130 000 − 45 000) / 50 040,60 = 1,70
  await p.locator("[data-sim-monthly='4170.05']").waitFor();
  await p.locator("[data-sim-dscr='1.70']").waitFor();
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
  await shot(p, "54-investissement-saisie");
  await p.getByRole("button", { name: "Enregistrer la simulation" }).click();
  await p.waitForURL(/\/investissements\/[0-9a-f-]{36}$/);
  await p.getByText(/Confortable : couverture de 1,70/).waitFor();
  await p.getByText("Tableau d'amortissement").waitFor();
  await shot(p, "55-investissement-resultat");
  await p.getByRole("button", { name: "Créer une variante" }).click();
  await p.waitForURL(/\/investissements\/[0-9a-f-]{36}\/modifier$/);
  assert.equal(await p.inputValue("#s-name"), "Rachat E2E (variante)");
  assert.equal(await p.inputValue("#s-loanRatePct"), "4,5");
  await ctx.close();
  const g = await loginAs("demo.gerant@altair.local");
  await g.page.waitForURL(BASE + "/");
  await g.page.goto(BASE + "/investissements");
  assert.equal(await g.page.getByText(/Rachat d'un bistrot voisin/).count(), 0, "gérant : pas d'accès aux simulations");
  await g.ctx.close();
});

await step("automatisations sur téléphone : règle créée, aperçu, arrêt d'urgence puis reprise ; lecture seule refusée", async () => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  await p.goto(BASE + "/automatisations");
  await p.getByText(/Ruptures et produits sous le minimum \(démo\)/).first().waitFor();
  await p.fill("#new-name", "Relances E2E");
  assert.equal(await p.locator("#new-trigger optgroup[label^=\"Événements\"] option[value=devis_accepte]").count(), 1, "déclencheur sur événement proposé");
  await p.selectOption("#new-trigger", "relance");
  await p.getByRole("button", { name: "Créer la règle" }).click();
  await p.getByText(/Règle créée/).waitFor();
  const card = p.locator("[data-rule='Relances E2E']");
  await card.waitFor();
  await card.getByRole("button", { name: "Voir ce qu'elle signalerait" }).click();
  await card.getByText(/Anniversaire 40 ans \(démo\)/).waitFor();
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
  await shot(p, "56-automatisations");
  p.once("dialog", (d) => d.accept());
  await p.fill("#stop-reason", "Test de l'arrêt d'urgence");
  await p.getByRole("button", { name: "Tout arrêter maintenant" }).click();
  await p.getByText(/Arrêt d'urgence actif : aucune automatisation ne tourne/).waitFor();
  await p.getByRole("button", { name: "Relancer les automatisations" }).click();
  await p.getByRole("button", { name: "Tout arrêter maintenant" }).waitFor();
  await ctx.close();
  const ro = await loginAs("demo.lecture@altair.local");
  await ro.page.waitForURL(BASE + "/");
  await ro.page.goto(BASE + "/automatisations");
  assert.equal(await ro.page.getByText(/Ruptures et produits sous le minimum/).count(), 0, "lecture seule : pas d'accès aux automatisations");
  await ro.ctx.close();
});

await step("réputation sur téléphone : note moyenne, avis négatif en alerte, réponse préparée, QR code ; lecture seule", async () => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  await p.goto(BASE + "/alertes");
  await p.getByText(/Avis 2 ★ sans réponse \(Nadia B\. \(démo\)\)/).first().waitFor();
  await p.goto(BASE + "/reputation");
  // (5 + 4 + 2 + 5 + 3) / 5 = 3,8
  await p.locator("[data-figure='reviews.average']", { hasText: "3,8 / 5" }).waitFor();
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
  assert.match(await p.inputValue("#reply"), /^Bonjour Nadia,[\s\S]*désolés[\s\S]*vos remarques sur le service et les plats[\s\S]*L'équipe de la Brasserie \(démo\)$/);
  await p.getByRole("button", { name: "J'ai publié cette réponse" }).click();
  await p.getByText("Réponse enregistrée comme publiée.").waitFor();
  await p.goto(BASE + "/reputation/lien");
  await p.getByRole("img", { name: "QR code vers la page d'avis" }).waitFor();
  // v0.292 : carte d'avis à imprimer, modifiée par message, puis PDF.
  await p.getByRole("img", { name: "Recto de la carte d'avis" }).waitFor();
  await p.fill("#card-msg", "fond noir et téléphone : 01 23 45 67 89");
  await p.locator("[data-card-chat]").getByRole("button", { name: "Envoyer" }).click();
  await p.locator("[data-card-chat]").getByText(/Fond : noir\. Téléphone : 01 23 45 67 89\./).waitFor();
  await p.locator("[data-card-chat]").getByText("Chaque changement est enregistré.").waitFor();
  const pdf = await p.request.get(BASE + await p.locator("[data-card-pdf]").getAttribute("href"));
  assert.equal(pdf.status(), 200);
  assert.equal(pdf.headers()["content-type"], "application/pdf");
  // v0.293 : Ma fiche Google, chiffres de la fiche « Donnée manquante » sans accès Google, avis du mois et compteur affichés.
  await p.goto(BASE + "/reputation/fiche");
  await p.locator("[data-fiche-waiting]").waitFor();
  await p.locator("[data-figure='google.fiche.views']", { hasText: "Donnée manquante" }).waitFor();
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
});

await step("actualités Google : bandeau honnête (démonstration), brouillon à valider, éditeur, publication désactivée avec la raison", async () => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  await p.goto(BASE + "/reputation/actualites");
  await p.locator("[data-gpost-access]", { hasText: "Démonstration : rien n'est publié sur Google." }).first().waitFor();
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
  assert.equal(await p.getByRole("button", { name: "Valider", exact: true }).count(), 0, "plus de bouton Valider une fois planifiée");
  await p.goto(BASE + "/reputation/actualites/reglages");
  await p.locator("[data-gpost-autopublish]", { hasText: "Organisation de démonstration : aucune publication sur Google." }).waitFor();
  await ctx.close();
});

await step("documents sur téléphone : ajout avec photo ou PDF, échéance dans les alertes, renouvellement", async () => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", colorScheme: "dark" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  await p.goto(BASE + "/documents");
  await p.getByText(/Nettoyage de la hotte \(démo\)/).first().waitFor();
  await p.getByText(/Échue depuis 5 jours/).first().waitFor();
  await shot(p, "38-documents-telephone");
  await p.goto(BASE + "/documents/nouveau");
  await p.selectOption("#d-cat", "controle");
  await p.fill("#d-title", "Contrôle électrique E2E");
  const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
  await p.fill("#d-exp", soon);
  await p.setInputFiles("#d-file", { name: "controle-e2e.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n% e2e\n") });
  await p.getByRole("button", { name: "Enregistrer le document" }).click();
  await p.waitForURL(/\/documents\/[0-9a-f-]{36}\?ok=1$/);
  await p.getByText(/Échéance dans (9|10) jours/).waitFor();
  await p.getByRole("link", { name: /Ouvrir controle-e2e.pdf/ }).waitFor();
  await p.goto(BASE + "/alertes");
  await p.getByText(/Contrôle électrique E2E : échéance dans/).waitFor();
  await p.getByText(/Nettoyage de la hotte \(démo\) : échue depuis 5 jours/).waitFor();
  await p.getByText(/Contrôle électrique E2E : échéance dans/).click();
  const next = new Date(Date.now() + 375 * 86_400_000).toISOString().slice(0, 10);
  await p.fill("#r-exp", next);
  await p.getByRole("button", { name: "Renouveler" }).click();
  await p.waitForURL(/renouvele=1$/);
  await p.getByText("Versions précédentes").waitFor();
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `pas de défilement horizontal (${overflow} px)`);
  await ctx.close();
});

await step("rapports : rapport de gestion, PDF, export Excel, envoi automatique", async () => {
  const ctx = await browser.newContext({ locale: "fr-FR", viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  await p.goto(BASE + "/rapports?p=mois");
  await p.locator("[data-report-label]").waitFor();
  assert.ok(await p.locator("[data-report-section]").count() >= 1, "au moins une section");
  await shot(p, "39-rapports");
  const pdfHref = await p.getByRole("link", { name: "Voir le PDF" }).getAttribute("href");
  const pdf = await p.request.get(BASE + pdfHref);
  assert.equal(pdf.headers()["content-type"], "application/pdf");
  assert.equal((await pdf.body()).subarray(0, 5).toString(), "%PDF-");
  const xlsxHref = await p.getByRole("link", { name: "Ventes (lignes) au format Excel" }).getAttribute("href");
  const xlsx = await p.request.get(BASE + xlsxHref);
  assert.equal(xlsx.headers()["content-type"], "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.equal((await xlsx.body()).subarray(0, 2).toString(), "PK", "classeur .xlsx (archive zip)");
  const csvHref = await p.getByRole("link", { name: "Ventes (lignes) au format CSV" }).getAttribute("href");
  const csv = await p.request.get(BASE + csvHref);
  assert.match(csv.headers()["content-type"], /text\/csv/);
  assert.ok((await csv.text()).replace(/^\uFEFF/, "").startsWith("Date;Établissement;Ticket"), "en-têtes CSV");
  await p.selectOption("#sc-f", "weekly");
  await p.fill("#sc-r", "rapport.e2e@example.com");
  await p.getByRole("button", { name: "Programmer l'envoi" }).click();
  await p.getByText("Envoi automatique enregistré.").waitFor();
  await p.locator("[data-schedule]", { hasText: "rapport.e2e@example.com" }).waitFor();
  p.once("dialog", (d) => void d.accept());
  await p.locator("[data-schedule]", { hasText: "rapport.e2e@example.com" }).getByRole("button", { name: "Supprimer" }).click();
  await p.locator("[data-schedule]", { hasText: "rapport.e2e@example.com" }).waitFor({ state: "detached" });
  await ctx.close();
  const g = await loginAs("demo.gerant@altair.local");
  await g.page.waitForURL(BASE + "/");
  const r = await g.page.request.get(BASE + "/rapports/export/banque");
  assert.equal(r.status(), 403, "gérant : pas d'export bancaire");
  await g.page.goto(BASE + "/rapports");
  await g.page.locator("[data-report-label]").waitFor();
  assert.equal(await g.page.getByRole("button", { name: "Programmer l'envoi" }).count(), 0, "gérant : pas d'envoi automatique");
  await g.ctx.close();
});

await step("marketing : campagne aux clients d'accord, aperçu, envoi bloqué en démo, désabonnement", async () => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  await p.goto(BASE + "/marketing/nouvelle");
  assert.ok(Number((await p.locator('[data-segment-count="accord"]').innerText()).replace(/\D/g, "")) >= 1, "au moins un client d'accord");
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
  p.once("dialog", (d) => void d.accept());
  await p.getByRole("button", { name: /^Envoyer à \d+ client/ }).click();
  await p.getByRole("alert").filter({ hasText: /démonstration/ }).last().waitFor();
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

await step("fidélité et analyse : programme lancé, membres comptés sur les réservations honorées, récompense remise, analyse de la clientèle", async () => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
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
    p.once("dialog", (d) => void d.accept());
    await give.click();
    // La ligne se met à jour (le bouton disparaît quand il n'y a plus de récompense) : on vérifie le compteur des remises.
    await p.waitForFunction(() => Number(document.querySelector('[data-loyalty-total="Remises en 30 jours"]')?.textContent?.replace(/\D/g, "") ?? 0) >= 1, null, { timeout: 15000 });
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
  await p.locator("[data-monthly] tbody tr").nth(11).waitFor();
  await shot(p, "43-clients-analyse");
  const overflow2 = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow2 <= 1, `analyse : pas de défilement horizontal (${overflow2} px)`);
  await ctx.close();
});

await step("référencement : fiche reprise des données, balisage schema.org, annuaire vérifié puis à corriger", async () => {
  const p = owner.page;
  await p.goto(BASE + "/referencement");
  await p.locator('[data-figure="seo.score"] [data-value]').waitFor();
  await p.fill("#s-cui", "française, brasserie");
  await p.fill("#s-phone", "01 23 45 67 89");
  await p.getByRole("button", { name: "Enregistrer la fiche" }).click();
  await p.getByText(/Fiche enregistrée/).waitFor();
  await p.reload();
  assert.match(await p.locator("[data-jsonld]").inputValue(), /"@type": "Restaurant"/);
  await p.locator('[data-directory="google"]').getByRole("button", { name: /Inscrit et à jour|Corrigé/ }).click();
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
});

await step("visible partout : semaine, cohérence Google et page publique (démonstration jamais servie)", async () => {
  const p = owner.page;
  await p.goto(BASE + "/referencement/partout");
  await p.locator("[data-weekly]").waitFor();
  await p.locator('[data-coherence] [data-site="google"]').waitFor();
  const first = p.locator("[data-weekly] [data-task]").first();
  if (await first.count()) {
    const code = await first.getAttribute("data-task");
    await first.getByRole("button", { name: "Fait" }).click();
    await p.locator(`[data-task-done="${code}"]`).waitFor();
  }
  await p.locator("[data-public-page]").getByRole("button", { name: "Mettre en ligne" }).click();
  await p.locator("[data-public-url]").waitFor();
  const url = new URL(await p.locator("[data-public-url]").innerText());
  // Organisation de démonstration : la page n'est jamais servie au public.
  const res = await p.request.get(BASE + url.pathname);
  assert.equal(res.status(), 404);
  await shot(p, "44b-visible-partout");
});

await step("menus prédéfinis : menu de groupe créé, proposé sur la demande, retenu puis repris dans le devis", async () => {
  const p = owner.page;
  await p.goto(BASE + "/commercial/nouveau");
  const est = (await p.locator("#l-est").count()) ? await p.inputValue("#l-est") : null;
  await p.goto(BASE + "/commercial/menus/nouveau" + (est ? `?e=${est}` : ""));
  await p.fill("#m-name", "Menu groupe E2E");
  await p.fill("#ml-0-price", "38,00");
  await p.fill("#m-min", "10");
  await p.locator("[data-menu-per-person]").getByText("38,00").waitFor();
  await p.getByRole("button", { name: "Créer le menu" }).click();
  await p.waitForURL(/\/commercial\/menus$/);
  await p.locator('[data-menu-category="groupe"]').getByText("Menu groupe E2E").waitFor();
  await p.goto(BASE + "/commercial/nouveau");
  if (est) await p.selectOption("#l-est", est);
  await p.fill("#l-title", "Groupe menus E2E");
  await p.fill("#l-guests", "20");
  await p.fill("#l-contact", "Contact Menus E2E");
  await p.fill("#l-email", "menus.e2e@example.com");
  await p.getByRole("button", { name: "Enregistrer la demande" }).click();
  await p.waitForURL(/\/commercial\/[0-9a-f-]{36}$/);
  const card = p.locator("[data-lead-menus]");
  const row = card.locator("li").filter({ hasText: "Menu groupe E2E" });
  await row.getByText(/760,00/).waitFor();
  await row.getByRole("button", { name: "Retenir" }).click();
  // Le menu passe dans l'encadré « retenu » (la ligne proposée disparaît avec son message).
  await p.locator("[data-lead-chosen-menu]").getByText("Menu retenu : Menu groupe E2E").waitFor();
  await shot(p, "45b-menus-proposes");
  await p.getByRole("link", { name: "Créer le devis" }).click();
  await p.waitForURL(/\/devis\/nouveau/);
  assert.match(await p.inputValue("#l-0-label"), /^Menu groupe E2E : /);
  assert.equal(await p.inputValue("#l-0-qty"), "20");
  assert.equal(await p.inputValue("#l-0-price"), "38,00");
});

await step("assistant IA : désactivé sans clé, jamais relié en démonstration ; recommandations sans clé", async () => {
  const p = owner.page;
  await p.goto(BASE + "/intelligence");
  await p.getByText("Assistant non activé").waitFor();
  await p.getByText(/Organisation de démonstration : l.assistant n.est pas relié/).waitFor();
  assert.equal(await p.locator("#ai-q").count(), 0, "pas de champ de question sans clé");
  await shot(p, "41-assistant");
  await p.goto(BASE + "/intelligence/reglages");
  await p.getByText("Non activé", { exact: true }).waitFor();
  await p.getByText(/aucune clé ne s.ajoute ici/).waitFor();
  // Recommandations : calculées sans clé, avec la mention « estimation, pas un résultat comptable ».
  await p.goto(BASE + "/intelligence/recommandations");
  await p.getByRole("heading", { name: "Recommandations" }).waitFor();
  await p.getByText(/Estimation de gestion calculée par ALTAIR, pas un résultat comptable/).waitFor();
  await shot(p, "41b-recommandations");
  // Niveau 2 : e-mail de négociation préparé depuis une recommandation d'achat, relu puis écarté (rien n'est envoyé).
  const prep = p.getByRole("button", { name: "Préparer l'e-mail au fournisseur" }).first();
  assert.ok(await prep.count(), "au moins une recommandation d'achat à préparer (hausse Tomates E2E)");
  {
    await prep.click();
    await p.waitForURL(/\/intelligence\/actions\/[0-9a-f-]{36}$/);
    await p.locator("#a-text").waitFor();
    assert.match(await p.locator("#a-text").inputValue(), /Bonjour/);
    await shot(p, "41c-action-negociation");
    await p.fill("#a-reason", "Test e2e");
    await p.getByRole("button", { name: "Écarter" }).click();
    // Après la décision, la page se recharge en lecture seule : le motif s'affiche.
    await p.getByText("Écartée : Test e2e").waitFor();
  }
  // Suivi : ignorer une recommandation (raison, durée), la retrouver dans « Ignorées », puis la rétablir.
  {
    await p.goto(BASE + "/intelligence/recommandations");
    const first = p.locator("[data-reco]").first();
    const id = await first.getAttribute("data-reco");
    await first.locator("[data-reco-ignore] summary").click();
    await first.locator('[data-reco-ignore] input[name="reason"]').fill("Test e2e suivi");
    await first.locator("[data-reco-ignore]").getByRole("button", { name: "Ignorer", exact: true }).click();
    // La liste se recalcule après l'enregistrement : la recommandation passe dans « Ignorées ».
    const ignored = p.locator(`[data-reco-ignored-item="${id}"]`);
    await ignored.getByText(/Raison : Test e2e suivi/).waitFor();
    assert.equal(await p.locator(`[data-reco="${id}"]`).count(), 0, "la recommandation ignorée quitte la liste");
    await shot(p, "41d-recommandations-ignorees");
    await ignored.getByRole("button", { name: "Rétablir" }).click();
    await p.locator(`[data-reco="${id}"]`).waitFor();
  }
});

await step("thème clair unique : plus de mode sombre ni de bouton de bascule", async () => {
  const p = owner.page;
  // Un ancien choix « sombre » mémorisé et un appareil réglé en sombre (colorScheme du contexte) ne changent rien.
  await p.evaluate(() => { try { localStorage.setItem("altair-theme", "dark"); } catch { /* stockage indisponible */ } });
  await p.goto(BASE + "/");
  assert.equal(await p.evaluate(() => document.documentElement.dataset.theme), "light");
  assert.equal(await p.locator('button[aria-label^="Passer en mode"]').count(), 0, "bouton de thème retiré");
  assert.equal(await p.evaluate(() => getComputedStyle(document.documentElement).colorScheme), "light");
  await shot(p, "08-dashboard-clair");
});
await owner.ctx.close();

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
  await page.locator("#f-e").waitFor();
  const opts = await page.locator("#f-e option").allInnerTexts();
  assert.deepEqual(opts, ["Café Démo"]);
  await page.goto(BASE + "/administration");
  assert.equal(await page.getByText("Brasserie Démo", { exact: true }).count(), 0);
  await page.goto(BASE + "/?e=00000000-0000-0000-0000-000000000000");
  await page.locator("#f-e").waitFor();
  assert.deepEqual(await page.locator("#f-e option").allInnerTexts(), ["Café Démo"]);
  await ctx.close();
});

await step("design v4 : boîte à idées, recherche, configuration guidée retirées ; Nouveautés réservées au super-administrateur", async () => {
  const g = await loginAs("demo.gerant@altair.local");
  await g.page.waitForURL(BASE + "/");
  await g.page.goto(BASE + "/stocks");
  assert.equal(await g.page.getByRole("link", { name: "Une idée ? Un souci ?" }).count(), 0, "plus de lien vers la boîte à idées");
  assert.equal(await g.page.locator("#global-q").count(), 0, "plus de recherche sous le logo");
  assert.equal(await g.page.getByRole("link", { name: /^Nouveautés/ }).count(), 0, "Nouveautés réservées au super-administrateur");
  for (const path of ["/idees", "/idees/nouvelle", "/idees/gestion", "/configuration", "/configuration/salaries", "/nouveautes"]) {
    await g.page.goto(BASE + path);
    await g.page.waitForURL(BASE + "/");
  }
  // Catégories en haut, pages de la catégorie à gauche.
  await g.page.goto(BASE + "/stocks");
  await g.page.getByRole("navigation", { name: "Catégories" }).getByRole("link", { name: "Achats" }).waitFor();
  await g.page.getByRole("navigation", { name: "Navigation principale" }).getByRole("link", { name: "Produits et stock" }).waitFor();
  await shot(g.page, "60-design-v4-achats");
  await g.ctx.close();
});

await step("console de la plateforme : introuvable (404) pour un compte qui n'en est pas administrateur", async () => {
  await setCentralPurchasing(false);
  try {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  await p.goto(BASE + "/plateforme");
  // Page « introuvable » (le statut peut rester 200 quand la page est envoyée en flux après l'écran de chargement).
  await p.getByRole("heading", { name: "Page introuvable" }).waitFor();
  assert.equal(await p.getByText("Administration ALTAIR").count(), 0);
  // Base Achats commune retirée (v0.337) : introuvable pour tous.
  await p.goto(BASE + "/plateforme/achats");
  await p.getByRole("heading", { name: "Page introuvable" }).waitFor();
  // v0.337 : le restaurant gère lui-même Fournisseurs et Mercuriales.
  await p.goto(BASE + "/fournisseurs");
  await p.getByRole("heading", { name: "Fournisseurs" }).first().waitFor();
  await p.goto(BASE + "/achats/mercuriales");
  await p.getByRole("heading", { name: "Mercuriales" }).first().waitFor();
  // v0.235 : stock et factures restent hors du module d'un restaurant (réglages rendus en v0.337 ; pertes, écarts et ratio matière en v0.393).
  for (const path of ["/stocks", "/stocks/seuils"]) {
    await p.goto(BASE + path);
    await p.getByRole("heading", { name: "Page introuvable" }).waitFor();
  }
  // v0.297 : « /achats » (tableau de bord, page de départ des icônes installées avant) conduit un restaurant à l'accueil du module.
  await p.goto(BASE + "/achats");
  await p.waitForURL(BASE + "/achats/accueil");
  assert.equal(await p.getByRole("heading", { name: "Page introuvable" }).count(), 0);
  await p.goto(BASE + "/achats/catalogue");
  const restoNav = p.getByRole("navigation", { name: "Navigation principale" });
  // Audit Achats lot 1 (v0.433, A-01) : menu restaurant court ; avoirs et ratio matière passent en onglets de leur groupe.
  await restoNav.getByRole("link", { name: "Suivi", exact: true }).waitFor();
  await restoNav.getByRole("link", { name: "Inventaire", exact: true }).waitFor();
  assert.equal(await restoNav.getByRole("link", { name: "Demandes d'avoir" }).count(), 0, "avoirs sous Suivi, pas dans le menu");
  await p.goto(BASE + "/achats/tableau-de-bord");
  await p.getByRole("navigation", { name: "Suivi des achats" }).getByRole("link", { name: "Avoirs" }).waitFor();
  await p.goto(BASE + "/stocks/pertes");
  await p.getByRole("navigation", { name: "Inventaire" }).getByRole("link", { name: "Ratio matière" }).waitFor();
  for (const label of ["Produits et stock", "Factures et avoirs"]) assert.equal(await restoNav.getByRole("link", { name: label, exact: true }).count(), 0, `pas de ${label} pour un restaurant`);
  await p.goto(BASE + "/stocks/inventaires");
  assert.equal(await p.getByRole("navigation", { name: "Sections du stock" }).count(), 0, "inventaires sans onglets vers le stock");
  await p.goto(BASE + "/");
  assert.equal(await p.locator('nav a[href="/plateforme"]').count(), 0, "aucun lien Plateforme");
  assert.equal(await p.locator('nav a[href="/plateforme/achats"]').count(), 0, "aucun lien Base Achats");
  assert.equal(await p.getByText("Société de test", { exact: true }).count(), 0, "la démonstration n'est pas la société de test");
  await ctx.close();
  } finally { await setCentralPurchasing(true); }
});

await step("studio : charte graphique, plat à la une, export PNG au format Instagram, visuel enregistré", async () => {
  const g = await loginAs("demo.direction@altair.local");
  await g.page.waitForURL(BASE + "/");
  // v0.405 : la charte du Studio est Ma charte (Marketing › Affichage).
  await g.page.goto(BASE + "/studio/charte");
  await g.page.waitForURL(/\/affichage\/charte/);
  await g.page.getByRole("button", { name: "Bleu nuit" }).click();
  await g.page.locator("#br-handle").fill("lesoleildor");
  await g.page.locator("[data-brand-save]").click();
  await g.page.getByText("Charte enregistrée.").waitFor();
  await g.page.goto(BASE + "/studio");
  await g.page.locator('[data-studio-new="plat"]').click();
  await g.page.waitForURL(/\/studio\/nouveau\?m=plat/);
  await g.page.getByText(/À compléter avant l'export : le nom du plat/).waitFor();
  assert.ok(await g.page.locator("[data-studio-download]").isDisabled(), "export bloqué tant que le plat n'a pas de nom");
  await g.page.locator("#st-name").fill("Tartare de bœuf e2e");
  await g.page.locator("#st-desc").fill("Frites maison et salade de saison");
  await g.page.locator("#st-price").fill("19,50");
  assert.equal(await g.page.locator("[data-studio-canvas]").evaluate((c) => `${c.width}x${c.height}`), "1080x1080");
  await g.page.locator('[data-format="story"]').click();
  assert.equal(await g.page.locator("[data-studio-canvas]").evaluate((c) => `${c.width}x${c.height}`), "1080x1920");
  const [dl] = await Promise.all([g.page.waitForEvent("download"), g.page.locator("[data-studio-download]").click()]);
  assert.match(dl.suggestedFilename(), /^tartare-de-boeuf-e2e-story-\d{4}-\d{2}-\d{2}\.png$/);
  const file = await dl.path();
  const { readFileSync } = await import("node:fs");
  const png = readFileSync(file);
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.equal(png.readUInt32BE(16), 1080); assert.equal(png.readUInt32BE(20), 1920);
  assert.match(await g.page.getByLabel("Légende").inputValue(), /Tartare de bœuf e2e \(19,50\s€\)[\s\S]*@lesoleildor/);
  await shot(g.page, "68-studio-plat");
  await g.page.getByRole("button", { name: "Enregistrer le visuel" }).click();
  await g.page.waitForURL(/\/studio\/[0-9a-f-]+\?ok=1/);
  await g.page.getByText("Visuel enregistré.").waitFor();
  assert.equal(await g.page.locator("[data-studio-canvas]").evaluate((c) => c.height), 1920);
  await g.page.goto(BASE + "/studio");
  await g.page.locator('[data-visual="Tartare de bœuf e2e"]').waitFor();
  await g.ctx.close();
});

await step("Ma charte : affiche créée aux couleurs de la charte, tous les formats d'un clic (story au pixel près)", async () => {
  const g = await loginAs("demo.direction@altair.local");
  await g.page.waitForURL(BASE + "/");
  await g.page.goto(BASE + "/affichage");
  await g.page.locator("[data-brand-link]").waitFor();
  await g.page.locator('[data-template-thumb="brunch"]').click();
  await g.page.waitForURL(/\/affichage\/[0-9a-f-]+$/);
  await g.page.locator('[data-poster-tab="style"]').click();
  assert.equal(await g.page.locator("#aff-police").inputValue() !== "", true);
  // L'affiche suit déjà la charte (« Bleu nuit » enregistrée à l'étape Studio) : pas de bouton « Ma charte ».
  assert.equal(await g.page.locator("[data-poster-apply-brand]").count(), 0, "affiche déjà à la charte");
  assert.equal(await g.page.locator('input[type="color"]').first().inputValue(), "#14213d");
  await g.page.locator("[data-poster-formats]").click();
  await g.page.waitForURL(/\/formats$/);
  await g.page.locator('[data-format-canvas="story"]').waitFor();
  assert.equal(await g.page.locator("[data-format-card]").count(), 7);
  const [dl] = await Promise.all([g.page.waitForEvent("download"), g.page.locator('[data-format-png="story"]').click()]);
  assert.match(dl.suggestedFilename(), /^brunch-story\.png$/);
  const { readFileSync } = await import("node:fs");
  const png = readFileSync(await dl.path());
  assert.equal(png.readUInt32BE(16), 1080); assert.equal(png.readUInt32BE(20), 1920);
  await shot(g.page, "68b-affiche-tous-formats");
  await g.ctx.close();
});

await step("réseaux sociaux : programmer un visuel du Studio, image dessinée, en attente d'accès Meta, réglages automatiques", async () => {
  const g = await loginAs("demo.direction@altair.local");
  await g.page.waitForURL(BASE + "/");
  await g.page.goto(BASE + "/studio");
  await g.page.locator('[data-studio-new="plat"]').click();
  await g.page.waitForURL(/\/studio\/nouveau\?m=plat/);
  await g.page.locator("#st-name").fill("Burger social e2e");
  await g.page.locator("#st-desc").fill("Pain brioché, cheddar affiné");
  await g.page.getByRole("button", { name: "Enregistrer le visuel" }).click();
  await g.page.waitForURL(/\/studio\/[0-9a-f-]+\?ok=1/);
  await g.page.locator("[data-schedule-visual]").click();
  await g.page.waitForURL(/\/reseaux-sociaux\/nouveau\?visual=/);
  assert.match(await g.page.getByLabel("Légende").inputValue(), /Burger social e2e/);
  const when = await g.page.locator("#scheduledAt").inputValue();
  await g.page.getByRole("button", { name: "Programmer", exact: true }).click();
  await g.page.waitForURL(/\/instagram\?ok=1/);
  await g.page.goto(`${BASE}/instagram?w=${when.slice(0, 10)}`);
  await g.page.locator("[data-meta-awaiting]").waitFor();
  const card = g.page.locator('[data-post="Burger social e2e"]');
  await card.waitFor();
  assert.equal(await card.getAttribute("data-post-status"), "planifie");
  // L'image est dessinée par le navigateur puis enregistrée : la carte affiche alors la miniature.
  await card.locator("img").waitFor({ timeout: 20_000 });
  // v0.449 : la carte entière est le lien vers la publication.
  await card.click();
  await g.page.waitForURL(/\/reseaux-sociaux\/[0-9a-f-]+$/);
  const size = await g.page.locator("[data-post-image]").evaluate(async (img) => { await img.decode(); return `${img.naturalWidth}x${img.naturalHeight}`; });
  assert.equal(size, "1080x1080");
  await shot(g.page, "69-reseaux-sociaux-publication");
  // v0.449 : Instagram et Facebook dans le menu Marketing ; les anciennes adresses redirigent.
  await g.page.goto(BASE + "/reseaux-sociaux/reglages");
  await g.page.waitForURL(/\/instagram\/connexion/);
  await g.page.locator('[data-meta-state="awaiting"]').waitFor();
  await g.page.locator('input[name="autoMenu"]').check();
  await g.page.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await g.page.getByText("Réglages enregistrés.").waitFor();
  await g.page.goto(BASE + "/facebook/statistiques");
  await g.page.locator("[data-social-figures]").getByText("Donnée manquante").first().waitFor();
  await g.ctx.close();
});

await step("conformité : score non vérifiable, mode S.O.S. et dossier ZIP de la commission de sécurité", async () => {
  const g = await loginAs("demo.direction@altair.local");
  await g.page.waitForURL(BASE + "/");
  await g.page.goto(BASE + "/conformite");
  await g.page.locator("[data-testid=readiness]").first().getByText("Non vérifiable", { exact: true }).waitFor();
  await g.page.locator("[data-testid=sos-button]").click();
  await g.page.waitForURL(/\/conformite\/sos/);
  await g.page.locator("[data-testid=sos-inspectors] a", { hasText: "Commission de sécurité" }).click();
  await g.page.waitForURL(/\/conformite\/sos\/commission_securite\?e=/);
  await g.page.getByText("À documenter et à valider par un professionnel").first().waitFor();
  await shot(g.page, "69-sos-controle");
  const [dl] = await Promise.all([g.page.waitForEvent("download"), g.page.click("button:has-text('Télécharger le dossier (ZIP)')")]);
  assert.match(dl.suggestedFilename(), /^altair-dossier-controle-commission_securite-.*\.zip$/);
  const zip = await import("node:fs").then((fs) => dl.path().then((f) => fs.readFileSync(f)));
  assert.equal(zip.subarray(0, 2).toString(), "PK");
  assert.ok(zip.includes(Buffer.from("00-sommaire.pdf")), "sommaire présent");
  await g.ctx.close();
});

await step("masse salariale : prévu, réel, ratio et détail par jour", async () => {
  const g = await loginAs("demo.direction@altair.local");
  await g.page.waitForURL(BASE + "/");
  await g.page.goto(BASE + "/finance/masse-salariale?p=mois");
  await g.page.locator("[data-section=payroll-tracking]").waitFor();
  for (const k of ["payroll_planned_loaded", "payroll_actual_loaded", "payroll_variance", "payroll_projection", "labor_ratio_actual"]) await g.page.locator(`[data-figure=${k}]`).waitFor();
  await g.page.locator("[data-section=payroll-days]").waitFor();
  await g.page.getByText("Semaine prochaine").click();
  await g.page.waitForURL(/p=semaine-suivante/);
  await g.page.locator("[data-section=payroll-tracking]").waitFor();
  await shot(g.page, "masse-salariale");
  // Primes (FIN-PAYROLL-014) : ajout puis suppression avec motif.
  await g.page.locator("[data-section=payroll-bonuses]").waitFor();
  await g.page.selectOption("#pb-emp", { index: 1 });
  await g.page.fill("#pb-label", "Prime e2e");
  await g.page.fill("#pb-amount", "120");
  await g.page.click("button:has-text('Ajouter la prime')");
  await g.page.getByText("Prime ajoutée.").waitFor();
  const row = g.page.locator("[data-bonus='Prime e2e']");
  await row.waitFor();
  await row.locator("input[name=reason]").fill("Test e2e");
  g.page.once("dialog", (d) => d.accept());
  await row.locator("button:has-text('Supprimer')").click();
  await row.waitFor({ state: "detached" });
  await g.ctx.close();
});

await step("ventes détaillées : produits, grille jours × heures, services, tickets et fiche ticket", async () => {
  const g = await loginAs("demo.direction@altair.local");
  await g.page.waitForURL(BASE + "/");
  await g.page.goto(BASE + "/ventes/analyse");
  await g.page.selectOption("#d-e", { label: "Café Démo" });
  const from = new Date(Date.now() - 40 * 86400000).toISOString().slice(0, 10);
  await g.page.fill("#d-from", from);
  await g.page.click("form[aria-label='Filtres des ventes détaillées'] button[type=submit]");
  await g.page.locator("[data-section=products] [data-product='Formule midi']").waitFor();
  await g.page.locator("[data-section=heatmap] td[data-cell]").first().waitFor();
  await g.page.locator("[data-section=services]").getByText("Midi", { exact: true }).first().waitFor();
  await g.page.locator("[data-section=servers]").getByText("Lou", { exact: true }).first().waitFor();
  await shot(g.page, "73-ventes-detaillees");
  await g.page.click("[data-testid=link-servers]");
  await g.page.waitForURL(/\/ventes\/serveurs\?/);
  const lou = g.page.locator("[data-section=server-ranking] tr[data-server=lou]");
  await lou.getByText("Lou Essai", { exact: true }).first().waitFor();
  await lou.getByText("Automatique", { exact: true }).first().waitFor();
  await shot(g.page, "76-serveurs-productivite");
  await g.page.goBack();
  await g.page.locator("[data-section=servers]").waitFor();
  await g.page.selectOption("#d-service", { label: "Soir" });
  await g.page.click("form[aria-label='Filtres des ventes détaillées'] button[type=submit]");
  await g.page.waitForURL(/service=Soir/);
  assert.equal(await g.page.locator("[data-section=products] [data-product='Formule midi']").count(), 0, "filtre service appliqué");
  await g.page.locator("a", { hasText: "Tickets" }).first().click();
  await g.page.waitForURL(/\/ventes\/tickets\?/);
  await g.page.fill("#t-q", "DEMO-CAF");
  await g.page.click("form[aria-label='Filtres des ventes détaillées'] button[type=submit]");
  await g.page.locator("tr[data-ticket] a").first().click();
  await g.page.waitForURL(/\/ventes\/tickets\/detail\?/);
  await g.page.locator("[data-section=ticket-lines]").getByText("Plat du soir").waitFor();
  await shot(g.page, "74-fiche-ticket");
  await g.ctx.close();
});

await step("import automatique : export de caisse inconnu associé une fois, puis importé sans saisie", async () => {
  const g = await loginAs("demo.direction@altair.local");
  await g.page.waitForURL(BASE + "/");
  await g.page.goto(BASE + "/ventes");
  const fr = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10).split("-").reverse().join("/");
  const stamp = Date.now();
  const dir = mkdtempSync(path.join(tmpdir(), "altair-e2e-"));
  const f1 = path.join(dir, "caisse-j1.csv"), f2 = path.join(dir, "caisse-j2.csv");
  writeFileSync(f1, `Horodatage,N° addition,Libellé,Qté,Prix unitaire TTC,Taux TVA,Employé\n${fr(3)} 12:10,X${stamp}-1,Plat e2e,2,"14,50",10%,Lou\n`);
  writeFileSync(f2, `Horodatage,N° addition,Libellé,Qté,Prix unitaire TTC,Taux TVA,Employé\n${fr(2)} 20:15,X${stamp}-2,Plat e2e,1,"14,50",10%,Lou\n`);
  await g.page.setInputFiles("#file", f1);
  await g.page.click("text=Vérifier et importer");
  await g.page.locator("[data-testid=mapping-step]").waitFor();
  assert.equal(await g.page.inputValue("#map_reference"), "N° addition");
  assert.equal(await g.page.inputValue("#montant_mode"), "unit_price");
  await g.page.fill("#profile_name", "Caisse e2e");
  await shot(g.page, "75-import-association");
  await g.page.click("text=Convertir et importer");
  await g.page.getByText("1 ligne(s) importée(s) depuis caisse-j1.csv avec le profil « Caisse e2e »").waitFor();
  await g.page.setInputFiles("#file", f2);
  await g.page.click("text=Vérifier et importer");
  await g.page.getByText("1 ligne(s) importée(s) depuis caisse-j2.csv avec le profil « Caisse e2e »").waitFor();
  await g.page.reload();
  await g.page.locator("[data-profile='Caisse e2e']").waitFor();
  await g.ctx.close();
});

await step("DUERP : modèle restaurant, cotation, version publiée en PDF", async () => {
  const g = await loginAs("demo.direction@altair.local");
  await g.page.waitForURL(BASE + "/");
  await g.page.goto(BASE + "/conformite/duerp");
  await g.page.waitForLoadState("networkidle");
  await g.page.getByText("Modèle à valider par un professionnel").first().waitFor();
  await g.page.click("button:has-text('Charger le modèle restaurant')");
  // La carte « Démarrer » disparaît dès que la page se met à jour : on attend les unités chargées, pas le message.
  await g.page.locator("[data-unit='Cuisine']").waitFor();
  await g.page.reload();
  await g.page.waitForLoadState("networkidle");
  const risk = g.page.locator("[data-unit='Cuisine'] li[data-risk]").first();
  await risk.locator("summary", { hasText: "Évaluer ou modifier" }).click();
  await risk.locator("select[name=gravity]").selectOption("3");
  await risk.locator("select[name=probability]").selectOption("3");
  await risk.locator("button:has-text('Enregistrer')").click();
  await risk.getByText("Risque enregistré.").waitFor();
  await g.page.fill("#pub-note", "Création (e2e)");
  await g.page.click("button:has-text('Publier une nouvelle version')");
  await g.page.getByText("Version 1 publiée et figée.").waitFor();
  await g.page.reload();
  await g.page.locator("[data-unit='Cuisine']").getByText(/Priorité élevée \(3×3\)/).waitFor();
  await shot(g.page, "70-duerp");
  const [dl] = await Promise.all([g.page.waitForEvent("download"), g.page.locator("[data-testid=duerp-versions] a", { hasText: "PDF" }).first().click()]);
  assert.match(dl.suggestedFilename(), /^duerp-v1\.pdf$/);
  const pdf = await import("node:fs").then((fs) => dl.path().then((f) => fs.readFileSync(f)));
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  await g.ctx.close();
});

await step("affichages : licence et prix de la carte préremplis, PDF A3, tous les affichages en A4", async () => {
  const g = await loginAs("demo.direction@altair.local");
  await g.page.waitForURL(BASE + "/");
  await g.page.goto(BASE + "/conformite/affichages");
  await g.page.waitForLoadState("networkidle");
  await g.page.getByText("Modèles à valider par un professionnel").first().waitFor();
  // Prix tirés automatiquement des fiches techniques (fiche créée dans le scénario « menus »).
  await g.page.locator("li[data-posting=prix]").getByText(/Salade E2E \d+ : 11,00/).first().waitFor();
  const item = g.page.locator("li[data-posting=mediation]");
  await item.locator("summary").click();
  await item.locator("[name=v_mediateur]").fill("Médiateur (e2e)");
  await item.locator("[name=v_coordonnees]").fill("exemple.invalid");
  await item.locator("button:has-text('Enregistrer')").first().click();
  await item.getByText("Affiche enregistrée.").waitFor();
  await g.page.reload();
  await g.page.locator("li[data-posting=mediation]").getByText("Prête", { exact: true }).waitFor();
  await shot(g.page, "71-affichages");
  const [one] = await Promise.all([g.page.waitForEvent("download"), g.page.locator("li[data-posting=mediation] a", { hasText: "A3" }).click()]);
  assert.match(one.suggestedFilename(), /^affiche-mediation-A3\.pdf$/);
  const [all] = await Promise.all([g.page.waitForEvent("download"), g.page.locator("[data-testid=postings-download] a", { hasText: "Tout en A4" }).click()]);
  const pdf = await import("node:fs").then((fs) => all.path().then((f) => fs.readFileSync(f)));
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  const doc = await PDFDocument.load(pdf);
  assert.ok(doc.getPageCount() >= 20, `une affiche par page (${doc.getPageCount()})`);
  await g.ctx.close();
});

await step("lien contrôleur : création, consultation sans compte sur téléphone, ZIP, révocation", async () => {
  const g = await loginAs("demo.direction@altair.local");
  await g.page.waitForURL(BASE + "/");
  await g.page.goto(BASE + "/conformite/sos");
  await g.page.locator("[data-testid=sos-inspectors] a", { hasText: "Commission de sécurité" }).click();
  await g.page.waitForURL(/\/conformite\/sos\/commission_securite\?e=/);
  await g.page.waitForLoadState("networkidle");
  const card = g.page.locator("[data-testid=sos-share]");
  await card.locator("#sh-hours").selectOption("1");
  await card.locator("#sh-label").fill("Commission (e2e)");
  await card.locator("button:has-text('Créer le lien')").click();
  const link = await card.getByLabel("Lien à copier").inputValue();
  assert.match(link, /\/controle#jeton=[A-Za-z0-9_-]{43}$/);
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
  const p = await ctx.newPage();
  await p.goto(BASE + new URL(link).pathname + new URL(link).hash);
  await p.locator("[data-testid=share-view]").getByText("Dossier de contrôle : Commission de sécurité").waitFor();
  await shot(p, "72-lien-controleur");
  const [dl] = await Promise.all([p.waitForEvent("download"), p.click("button:has-text('Télécharger le dossier (ZIP)')")]);
  assert.match(dl.suggestedFilename(), /^dossier-controle-commission_securite-.*\.zip$/);
  await g.page.reload();
  await g.page.waitForLoadState("networkidle");
  const row = card.locator("li[data-share=actif]", { hasText: "Commission (e2e)" });
  await row.getByText(/2 consultations/).waitFor();
  g.page.once("dialog", (d) => d.accept());
  await row.locator("button:has-text('Révoquer')").click();
  await card.locator("li[data-share=revoque]", { hasText: "Commission (e2e)" }).waitFor();
  await p.reload();
  await p.getByText("Ce lien n'est plus valable").waitFor();
  await ctx.close();
  await g.ctx.close();
});

await step("planning : bandeau de coût par jour et semaine, ventes budgétées", async () => {
  const g = await loginAs("demo.direction@altair.local");
  await g.page.waitForURL(BASE + "/");
  await g.page.goto(BASE + "/planning");
  await g.page.waitForLoadState("networkidle");
  // v0.361 : le panneau heures, coûts et productivité s'ouvre EN BAS du planning (à côté de la grille, plus de fenêtre).
  await g.page.locator("[data-stats-toggle]").click();
  const strip = g.page.locator("[data-stats-dock]");
  await strip.waitFor();
  await g.page.locator("[data-planning-grid]").waitFor();
  await strip.getByText("Coût des shifts").waitFor();
  const first = strip.locator("input[data-budget-input]").first();
  await first.fill("1234");
  await first.press("Enter");
  await g.page.waitForFunction(() => { const i = document.querySelector("input[data-budget-input]"); return i && !i.disabled && i.value === "1234"; });
  await g.page.reload();
  await g.page.waitForLoadState("networkidle");
  await strip.waitFor(); // le panneau reste ouvert d'une page à l'autre
  await g.page.waitForFunction(() => document.querySelector("input[data-budget-input]")?.value === "1234");
  // Objectifs modifiables sur place.
  // v0.375 : cases d'objectifs dans la colonne de la semaine, enregistrées à la sortie du champ.
  await strip.locator("[data-goal=maxCostPct]").fill("25");
  await strip.locator("[data-goal=maxCostPct]").press("Enter");
  await g.page.waitForFunction(() => { const i = document.querySelector("[data-goal=maxCostPct]"); return i && !i.disabled && i.value === "25"; });
  await strip.locator("[data-goal=maxWeeklyCost]").fill("9000");
  await strip.locator("[data-goal=maxWeeklyCost]").press("Enter");
  await g.page.waitForFunction(() => { const i = document.querySelector("[data-goal=maxWeeklyCost]"); return i && !i.disabled && i.value === "9000"; });
  // Objectifs au mois : totaux du mois entier dans la colonne de gauche, cases du mois.
  await strip.locator("[data-period-set=mois]").click();
  await strip.locator("[data-period=mois]").waitFor();
  await strip.locator("[data-goal=maxMonthlyHours]").waitFor();
  await strip.locator("[data-period-set=semaine]").click();
  await strip.locator("[data-period=semaine]").waitFor();
  // Vue Réel.
  await strip.locator("[data-dock-mode=reel]").click();
  await strip.getByText("Heures travaillées").waitFor();
  await shot(g.page, "planning-bandeau");
  await g.ctx.close();
});

await step("service du jour sur téléphone : cahier de liaison avec photo, comptage de caisse, incident, section du rapport de fermeture", async () => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  const pick = () => pickBrasserie(p);
  await p.goto(BASE + "/service"); await pick();
  await p.getByRole("heading", { name: "Mon service" }).waitFor();
  await p.getByText("À faire pour vous").waitFor();
  await p.getByRole("link", { name: /Cahier de liaison/ }).first().click();
  await p.waitForURL(/\/service\/liaison/);
  await p.fill("#lb-body", "Livraison du boucher reportée à demain 8 h (e2e)");
  await p.selectOption("#lb-cat", "a_traiter");
  await p.setInputFiles('input[name="photo"]', { name: "bon.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGM4EWCAFTEMLQkAMKhSAe3LdZMAAAAASUVORK5CYII=", "base64") });
  await p.click("button:has-text('Ajouter au cahier')");
  await p.getByText("Message ajouté au cahier de liaison.").waitFor();
  await p.locator("li", { hasText: "Livraison du boucher reportée à demain 8 h (e2e)" }).locator('img[alt="Photo jointe au message"]').waitFor();
  await shot(p, "60-service-liaison-mobile");
  await p.goto(BASE + "/service/caisse"); await pick();
  await p.fill("#cw-amount", "12,50");
  await p.fill("#cw-label", "Pain du boulanger (e2e)");
  await p.click("button:has-text('Noter la sortie')");
  await p.getByText("Sortie notée : 12,50 €.", { exact: false }).waitFor();
  await p.getByText("Pain du boulanger (e2e)").waitFor();
  await p.getByLabel("Nombre de 50 €").fill("3");
  await p.getByLabel("Nombre de 50 c").fill("4");
  await p.getByText("Total compté : 152,00 €").waitFor();
  await p.click("button:has-text('Enregistrer le comptage')");
  await p.getByText("Comptage enregistré : 152,00 €.").waitFor();
  await p.getByText("Comptage de fermeture du jour").waitFor();
  await p.getByText("Clôture des caisses serveurs").waitFor();
  await p.click("summary:has-text('Saisir une caisse à la main')");
  await p.fill("#wc-waiter", "Nina (e2e)");
  await p.fill("#wc-groupe", "40");
  await p.fill("#wc-cb", "25,50");
  await p.click("button:has-text('Ajouter à la clôture')");
  await p.getByText("Caisse de Nina (e2e) notée : 65,50 €.", { exact: false }).waitFor();
  await p.locator("tr", { hasText: "Nina (e2e)" }).getByText("65,50", { exact: false }).first().waitFor();
  await p.locator("tfoot", { hasText: "Total clôture caisse" }).waitFor();
  const scrollW = await p.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(scrollW <= 392, `caisse : pas de défilement horizontal (${scrollW}px)`);
  await shot(p, "61-service-caisse-mobile");
  await p.goto(BASE + "/service/incidents"); await pick();
  await p.selectOption("#in-kind", "casse");
  await p.fill("#in-title", "Plateau de verres cassé en salle (e2e)");
  await p.fill("#in-act", "Zone nettoyée");
  await p.click("button:has-text('Enregistrer l')");
  await p.getByText("Incident enregistré", { exact: false }).waitFor();
  await p.locator("li", { hasText: "Plateau de verres cassé en salle (e2e)" }).getByPlaceholder(/Suite donnée/).fill("Verres recommandés");
  await p.locator("li", { hasText: "Plateau de verres cassé en salle (e2e)" }).getByRole("button", { name: "Clore l'incident" }).click();
  await p.locator("li", { hasText: "Plateau de verres cassé en salle (e2e)" }).getByText("Verres recommandés", { exact: false }).waitFor();
  await p.goto(BASE + "/rapports/fermeture");
  if (await p.locator("#f-e").count()) { await p.selectOption("#f-e", { label: "Brasserie Démo" }); await p.click("button:has-text('Afficher')"); await p.waitForURL(/e=/); }
  await p.getByText("Service : caisse et registres").first().waitFor();
  await p.getByText("Plateau de verres cassé en salle (e2e)").waitFor();
  const flashLink = p.getByRole("link", { name: "Aperçu du Flash" });
  const flashPath = await flashLink.getAttribute("href");
  assert.match(flashPath, /^\/rapports\/fermeture\/flash\?e=.+&jour=/);
  await flashLink.click();
  await p.waitForURL(BASE + flashPath);
  await p.getByRole("heading", { name: "Aperçu du Flash de fermeture" }).waitFor();
  const flashCash = p.locator('[data-flash-figure="service.cash_counted"]');
  await flashCash.getByText(/152,00/).waitFor();
  await flashCash.getByText("Source du chiffre", { exact: false }).click();
  await flashCash.getByText("Comptage de caisse (Service du jour)", { exact: true }).waitFor();
  assert.equal(await p.getByText("Plateau de verres cassé en salle (e2e)").count(), 0);
  const flashWidth = await p.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(flashWidth <= 392, `aperçu du Flash : pas de défilement horizontal (${flashWidth}px)`);
  await ctx.close();
});

await step("rôles : le propriétaire ajoute puis retire la banque au gérant", async () => {
  const g = await loginAs("demo.direction@altair.local");
  await g.page.waitForURL(BASE + "/");
  await g.page.goto(BASE + "/administration");
  await g.page.locator('[data-member="demo.gerant@altair.local"] [data-custom-access]').click();
  await g.page.waitForURL(/\/administration\/membres\//);
  await g.page.waitForLoadState("networkidle");
  const box = g.page.locator('[data-permission="bank.view"] input');
  assert.equal(await box.isChecked(), false);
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
  g.page.once("dialog", (d) => d.accept());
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

await step("tableau de bord groupe : établissements côte à côte, total, comparaison N-1, détail et résumé de la semaine non envoyé", async () => {
  const { ctx, page: p } = await loginAs("demo.direction@altair.local");
  await p.waitForURL(BASE + "/");
  await p.goto(BASE + "/groupe");
  const table = p.getByRole("table", { name: "Indicateurs par établissement" });
  await table.waitFor();
  assert.ok(await table.locator("tr[data-line=establishment]").count() >= 2, "au moins deux établissements");
  await table.locator("tr[data-line=total]").getByText("Ensemble du groupe").waitFor();
  await p.getByLabel("Comparer à").selectOption("n1");
  await p.getByRole("button", { name: "Appliquer" }).click();
  await p.waitForURL(/cmp=n1/);
  await p.getByText(/à la même période un an avant/).waitFor();
  await shot(p, "80-groupe");
  await p.getByRole("link", { name: "Programmer et voir le résumé" }).click();
  await p.waitForURL(/\/groupe\/resume/);
  await p.locator("[data-weekly-summary]").getByText(/Ensemble du groupe/).waitFor();
  const box = p.locator("[data-group-schedules]");
  await box.getByLabel("Fréquence").selectOption("weekly");
  await box.getByLabel("Jour (chaque semaine)").selectOption("3");
  await box.getByLabel("Heure").selectOption("08:30");
  await box.getByLabel("Autres adresses").fill("direction-e2e@altair.local");
  await box.getByRole("button", { name: "Programmer l'envoi" }).click();
  const row = box.locator("li[data-schedule]", { hasText: "chaque mercredi (semaine écoulée) à 08:30" });
  await row.waitFor();
  p.once("dialog", (d) => d.accept());
  await row.getByRole("button", { name: "Supprimer" }).click();
  await row.waitFor({ state: "detached" });
  await p.goto(BASE + "/groupe");
  await table.locator("tr[data-line=establishment] th a").first().click();
  await p.waitForURL(/\/\?e=/);
  await p.getByRole("heading", { name: "Centre de commande" }).waitFor();
  await ctx.close();
});

await step("compteurs de congés : tableau, détail, reprise et export", async () => {
  const { ctx, page: p } = await loginAs("demo.direction@altair.local");
  await p.waitForURL(BASE + "/");
  await p.goto(BASE + "/equipe/conges?c=tous");
  const table = p.locator("[data-leave-table]");
  await table.waitFor();
  const row = table.locator("tr[data-leave-row]").filter({ hasNotText: "Non concerné" }).first();
  await row.getByRole("link", { name: "Voir le détail" }).click();
  await p.locator("[data-leave-detail]").waitFor();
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

await step("application salarié : onglets, pointage par téléphone avec zone GPS, distance visible du responsable", async () => {
  const d = await loginAs("demo.direction@altair.local");
  const p = d.page;
  await p.waitForURL(BASE + "/");
  // La direction active le pointage par téléphone avec une zone de 150 m (coordonnées fictives).
  await p.goto(BASE + "/pointeuse/telephone");
  await p.locator("[data-phone-settings]").getByRole("checkbox", { name: /Autoriser le pointage depuis le téléphone/ }).check();
  await p.fill("#geo-lat", "48.856600");
  await p.fill("#geo-lng", "2.352200");
  await p.getByRole("button", { name: "Enregistrer" }).click();
  await p.getByText("Réglages enregistrés.").waitFor();
  // Le salarié créé plus haut, sur son téléphone, loin du restaurant.
  const ctx = await browser.newContext({ ...devices["iPhone 13"], locale: "fr-FR", permissions: ["geolocation"], geolocation: { latitude: 48.8666, longitude: 2.3522, accuracy: 15 } });
  const m = await ctx.newPage();
  await m.goto(BASE + "/login");
  await m.fill("#email", `${first.toLowerCase()}@exemple.test`);
  await m.fill("#password", "MotDePasseSalarie-2026");
  await m.click("button[type=submit]");
  await m.waitForURL(/\/mon-planning$/);
  // v0.271 : « Mes autres outils » ramène dans ALTAIR (pointage, service…) avec sa barre d'onglets.
  await m.goto(BASE + "/mon-planning/moi");
  await m.getByRole("link", { name: "Mes autres outils" }).waitFor();
  await m.goto(BASE + "/moi/pointer");
  const tabs = m.getByRole("navigation", { name: "Raccourcis" });
  for (const t of ["Planning", "Pointer", "Service", "Profil"]) await tabs.getByRole("link", { name: t, exact: true }).waitFor();
  assert.equal(await tabs.getByRole("link", { name: "Messages" }).count(), 0, "plus d'onglet Messages");
  await tabs.getByRole("link", { name: "Pointer", exact: true }).click();
  await m.waitForURL(/\/moi\/pointer$/);
  const spot = m.locator("[data-phone-spot]").first();
  await spot.getByText(/zone de 150 m/).waitFor();
  const button = spot.locator("[data-phone-punch] button").first();
  const kind = (await button.textContent())?.trim();
  await button.click();
  await spot.locator('[data-phone-result="error"]').getByText(/1,1 km de l'établissement/).waitFor();
  // Sur place : accepté.
  await ctx.setGeolocation({ latitude: 48.8567, longitude: 2.3523, accuracy: 12 });
  await spot.getByRole("button", { name: kind }).click();
  await spot.locator('[data-phone-result="ok"]').getByText(new RegExp(`« ${kind} » enregistrée`)).waitFor();
  await shot(m, "29c-salarie-pointage-telephone");
  await ctx.close();
  // Le responsable voit le pointage « Téléphone » et la distance, jamais la position.
  await p.goto(BASE + "/pointeuse");
  await p.getByText(/Téléphone · à 13 m/).first().waitFor();
  await d.ctx.close();
});

await step("centre de notifications : préférence, essai, historique, modèles", async () => {
  const g = await loginAs("demo.direction@altair.local");
  await g.page.waitForURL(BASE + "/");
  await g.page.goto(BASE + "/notifications/preferences");
  await g.page.waitForLoadState("networkidle");
  const box = g.page.getByLabel("Planning : SMS");
  assert.equal(await box.isChecked(), false);
  await box.check();
  await g.page.waitForLoadState("networkidle");
  await g.page.locator("#phone").fill("06 12 34 56 78");
  await g.page.locator("form:has(#phone) button[type=submit]").click();
  await g.page.getByText("Numéro enregistré : +33612345678.").waitFor();
  await g.page.locator("button:has-text(\"M'envoyer un essai\")").click();
  await g.page.getByText(/Essai envoyé : cloche/).waitFor();
  await g.page.reload();
  assert.equal(await g.page.getByLabel("Planning : SMS").isChecked(), true);
  await shot(g.page, "73-notifications-preferences");
  await g.page.goto(BASE + "/notifications/historique");
  await g.page.getByRole("cell", { name: "Notification d'essai" }).first().waitFor();
  await g.page.goto(BASE + "/notifications");
  await g.page.getByText("Notification d'essai").first().waitFor();
  await g.page.goto(BASE + "/notifications/modeles");
  await g.page.getByRole("heading", { name: "Modèles de notification" }).waitFor();
  await shot(g.page, "74-notifications-modeles");
  await g.ctx.close();
});

await step("pièces de l'établissement : liste prête, dépôt d'un PDF, échéance lue, visible dans Conformité", async () => {
  const g = await loginAs("demo.direction@altair.local");
  await g.page.waitForURL(BASE + "/");
  await g.page.goto(BASE + "/documents");
  await g.page.waitForLoadState("networkidle");
  if (await g.page.locator("[data-testid=pieces-choose]").isVisible()) {
    await g.page.locator("[data-testid=pieces-choose] button", { hasText: "Afficher" }).click();
    await g.page.waitForLoadState("networkidle");
  }
  const slot = g.page.locator("[data-testid=pieces] li[data-slot=extincteurs]");
  await slot.waitFor();
  const { StandardFonts } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage().drawText("Prochaine vérification avant le 15/06/2031", { x: 40, y: 700, font, size: 12 });
  const file = path.join(mkdtempSync(path.join(tmpdir(), "altair-pieces-")), "extincteurs.pdf");
  writeFileSync(file, await doc.save());
  await slot.locator("input[type=file]").setInputFiles(file);
  await slot.getByText(/échéance le 15\/06\/2031 \(lue dans le document, à vérifier\)/).waitFor();
  await shot(g.page, "73-pieces-etablissement");
  await g.page.reload();
  await g.page.locator("[data-testid=pieces] li[data-slot=extincteurs][data-state=fourni]").getByText("Échéance le 15/06/2031").waitFor();
  await g.page.goto(BASE + "/conformite");
  await g.page.locator("[data-testid=pieces-summary]").first().getByText(/Pièces de l'établissement : [1-9]\d* \/ \d+ fournies/).waitFor();
  await g.ctx.close();
});

await step("équipe : recrutement jusqu'à l'embauche, intégration, formations, entretiens, compétences ; flux entre sociétés ; accueil par fonction", async () => {
  const { ctx, page: p } = await loginAs("demo.direction@altair.local");
  await p.waitForURL(BASE + "/");
  await p.goto(BASE + "/equipe/recrutement");
  await p.getByRole("heading", { name: "Recrutement" }).waitFor();
  await p.getByLabel("Prénom").fill("Candide");
  await p.getByLabel("Nom", { exact: true }).fill("Essai");
  await p.getByRole("button", { name: "Ajouter", exact: true }).click();
  const row = p.locator("tr[data-candidate]", { hasText: "Candide Essai" });
  await row.waitFor();
  await row.getByText("Suivre").click();
  await row.getByLabel("Équipe").fill("Salle");
  await row.getByRole("button", { name: "Embaucher" }).click();
  await p.waitForURL(/\/equipe\/[0-9a-f-]{36}\?embauche=\d+/);
  await p.locator("[data-hired]").getByText(/Fiche salarié créée et parcours d'intégration démarré/).waitFor();
  await shot(p, "90-embauche");
  await p.goto(BASE + "/equipe/integration");
  await p.locator("[data-onboarding]", { hasText: "Candide Essai" }).first().waitFor();
  await shot(p, "91-integration");
  for (const [url, title] of [["/equipe/formations", "Formations"], ["/equipe/entretiens", "Entretiens"], ["/equipe/competences", "Compétences"], ["/groupe/flux", "Flux entre sociétés"]]) {
    await p.goto(BASE + url);
    await p.getByRole("heading", { name: title, exact: true }).waitFor();
    assert.ok(!(await p.content()).includes("Application error"), url);
  }
  await p.goto(BASE + "/tableau-de-bord");
  await p.locator("[data-preset=finance]").getByRole("button", { name: "Utiliser" }).click();
  await p.locator("[data-preset=finance]").getByRole("button", { name: "Appliqué" }).waitFor();
  await p.goto(BASE + "/");
  await p.locator("[data-dashboard-layout=finance]").waitFor();
  assert.ok(!(await p.locator('[data-tile="reservations"]').count()), "la fonction Finance masque les réservations");
  await shot(p, "92-accueil-finance");
  await p.goto(BASE + "/tableau-de-bord");
  await p.getByRole("button", { name: "Revenir à l'affichage par défaut" }).click();
  // Attendre l'enregistrement avant de quitter la page (sinon l'accueil peut encore lire l'ancienne disposition).
  await p.locator("[data-preset=finance]").getByRole("button", { name: "Utiliser" }).waitFor();
  await p.goto(BASE + "/");
  await p.locator("[data-dashboard-layout=direction]").waitFor();
  await ctx.close();
});

await step("registres, calendrier fiscal, qualité des plats et liste d'attente (v0.162)", async () => {
  const g = await loginAs("demo.direction@altair.local");
  await g.page.waitForURL(BASE + "/");
  await g.page.goto(BASE + "/conformite/registres?r=exercice_incendie");
  await g.page.fill("#r-p", "12");
  await g.page.fill("#r-d", "5");
  await g.page.getByRole("button", { name: "Enregistrer" }).click();
  await g.page.getByText(/Prochaine échéance : \d{2}\/\d{2}\/\d{4}/).waitFor();
  await g.page.locator("[data-testid=register-table] tbody tr").first().getByText("12 participant(s)").waitFor();
  await g.page.goto(BASE + "/conformite/registres?r=immobilisations");
  await g.page.locator("[data-testid=asset-totals]").waitFor();
  await g.page.goto(BASE + "/conformite/calendrier");
  await g.page.locator("[data-testid=retention]").waitFor();
  const ics = await g.page.request.get(BASE + "/conformite/calendrier/ics");
  assert.equal(ics.status(), 200);
  assert.ok((await ics.text()).startsWith("BEGIN:VCALENDAR"));
  await shot(g.page, "74-calendrier-fiscal");
  // Une fiche technique au moins (la démonstration de base peut ne pas en avoir à ce stade du parcours).
  const sql = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await sql.connect();
  try {
    await sql.query(`INSERT INTO recipes (organization_id, name, course, created_by)
      SELECT m.organization_id, 'Plat contrôle e2e', 'plat', u.id FROM users u JOIN memberships m ON m.user_id = u.id JOIN organizations o ON o.id = m.organization_id
      WHERE u.email = 'demo.direction@altair.local' AND o.is_demo ON CONFLICT DO NOTHING`);
  } finally { await sql.end(); }
  await g.page.goto(BASE + "/haccp/qualite");
  const dish = await g.page.locator("#q-r option").nth(1).getAttribute("value");
  await g.page.selectOption("#q-r", dish);
  await g.page.fill("#q-w", "300");
  await g.page.getByRole("button", { name: "Enregistrer le contrôle" }).click();
  await g.page.getByText(/ : (conforme|NON CONFORME) · /).waitFor();
  await g.page.locator("[data-testid=dish-stats]").waitFor();
  await g.page.goto(BASE + "/reservations/attente");
  await g.page.fill("#w-name", "Client Attente E2E");
  await g.page.fill("#w-phone", "0600000000");
  await g.page.getByRole("button", { name: "Inscrire", exact: true }).click();
  await g.page.locator("li[data-waitlist='Client Attente E2E']").waitFor();
  await shot(g.page, "75-liste-attente");
  await g.ctx.close();
});

await step("mobile : navigation repliable", async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL(BASE + "/");
  const scrollW = await p.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(scrollW <= 392, `défilement horizontal : ${scrollW}px`);
  await shot(p, "09-mobile");
  await ctx.close();
});

await step("téléphone 320 px : accueil Achats sans débordement, Affichage une famille de modèles à la fois (audit ACHATS-002, MKT-001)", async () => {
  const ctx = await browser.newContext({ viewport: { width: 320, height: 720 }, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AltairApp/commande" });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill("#email", "demo.direction@altair.local"); await p.fill("#password", PW); await p.click("button[type=submit]");
  await p.waitForURL((u) => !u.pathname.startsWith("/login"));
  await p.goto(BASE + "/achats/accueil");
  await p.locator("[data-purchasing-home]").waitFor();
  const w = await p.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(w <= 320, `accueil Achats : défilement horizontal ${w}px`);
  const tabs = p.locator('nav[aria-label="Module Achats"] a span');
  for (const el of await tabs.all()) assert.ok(await el.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), `libellé coupé : ${await el.textContent()}`);
  await shot(p, "09b-achats-320");
  await ctx.close();
  const m = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const q = await m.newPage();
  await q.goto(BASE + "/login");
  await q.fill("#email", "demo.direction@altair.local"); await q.fill("#password", PW); await q.click("button[type=submit]");
  await q.waitForURL((u) => !u.pathname.startsWith("/login"));
  await q.goto(BASE + "/affichage");
  await q.locator("[data-template-tabs]").waitFor();
  assert.equal(await q.locator('[data-template-thumb="brunch"]').isVisible(), true);
  assert.equal(await q.locator('[data-template-thumb="wifi"]').isVisible(), false, "une seule famille de modèles sur téléphone");
  await q.locator("[data-template-tabs]").getByRole("link", { name: "Infos pratiques" }).click();
  await q.waitForURL(/modeles=pratique/);
  await q.locator('[data-template-thumb="wifi"]').waitFor({ state: "visible" });
  await shot(q, "09c-affichage-telephone");
  await m.close();
});

await step("Mercuriales › Importer : fournisseur reconnu tout seul par le nom du fichier, même aperçu, tout décocher", async () => {
  const g = await loginAs("demo.direction@altair.local");
  await g.page.waitForURL((u) => !u.pathname.startsWith("/login"));
  await g.page.goto(BASE + "/achats/mercuriales");
  await g.page.locator("[data-mercuriale-import]").click();
  await g.page.waitForURL(/\/achats\/mercuriales\/importer/);
  assert.equal(await g.page.locator("#t-supplier").inputValue(), "");
  await g.page.setInputFiles("#t-file", { name: "tarifs grossiste fictif demo.csv", mimeType: "text/csv", buffer: Buffer.from("Désignation;Prix HT\nProduit import E2E;4,20\n") });
  await g.page.locator("[data-price-recognized]").getByText("Grossiste fictif").waitFor();
  await g.page.locator("[data-price-apply]").waitFor();
  await g.page.locator("[data-price-uncheck-all]").click();
  assert.equal(await g.page.locator("[data-price-apply]").isDisabled(), true, "rien de coché");
  await g.page.locator("[data-price-check-all]").getByRole("button", { name: "Tout cocher" }).click();
  assert.equal(await g.page.locator("[data-price-apply]").isDisabled(), false);
  await g.ctx.close();
});

await browser.close();
for (const r of results) console.log(r.join("  "));
const failed = results.filter((r) => r[0] === "✗").length;
console.log(`\n${results.length - failed}/${results.length} scénarios réussis`);
process.exit(failed ? 1 : 0);

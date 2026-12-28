import assert from "node:assert/strict";
import { acceptNextConfirm, BASE } from "../lib.mjs";

/** Parcours e2e › Achats et stocks : fournisseurs, factures, inventaires, commandes, fiches techniques, mercuriales. Lancé par tests/e2e/smoke.mjs. */
export default async function parcours({ step, shot, owner, state }) {
  let e2eSupplier = state.e2eSupplier;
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
    await p
      .getByText("100,00 €")
      .first()
      .waitFor()
      .catch(() => {});
    await shot(p, "09-saisie-facture");
    await p.click("button:has-text('Enregistrer la facture')");
    await p.waitForURL(/achats\/factures\/[0-9a-f-]{36}\?cree=1/);
    // 30,86 + 53,40 = 84,26 HT ; TVA 1,70 + 10,68 = 12,38 ; TTC 96,64
    await p.getByText("96,64 €").first().waitFor();
    await p.getByText("Échéance").waitFor();
    // Lu dans la case qui suit « Échéance » : la date du jour (création) peut aussi valoir 05/12/2026.
    assert.equal(
      (await p.locator("dt", { hasText: "Échéance" }).locator("xpath=following-sibling::dd[1]").innerText()).trim(),
      "05/12/2026",
      "échéance = date + 30 j",
    );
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
    await p
      .getByText(/enregistré/i)
      .first()
      .waitFor();
    await shot(p, "11-inventaire");
    acceptNextConfirm(p);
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
    await p.getByText(/Code-barres\s: 8, 12, 13 ou 14 chiffres/).waitFor();
    assert.equal(await p.inputValue("#p-name"), name, "la saisie reste après une erreur");
    assert.equal(await p.inputValue("#p-price"), "4,20");
    // Au téléphone, le message sort de derrière la barre du bas (appli Commande, tour 24).
    const size = p.viewportSize();
    await p.setViewportSize({ width: 390, height: 844 });
    await p.click("button:has-text('Créer le produit')");
    await p.waitForFunction(() => {
      const box = [...document.querySelectorAll("form [aria-live]")].find((e) => /Code-barres/.test(e.textContent));
      const bar = document.querySelector('[data-module-tabbar], nav[aria-label="Raccourcis"]');
      return !!box && !!bar && box.getBoundingClientRect().bottom <= bar.getBoundingClientRect().top;
    });
    await p.setViewportSize(size);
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
    acceptNextConfirm(p);
    await p.click("button:has-text('Supprimer ce brouillon')");
    await p.waitForURL(/\/stocks\/inventaires$/);
    await p.goto(BASE + "/recherche?q=" + ean);
    await p.locator('[data-search-group="produits"]').getByRole("link", { name }).waitFor();
  });

  await step(
    "commandes : bon de commande, réception partielle, facture préremplie, demande d'avoir soldée",
    async () => {
      const p = owner.page;
      await p.goto(BASE + "/achats/commandes/nouvelle");
      await p.selectOption("#o-sup", { label: e2eSupplier });
      await p.click("button:has-text('Continuer')");
      await p.waitForURL(/\/achats\/commandes\/[0-9a-f-]{36}$/);
      // CMD-371 : liste masquée, le produit ajouté restait invisible.
      const autre = p.locator("#e-add");
      if (await autre.count()) {
        await p.getByRole("button", { name: "Masquer les produits sans quantité" }).click();
        await p.getByText("Aucune quantité saisie pour l'instant.").waitFor();
        await autre.focus();
        await autre.locator("option").nth(1).waitFor({ state: "attached" });
        const ajoute = await autre.locator("option").nth(1).innerText();
        await autre.selectOption({ index: 1 });
        await p.getByRole("button", { name: "Ajouter", exact: true }).click();
        await p.getByLabel(`Quantité ${ajoute}`, { exact: true }).waitFor();
      }
      await p.fill('[aria-label="Quantité Tomates E2E"]', "3");
      await p.getByText("37,04 €").first().waitFor(); // 3 × 12,345 = 37,035 → 37,04
      await shot(p, "15-commande");
      await p.click("button:has-text('Valider la commande')");
      await p.getByText(/Commande BC-\d{4}-\d{4} validée/).waitFor();
      await p.reload();
      await p.getByText("Réceptionner la livraison").waitFor();
      // Bon de livraison photographié : lu sans clé d'IA (OCR local, simulé en CI), comparé à la commande, réception préremplie.
      await p.locator("[data-supplier-control]").getByText("Aucun bon de livraison lu pour cette commande.").waitFor();
      await p.setInputFiles("[data-delivery-note-form] [data-photo-choose] input", {
        name: "bl.png",
        mimeType: "image/png",
        buffer: Buffer.concat([
          // Signature PNG et bloc de fin : une image sans fin est refusée dès son choix (photo coupée).
          Buffer.from([
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
          ]),
          Buffer.from("ALTAIR-OCR:BON DE LIVRAISON N° BL-E2E\nTomates E2E 2 kg 12,345 24,69\nTotal HT 24,69", "utf8"),
        ]),
      });
      await p
        .getByText(/Bon de livraison lu/)
        .first()
        .waitFor();
      await p
        .locator("[data-supplier-control]")
        .getByText(/lu sur le serveur ALTAIR/)
        .waitFor();
      // La photo du bon se revoit sur place, sans quitter la page (Jonas, 25/12) : l'application des stores perdait le lien.
      await p.locator("[data-note-photos] [data-photo-open]").click();
      await p.locator("[data-photo-viewer][open]").waitFor();
      await p.locator("[data-photo-viewer] [aria-label='Fermer']").click();
      await p.locator("[data-photo-viewer][open]").waitFor({ state: "detached" });
      // v0.257 : on touche le produit, la fenêtre s'ouvre au centre (quantité, prix, commentaire, date limite, lot).
      await p.locator('[data-reception-line="Tomates E2E"]').click();
      const modal = p.locator("[data-reception-modal]");
      await modal.waitFor();
      await modal.locator('[aria-label="Quantité reçue Tomates E2E"]').fill("2");
      await modal.getByText(/en moins\s: ajouté à la demande d'avoir/).waitFor();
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
      await p
        .getByText(/Écart à la livraison\s: demande DA-\d{4}-\d{4} créée automatiquement \(12,35\s€ HT\)/)
        .waitFor();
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
      const crPng = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGM4EWCAFTEMLQkAMKhSAe3LdZMAAAAASUVORK5CYII=",
        "base64",
      );
      await p.setInputFiles("[data-credit-photo-form] [data-photo-choose] input", {
        name: "tomates.png",
        mimeType: "image/png",
        buffer: crPng,
      });
      await p.getByRole("button", { name: "Joindre la photo" }).click();
      await p.getByText("Photo ajoutée à la demande.").waitFor();
      const crImg = p.locator("[data-credit-photos] img").first();
      await crImg.waitFor();
      const crSrc = await crImg.getAttribute("src");
      // Lue par le navigateur (comme l'image affichée) : le contexte API de Playwright réutilisait une connexion keep-alive
      // déjà fermée par le serveur (ECONNRESET sur main, 06/12/2026) ; le navigateur rejoue seul une requête GET sur socket périmé.
      const crRes = await p.evaluate(async (src) => {
        const r = await fetch(src, { cache: "no-store" });
        return { status: r.status, type: r.headers.get("content-type") ?? "" };
      }, crSrc);
      assert.equal(crRes.status, 200);
      assert.match(crRes.type, /^image\//);
      await shot(p, "16b-demande-avoir-photo");
      // v0.648 : le restaurant note l'avoir sur la demande ; l'administration peut encore l'enregistrer comme pièce d'achat.
      await p.click("text=Ou l'enregistrer comme pièce d'achat");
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
    },
  );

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
    const copyOption = await p
      .locator('[aria-label="Ingrédient 1"] optgroup[label="Préparations"] option', { hasText: "(copie)" })
      .first()
      .getAttribute("value");
    await p.selectOption('[aria-label="Ingrédient 1"]', copyOption);
    await p.fill('[aria-label="Quantité 1"]', "1");
    await p.getByText("3,09 €").first().waitFor(); // 1 portion de la copie : 6,1725 / 2 = 3,08625
    await p.click("button:has-text('Enregistrer la fiche')");
    await p.waitForURL(/\/menus\/[0-9a-f-]{36}\?cree=1/);
    await p.getByText("préparation", { exact: true }).first().waitFor();
    await p.goto(BASE + "/menus");
    await p.getByText("Salade E2E").first().waitFor();
  });

  await step("tarifs : mercuriale CSV, hausse > 20 %, valorisation CUMP", async () => {
    const p = owner.page;
    // Seuil de hausse réglable (ADR-090) : 20 % pour l'organisation pendant ce parcours.
    await p.goto(BASE + "/achats/reglages?e=all");
    await p.fill("#pc-riseThresholdPct", "20");
    await p.click("button:has-text('Enregistrer les seuils')");
    await p.getByText("Seuils d'achat enregistrés").first().waitFor();
    await p.goto(BASE + "/fournisseurs");
    await p.getByRole("link", { name: e2eSupplier }).first().click();
    await p.click("text=Importer une mercuriale");
    await p.waitForURL(/\/fournisseurs\/[0-9a-f-]{36}\/tarifs$/);
    // Fichier choisi (ou déposé à la souris) : lu aussitôt, sans autre clic (v0.206).
    await p.setInputFiles("#t-file", {
      name: "mercuriale.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "Mercuriale E2E\nDésignation;Prix HT;Unité\nTomates E2E;15,90;kg\nCarottes nouvelles E2E;3,00;KG\n",
        "utf8",
      ),
    });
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
    {
      const u = new URL(p.url());
      u.searchParams.set("vue", "references");
      u.searchParams.set("q", "Tomates E2E");
      await p.goto(u.toString());
    }
    await p.locator("[data-mercuriale=references] button", { hasText: "Masquer" }).first().click();
    await p.locator("[data-offer-hidden]").first().waitFor();
    await p.locator("[data-mercuriale=references] button", { hasText: "Afficher" }).first().click();
    await p.locator("[data-mercuriale=references] button", { hasText: "Masquer" }).first().waitFor();
    // Retour au défaut du cahier des charges (champ vide = hériter).
    await p.goto(BASE + "/achats/reglages?e=all");
    await p.fill("#pc-riseThresholdPct", "");
    await p.click("button:has-text('Enregistrer les seuils')");
    await p.getByText("Seuils d'achat enregistrés").first().waitFor();
    await p.reload();
    await p
      .locator('[data-purchase-control="organisation"] [data-origin="riseThresholdPct"]')
      .getByText("(par défaut)")
      .waitFor();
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
  state.e2eSupplier = e2eSupplier;
}

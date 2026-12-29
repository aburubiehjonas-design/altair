import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { parseAmount, parseBankDate, parseStatement } from "@/lib/bank/statement";
import { D } from "@/lib/finance";
import {
  costRecipeGraph,
  createsCycle,
  grossQuantity,
  recipeDepth,
  type GraphRecipe,
} from "@/lib/finance/recipe-graph";
import { valueStock } from "@/lib/finance/valuation";
import { buildComposition } from "@/lib/haccp/composition";
import { compositionSegments, formatLotNumber, lotPrefix } from "@/lib/haccp/kitchen-labels";
import {
  deliveryCalendar,
  deliveryFor,
  forecastConsumption,
  itemNeed,
  nextPreparation,
  orderDayPlan,
  orderForDeliveryLabel,
  weekdayRevenue,
} from "@/lib/purchasing/order-day";
import {
  buildSupplierPackage,
  packageSchema,
  readSupplierPackage,
  type SupplierPackageData,
} from "@/lib/purchasing/supplier-package";
import { lireGs1 } from "@/lib/stock/gs1";
import { priceInStockUnit } from "@/lib/stock/invoice-line-pricing";
import { buildDpaeXml, dpaeXmlCheck, latin1Bytes, type DpaeXmlInput } from "@/lib/team/dpae-xml";
import { monthChecks, type CheckInput } from "@/lib/team/month-checks";
import { expectedFrom, readPayslip } from "@/lib/team/payslip-check";

/**
 * Fichiers lus ou écrits, et règles d'achat : ce que des erreurs glissées au hasard avaient montré sans essai (tour 166).
 * Valeurs calculées à la main, données fictives.
 */

describe("déclaration d'embauche : un champ faux donne une seule anomalie, la bonne", () => {
  const base: DpaeXmlInput = {
    employer: {
      siret: "12345678900007",
      legalName: "Exemple Café SAS",
      apeCode: "56.10A",
      urssafCode: "999",
      street: "1 rue de l'Exemple",
      postalCode: "75011",
      city: "Paris",
    },
    employee: {
      birthName: "Fictive",
      usualName: null,
      firstName: "Léa",
      gender: "F",
      nir: "2950369123456",
      birthDate: "1995-03-01",
      birthPlace: "Lyon",
      birthDepartment: "69",
    },
    contract: {
      nature: "CDI",
      startDate: "2026-12-14",
      hireTime: "09:30",
      endDate: null,
      healthServiceCode: "123",
      trialDays: 60,
    },
  };
  const controle = (over: {
    employer?: Partial<DpaeXmlInput["employer"]>;
    employee?: Partial<DpaeXmlInput["employee"]>;
    contract?: Partial<DpaeXmlInput["contract"]>;
  }) =>
    dpaeXmlCheck(
      {
        employer: { ...base.employer, ...over.employer },
        employee: { ...base.employee, ...over.employee },
        contract: { ...base.contract, ...over.contract },
      },
      "2026-12-10",
    ).map((a) => `${a.code} ${a.field}`);

  it("employeur", () => {
    expect(controle({})).toEqual([]);
    expect(controle({ employer: { siret: null } })).toEqual(["01 siret"]);
    expect(controle({ employer: { siret: "123" } })).toEqual(["01 siret"]);
    expect(controle({ employer: { urssafCode: null } })).toEqual(["02 urssafCode"]);
    expect(controle({ employer: { urssafCode: "99" } })).toEqual(["02 urssafCode"]);
    expect(controle({ employer: { legalName: "" } })).toEqual(["05 legalName"]);
    expect(controle({ employer: { street: "" } })).toEqual(["06 street"]);
    expect(controle({ employer: { city: "" } })).toEqual(["08 city"]);
  });
  it("salarié", () => {
    expect(controle({ employee: { birthName: "" } })).toEqual(["31 birthName"]);
    expect(controle({ employee: { firstName: "" } })).toEqual(["32 firstName"]);
    expect(controle({ employee: { gender: null } })).toEqual(["43 gender"]);
    expect(controle({ employee: { nir: "12" } })).toEqual(["38 nir"]);
    expect(controle({ employee: { birthDepartment: null } })).toEqual(["47 birthDepartment"]);
    expect(controle({ employee: { birthDepartment: "00" } })).toEqual(["47 birthDepartment"]);
    // Né le jour même : date refusée. Sans numéro de sécurité sociale, rien d'autre à comparer.
    expect(controle({ employee: { nir: null, birthDate: "2026-12-10" } })).toEqual(["33 birthDate"]);
    expect(controle({ employee: { nir: null, birthDate: "2026-12-09" } })).toEqual([]);
    expect(controle({ employee: { nir: null, birthDate: null } })).toEqual(["33 birthDate"]);
    expect(controle({ employee: { nir: null, birthDate: "1995-13-01" } })).toEqual(["33 birthDate"]);
  });
  it("mois de naissance du numéro : un autre mois est refusé, les mois 20 à 42 et 99 ne disent rien", () => {
    expect(controle({ employee: { nir: "2950469123456" } })).toEqual(["38 nir"]);
    for (const mois of ["20", "30", "42", "99"])
      expect(controle({ employee: { nir: `295${mois}69123456` } })).toEqual([]);
    expect(controle({ employee: { nir: "2954369123456" } })).toEqual(["38 nir"]);
  });
  it("contrat : un an avant et un an après tout juste, 0 à 999 jours d'essai", () => {
    const debut = (startDate: string) => controle({ contract: { startDate } });
    expect([debut("2025-12-10"), debut("2027-12-10")]).toEqual([[], []]);
    expect([debut("2025-12-09"), debut("2027-12-11"), debut("2026-12-45")]).toEqual([
      ["35 startDate"],
      ["35 startDate"],
      ["35 startDate"],
    ]);
    expect(controle({ contract: { hireTime: null } })).toEqual(["35 hireTime"]);
    expect(controle({ contract: { hireTime: "24:00" } })).toEqual(["35 hireTime"]);
    const essai = (trialDays: number | null) => controle({ contract: { trialDays } });
    expect([essai(null), essai(0), essai(999)]).toEqual([[], [], []]);
    expect([essai(-1), essai(1000)]).toEqual([["99 trialDays"], ["99 trialDays"]]);
  });
  it("textes coupés à 32 caractères, octets hors ISO-8859-1 refusés", () => {
    const x = structuredClone(base);
    x.employee.usualName = "U".repeat(40);
    x.employee.birthPlace = "V".repeat(40);
    const xml = buildDpaeXml(x, { test: true, today: "2026-12-10" });
    expect(xml).toContain(`UsualName.Text>${"U".repeat(32)}<`);
    expect(xml).toContain(`Town.Text>${"V".repeat(32)}<`);
    expect([...latin1Bytes("Aéÿ")]).toEqual([65, 233, 255]);
    expect(() => latin1Bytes("œ")).toThrow("hors ISO-8859-1");
  });
});

describe("paquet « Mes fournisseurs »", () => {
  const paquet = (): SupplierPackageData => ({
    format: "altair-fournisseurs",
    version: 1,
    exportedAt: "2026-12-28",
    suppliers: [
      {
        key: "s1",
        name: "Cave Exemple",
        siret: null,
        vatNumber: null,
        contactName: null,
        email: null,
        orderEmail: null,
        family: null,
        orderNote: null,
        phone: null,
        addressLine: null,
        postalCode: null,
        city: null,
        notes: null,
        paymentTermsDays: null,
        defaultCategory: "beverage",
        minOrderHt: null,
        minOrderQuantity: null,
        minOrderUnit: null,
        orderCutoff: null,
        leadTimeDays: null,
        deliveryDays: [],
        deliveryFeeMode: "none",
        deliveryFeeFixed: null,
        deliveryFeePercent: null,
        deliveryFeeTiers: null,
        paymentNoticeEnabled: false,
        logo: null,
      },
    ],
    items: [
      {
        key: "i1",
        name: "Vin rouge",
        unit: "bouteille",
        category: "beverage",
        family: "Vins",
        storageZone: null,
        packLabel: null,
        packSize: null,
        netQuantity: null,
        netUnit: null,
        vatRate: null,
        barcode: null,
        allergens: [],
        allergenTraces: [],
        openedShelfLifeDays: null,
        thawedShelfLifeDays: null,
        defaultSupplierKey: null,
        supplierRef: null,
      },
    ],
    offers: [
      {
        supplierKey: "s1",
        itemKey: "i1",
        supplierRef: null,
        label: null,
        priceHt: "8.5",
        contentQuantity: "6",
        contentUnit: "bouteille",
        priceDate: null,
        hidden: false,
        packLabel: null,
        orderPackSize: null,
      },
    ],
    families: [{ family: "Vins", position: 1, icon: null, image: null }],
  });
  const accepte = (liste: "suppliers" | "items" | "offers" | "families", champ: string, valeur: unknown) => {
    const p = paquet();
    Object.assign(p[liste][0]!, { [champ]: valeur });
    return packageSchema.safeParse(p).success;
  };
  it("chaque texte est accepté à sa longueur maximale, refusé un caractère plus loin", () => {
    const limites = [
      ["suppliers", { key: 20, defaultCategory: 40 }],
      ["items", { key: 20, category: 40, family: 80, packLabel: 60, defaultSupplierKey: 20, supplierRef: 60 }],
      ["offers", { supplierKey: 20, itemKey: 20, supplierRef: 60, label: 120, contentUnit: 20, packLabel: 60 }],
      ["families", { family: 80, icon: 60 }],
    ] as const;
    for (const [liste, champs] of limites)
      for (const [champ, max] of Object.entries(champs)) {
        expect([champ, accepte(liste, champ, "x".repeat(max))]).toEqual([champ, true]);
        expect([champ, accepte(liste, champ, "x".repeat(max + 1))]).toEqual([champ, false]);
      }
    expect(accepte("families", "family", "V")).toBe(true);
    expect(accepte("items", "key", "i")).toBe(true);
    expect([packageSchema.safeParse({ ...paquet(), exportedAt: "x".repeat(40) }).success]).toEqual([true]);
    expect([packageSchema.safeParse({ ...paquet(), exportedAt: "x".repeat(41) }).success]).toEqual([false]);
  });
  it("quatre décimales au plus, sept jours de livraison, trente allergènes de quarante lettres", () => {
    const decimales = [
      ["suppliers", ["minOrderHt", "minOrderQuantity", "deliveryFeeFixed", "deliveryFeePercent"]],
      ["items", ["packSize", "netQuantity"]],
      ["offers", ["contentQuantity", "orderPackSize"]],
    ] as const;
    for (const [liste, champs] of decimales)
      for (const champ of champs)
        expect([champ, accepte(liste, champ, "1.2345"), accepte(liste, champ, "1.23456")]).toEqual([
          champ,
          true,
          false,
        ]);
    const palier = (from: string, fee: string) => accepte("suppliers", "deliveryFeeTiers", [{ from, fee }]);
    expect([palier("1.2345", "2.3456"), palier("1.23456", "2"), palier("1", "2.34567")]).toEqual([true, false, false]);
    expect(accepte("suppliers", "deliveryDays", [1, 2, 3, 4, 5, 6, 7])).toBe(true);
    expect(accepte("suppliers", "deliveryDays", [1, 2, 3, 4, 5, 6, 7, 1])).toBe(false);
    for (const champ of ["allergens", "allergenTraces"]) {
      expect(accepte("items", champ, Array<string>(30).fill("a".repeat(40)))).toBe(true);
      expect(accepte("items", champ, Array<string>(31).fill("a"))).toBe(false);
      expect(accepte("items", champ, ["a".repeat(41)])).toBe(false);
    }
  });
  it("nombre de fiches : tout juste au plafond, puis une de trop", () => {
    const n = (liste: "suppliers" | "items" | "offers" | "families", combien: number) => {
      const p = paquet();
      return packageSchema.safeParse({ ...p, [liste]: Array<unknown>(combien).fill(p[liste][0]) }).success;
    };
    expect([n("suppliers", 1000), n("suppliers", 1001)]).toEqual([true, false]);
    expect([n("families", 200), n("families", 201)]).toEqual([true, false]);
    expect([n("items", 20_000), n("items", 20_001)]).toEqual([true, false]);
    expect([n("offers", 40_000), n("offers", 40_001)]).toEqual([true, false]);
  });
  it("pas de mercuriale vide ; un prix sans produit fait refuser le fichier entier", async () => {
    const fichiers = async (p: SupplierPackageData) =>
      Object.keys(unzipSync(await buildSupplierPackage(p, new Map()))).sort();
    expect(await fichiers(paquet())).toContain("mercuriale.xlsx");
    expect(await fichiers({ ...paquet(), offers: [] })).not.toContain("mercuriale.xlsx");
    const p = paquet();
    p.offers.push({ ...p.offers[0]!, itemKey: "inconnu" });
    const zip = zipSync({ "altair-fournisseurs.json": strToU8(JSON.stringify(p)) });
    expect(() => readSupplierPackage(zip)).toThrow("prix sans fournisseur ni produit");
  });
  it("40 Mo décompressés acceptés, pas un octet de plus ; un fichier de plus de 8 Mo n'est pas lu", () => {
    const vide = new Uint8Array(8_000_000);
    const cinq = { a: vide, b: vide, c: vide, d: vide, e: vide };
    const lire = (f: Record<string, Uint8Array>) => () => readSupplierPackage(zipSync(f));
    expect(lire(cinq)).toThrow("tel qu'ALTAIR l'a créé");
    expect(lire({ ...cinq, f: new Uint8Array(8_000_001) })).toThrow("tel qu'ALTAIR l'a créé");
    expect(lire({ ...cinq, f: new Uint8Array(1) })).toThrow("trop lourd une fois décompressé");
  });
});

describe("bulletin de paie relu", () => {
  const entete = "Bulletin de paie fictif du mois de novembre, établissement Exemple, salarié fictif numéro sept\n";
  const lu = (ligne: string) => readPayslip(entete + ligne).found;
  it("minutes, montants et lignes répétées", () => {
    expect(lu("Heures supplémentaires 17h50").heuresSup?.total).toBe("17.83");
    expect(lu("Heures supplémentaires 25,00").heuresSup?.total).toBe("25.00");
    expect(lu("Prime dimanche 50,00\nPrime majoration fériée 50,00").primes?.total).toBe("100.00");
    expect(lu("Heures supplémentaires 12,00\nMajoration heures sup 12,00").heuresSup?.total).toBe("12.00");
    expect(readPayslip("Acompte 100,00")).toEqual({ readable: false, found: {} });
  });
  it("beaucoup de nombres : les onze premiers et le dernier", () => {
    // 3 × 30 = 90 : le 30, en douzième place, n'est pas lu ; reste le premier nombre, entier.
    expect(lu("Avantage en nature repas 22 7 3 11 13 17 19 23 29 31 37 30 90").repas?.total).toBe("22.00");
    // 4,15 × 22 = 91,30 : le montant est le dernier nombre, toujours lu.
    expect(lu("Avantage en nature repas 4,15 22 3 11 13 17 19 23 29 31 37 41 91,30").repas?.total).toBe("22.00");
  });
  it("ligne lue sur 400 caractères, citée sur 160", () => {
    const longue = `Acompte 1 ${"y".repeat(389)} 5`; // le « 5 » est le 401e caractère
    expect(longue).toHaveLength(401);
    expect(lu(longue).acompte?.total).toBe("1.00");
    expect(lu(longue.replace("yy ", "y ")).acompte?.total).toBe("5.00");
    expect(lu(longue).acompte?.lines[0]).toHaveLength(160);
  });
  it("transport attendu : le résultat du calcul, sans la phrase du temps partiel", () => {
    expect(expectedFrom({ transport: "Navigo 90,80 € = 45,40 € · temps partiel, abonnement de 90,80 €" })).toEqual({
      transport: "45.40",
    });
  });
});

describe("relevé de banque", () => {
  it("montants et dates", () => {
    expect(["(12,30)", "12,30-", "1.234,56", "1,234.56", "+5"].map(parseAmount).map(Number)).toEqual([
      -12.3, -12.3, 1234.56, 1234.56, 5,
    ]);
    expect(parseBankDate("05/12/26")).toBe("2026-12-05");
    expect(parseBankDate("05/12/99")).toBe("2099-12-05");
    for (const d of ["31/02/2026", "2026-13-01", "00/12/2026"]) expect(() => parseBankDate(d)).toThrow("inexistante");
  });
  const csv = (lignes: string) => parseStatement("releve.csv", `Date;Libellé;Montant;Débit;Crédit\n${lignes}`);
  it("montant vide : le débit et le crédit prennent le relais ; libellé coupé à 300", () => {
    const r = csv(`01/12/2026;${"a".repeat(310)};;10,00;\n02/12/2026;Remise;;;25,50\n03/12/2026;Achat;-7,00;;`);
    expect(r.errors).toEqual([]);
    expect(r.rows.map((x) => [x.line, Number(x.amount), x.label.length])).toEqual([
      [2, -10, 300],
      [3, 25.5, 6],
      [4, -7, 5],
    ]);
  });
  it("deux lignes identiques gardent deux empreintes, les mêmes d'un import à l'autre", () => {
    const deux = "01/12/2026;Café;-3,00;;\n01/12/2026;Café;-3,00;;\n01/12/2026;Café;-3,00;;";
    const e = csv(deux).rows.map((x) => x.rowHash);
    expect(new Set(e).size).toBe(3);
    expect(csv(deux).rows.map((x) => x.rowHash)).toEqual(e);
    // Empreinte écrite en base : elle ne doit jamais changer, sinon tout relevé réimporté serait compté deux fois.
    expect(e).toMatchInlineSnapshot(`
      [
        "5c3287960db14c4e3e39426602e1b94e7e05ad27f9a7ee3d48d8983b02b54f9d",
        "e113ba73af4c74679a339b4566f41d42e845f2c7c7cb080da2207ddaeea79797",
        "875eb601f78afafed8960d4678ee1d6d2149ca1c824fe6494b1a3b2bac276483",
      ]
    `);
  });
  const ofx = (corps: string, solde = "") =>
    `<OFX><STMTRS><CURDEF>EUR<BANKTRANLIST><DTSTART>20261201<DTEND>20261231${corps}</BANKTRANLIST>${solde}</STMTRS></OFX>`;
  const op = (date: string, montant: string, id: string, nom: string) =>
    `<STMTTRN><DTPOSTED>${date}<TRNAMT>${montant}<FITID>${id}<NAME>${nom}</STMTTRN>`;
  it("solde donné par la banque : gardé seulement entre la dernière opération et la fin de la période", () => {
    const solde = (jour: string, montant = "500.00") =>
      parseStatement(
        "x",
        ofx(op("20261215", "-3.00", "A", "Café"), `<LEDGERBAL><BALAMT>${montant}<DTASOF>${jour}</LEDGERBAL>`),
      ).closing;
    expect(solde("20261215")?.date).toBe("2026-12-15");
    expect(solde("20261231")?.date).toBe("2026-12-31");
    expect([solde("20261214"), solde("20270101"), solde("20261215", ""), solde("")]).toEqual([null, null, null, null]);
  });
  it("même identifiant pour deux opérations différentes : deux empreintes ; pour la même : une seule", () => {
    const lignes = (b: string) => parseStatement("r.OFX", ofx(op("20261215", "-3.00", "A", "Café") + b)).rows;
    const [a, b] = lignes(op("20261216", "-4.00", "A", "Thé"));
    expect(a!.rowHash).not.toBe(b!.rowHash);
    expect(b!.rowHash).toBe(b!.altHash);
    const [c, d] = lignes(op("20261215", "-3.00", "A", "Café"));
    expect(c!.rowHash).toBe(d!.rowHash);
  });
  it("fichier OFX sans opération, ou de deux comptes : refusé à la ligne 1", () => {
    expect(parseStatement("a.ofx", "<OFX></OFX>").errors).toEqual([
      { line: 1, message: "Aucune opération trouvée dans le fichier OFX." },
    ]);
    const compte = (id: string, corps: string) =>
      `<STMTRS><CURDEF>EUR<ACCTID>${id}<BANKTRANLIST>${corps}</BANKTRANLIST></STMTRS>`;
    const une = op("20261215", "-3.00", "A", "Café");
    const deux = parseStatement("a.ofx", `<OFX>${compte("0001111", une)}${compte("0002222", une)}</OFX>`);
    expect(deux.errors.map((e) => [e.line, e.message.slice(0, 48)])).toEqual([
      [1, "Ce fichier mélange 2 comptes (…1111, …2222) : da"],
    ]);
    // Un second compte sans opération ne gêne pas.
    expect(parseStatement("a.ofx", `<OFX>${compte("0001111", une)}${compte("0002222", "")}</OFX>`).errors).toEqual([]);
  });
});

describe("étiquette GS1", () => {
  const ean = "0103017620422003";
  it("date illisible ignorée, lot collé à une date non cru", () => {
    expect(lireGs1("(01)03017620422003(17)261a05(10)L7")).toMatchObject({ dlc: null, lot: "L7" });
    expect(lireGs1("(01)03017620422003(17)261205(10)L7")).toMatchObject({ dlc: "2026-12-05", lot: "L7" });
    expect(lireGs1(`${ean}10L17261231`)).toMatchObject({ lot: null });
    expect(lireGs1(`${ean}10L7`)).toMatchObject({ lot: "L7" });
  });
});

describe("prix d'une ligne de facture ramené à l'unité de stock", () => {
  const prix = (over: Partial<Parameters<typeof priceInStockUnit>[0]>) =>
    priceInStockUnit({ label: "Riz", quantity: null, unit: "g", ...over }, { unit: "kg", packSize: null });
  it("sans quantité : prix unitaire converti, arrondi à six décimales ; zéro reste zéro", () => {
    expect(prix({ unitPriceHt: "0.0123456789" })).toEqual({ quantity: "0.001", unitPriceHt: "12.345679" });
    expect(prix({ unitPriceHt: "0" })).toEqual({ quantity: "0.001", unitPriceHt: "0" });
    expect(prix({ unitPriceHt: "-1" })).toMatchObject({ why: "quantité et prix illisibles" });
    expect(prix({ unitPriceHt: "" })).toMatchObject({ why: "quantité et prix illisibles" });
    expect(prix({ unitPriceHt: "10000000000" })).toMatchObject({ why: "quantité ou prix hors limites" });
  });
});

describe("fiches techniques", () => {
  const fiche = (id: string, sous: string[], over: Partial<GraphRecipe> = {}): GraphRecipe => ({
    id,
    portions: "1",
    yieldQuantity: null,
    yieldUnit: null,
    sellingPriceTtc: null,
    vatRate: "0.1",
    lines: sous.length
      ? sous.map((s) => ({ itemId: null, subRecipeId: s, quantity: "1", unit: "portion" }))
      : [{ itemId: "sel", subRecipeId: null, quantity: "1", unit: "kg" }],
    ...over,
  });
  it("perte de préparation : rien à zéro, moins de 1 % permis", () => {
    expect(grossQuantity("1.50", "0")).toBe("1.50");
    expect(grossQuantity("199", "0.5")).toBe("200");
    expect(() => grossQuantity("1", "-1")).toThrow("Perte");
    expect(() => grossQuantity("1", "100")).toThrow("Perte");
  });
  it("imbrication : la branche la plus longue, au-delà de cinq niveaux pas de coût, pour elle seule", () => {
    const chaine = [fiche("a", ["b"]), fiche("b", ["c"]), fiche("c", ["d"]), fiche("d", ["e"]), fiche("e", ["f"])];
    const toutes = [fiche("z", ["f", "a"]), ...chaine, fiche("f", [])];
    expect(recipeDepth(toutes, "z")).toBe(7);
    const r = costRecipeGraph(toutes, new Map([["sel", { unit: "kg", price: "2" }]]));
    expect(["z", "a", "b", "f"].map((id) => [id, r.get(id)!.tooDeep, r.get(id)!.totalCost?.toFixed() ?? null])).toEqual(
      [
        ["z", true, null],
        ["a", true, null],
        ["b", false, "2.00"],
        ["f", false, "2.00"],
      ],
    );
    expect(createsCycle(toutes, "e", "a")).toBe(true);
    expect(createsCycle(toutes, "a", "e")).toBe(false);
  });
  it("premier entré, premier sorti : deux lots du même jour restent dans leur ordre", () => {
    const lot = (unitPrice: string) => ({ date: "2026-12-05", quantity: "1", unitPrice });
    const v = valueStock("fifo", "1", { baseline: null, lots: [lot("10"), lot("20")], lastPrice: null });
    expect(v.value?.toFixed()).toBe("10.00");
  });
});

describe("étiquettes de cuisine", () => {
  it("numéro de lot", () => {
    expect(formatLotNumber("2026-12-05", 7)).toBe("L261205-07");
    expect(lotPrefix("2026-12-05")).toBe("L261205-");
  });
  it("ingrédients : du plus lourd au plus léger, à poids égal l'ordre de la fiche, puis ce qui ne se pèse pas", () => {
    const ligne = (itemId: string, quantity: string, unit: string) => ({ itemId, subRecipeId: null, quantity, unit });
    const lignes = [
      ligne("Œuf", "2", "pièce"),
      ligne("Sel", "10", "g"),
      ligne("Persil", "1", "pièce"),
      ligne("Riz", "1", "kg"),
      ligne("Eau", "1", "L"),
    ];
    const noms = lignes.map((l) => l.itemId);
    const liste = buildComposition(
      "r",
      new Map([["r", { id: "r", name: "Plat", allergens: [], lines: lignes }]]),
      new Map(noms.map((name) => [name, { name, allergens: [], verified: true }])),
    );
    expect(liste.map((x) => x.name)).toEqual(["Riz", "Eau", "Sel", "Œuf", "Persil"]);
  });
  it("seul l'allergène est en gras, les textes voisins de même graisse sont réunis", () => {
    expect(
      compositionSegments([
        { name: "Riz", allergens: [] },
        { name: "Eau", allergens: [] },
        { name: "Lait", allergens: ["lait"] },
      ]),
    ).toEqual([
      { text: "Riz, Eau, ", bold: false },
      { text: "Lait", bold: true },
    ]);
  });
});

describe("jours de commande et de livraison", () => {
  const rythme = (deliveryDays: number[], leadTimeDays: number | null = null, cutoff: string | null = null) => ({
    deliveryDays,
    leadTimeDays,
    cutoff,
  });
  it("commande récurrente du même jour : dans sept jours", () => {
    // 07/12/2026 : un lundi.
    expect(nextPreparation([1], "2026-12-07", "2026-12-07")).toBe("2026-12-14");
    expect(nextPreparation([1], "2026-12-06", "2026-12-07")).toBe("2026-12-07");
    expect(nextPreparation([], null, "2026-12-07")).toBeNull();
  });
  it("délai, jours de livraison et heure limite", () => {
    expect(deliveryFor("2026-12-07", rythme([2], 2))).toBe("2026-12-15");
    expect(orderDayPlan("2026-12-07", "12:00", rythme([2], 1, "11:00"))).toEqual({
      status: "heure_passee",
      delivery: "2026-12-15",
      nextDelivery: "2026-12-22",
      nextOrderDay: "2026-12-14",
      cutoff: "11:00",
    });
    // Mercredi, livré le mardi : rien à commander aujourd'hui, même après l'heure.
    expect(orderDayPlan("2026-12-09", "12:00", rythme([2], 1, "11:00")).status).toBe("pas_aujourdhui");
    const jours = (r: ReturnType<typeof rythme>) => deliveryCalendar("2026-12-07", "08:00", r);
    expect([jours(rythme([], null)).length, jours(rythme([], 7)).length, jours(rythme([], 9)).length]).toEqual([
      14, 14, 16,
    ]);
    expect(orderForDeliveryLabel(rythme([], null, "11:00"))).toBe("livre tous les jours, le lendemain");
    expect(orderForDeliveryLabel(rythme([1, 2, 3, 4, 5, 6, 7], 1))).toBe(
      "dim. pour lun. · lun. pour mar. · mar. pour mer. · mer. pour jeu. · jeu. pour ven. · ven. pour sam. · sam. pour dim.",
    );
  });
  it("besoin : une consommation de moins d'une unité compte", () => {
    const besoin = (consumption: string) =>
      itemNeed({
        consumption: new D(consumption),
        stock: null,
        incoming: new D(0),
        minStock: null,
        targetStock: null,
        packSize: null,
      });
    expect([besoin("0.5").units?.toString(), besoin("0.5").basis]).toEqual(["0.5", "prevision"]);
    expect([besoin("0").units, besoin("0").basis]).toEqual([null, "aucune"]);
  });
  it("chiffre d'affaires par jour de semaine et consommation prévue", () => {
    const vente = (date: string, amountHt: string) => ({ date, amountHt });
    // Trois lundis (moyenne 200), un seul dimanche : ouverture exceptionnelle, comptée pour 0.
    const m = weekdayRevenue([
      vente("2026-11-23", "100"),
      vente("2026-11-30", "200"),
      vente("2026-12-07", "300"),
      vente("2026-12-06", "900"),
    ]);
    expect([m.get(1)?.toString(), m.get(7)?.toString()]).toEqual(["200", "0"]);
    // 1 ÷ 600 × 200 = 0,33333… : quatre décimales. Le mardi, jamais vendu, compte pour 0.
    const prevu = (ca: string) =>
      forecastConsumption(new D(1), new D(ca), ["2026-12-14", "2026-12-15"], m, new Set())?.toString();
    expect(prevu("600")).toBe("0.3333");
    expect(prevu("0.5")).toBe("400");
    expect(prevu("0")).toBeUndefined();
  });
});

describe("contrôle de fin de mois", () => {
  const vide: CheckInput = {
    establishmentId: "e1",
    month: "2026-11",
    plannedOnly: [],
    pendingClock: 0,
    noShows: [],
    withoutContract: [],
    withoutHours: [],
    pendingAdvances: 0,
    sickness: [],
    entriesWithoutDpae: [],
    exits: [],
  };
  const sept = <T extends object>(suite: (i: number) => T) =>
    ["Ana", "Bob", "Cid", "Dan", "Eve", "Fay", "Gus"].map((name, i) => ({ id: `p${i}`, name, ...suite(i) }));
  const seul = (over: Partial<CheckInput>) => {
    const r = monthChecks({ ...vide, ...over });
    expect(r).toHaveLength(1);
    return r[0]!;
  };
  it("six noms au plus, le septième compté ; le lien ouvre le premier jour", () => {
    const jours = sept((i) => ({ days: [`2026-11-${20 - i}`, "2026-11-28"] }));
    const noms =
      "Ana (20/11, 28/11), Bob (19/11, 28/11), Cid (18/11, 28/11), Dan (17/11, 28/11), Eve (16/11, 28/11), Fay (15/11, 28/11) et 1 autre";
    for (const cle of ["incompleteClock", "absentClocked", "withoutBreak"] as const) {
      const c = seul({ [cle]: jours });
      expect([cle, c.detail.startsWith(`${noms} : `)]).toEqual([cle, true]);
      expect(c.href).toBe("/pointeuse/emargement?e=e1&d=2026-11-14");
    }
    expect(seul({ afterEnd: jours }).detail.startsWith(`${noms} : `)).toBe(true);
    expect(seul({ leaveOverCaps: sept(() => ({ overs: ["4 jours"] })) }).detail).toMatch(
      /^Ana : 4 jours ; Bob : 4 jours ; Cid : 4 jours ; Dan : 4 jours ; Eve : 4 jours ; Fay : 4 jours et 1 autre\. /,
    );
    const repos = { kind: "repos" as const, date: "2026-11-20", minutes: 600, limit: 660 };
    expect(seul({ legalOvers: sept(() => ({ overs: [repos] })) }).detail).toMatch(
      /^Ana : .* ; Fay : [^;]* ; et 1 autre\. /,
    );
    const habituel = { ...repos, kind: "partiel_habituel" as const };
    expect(seul({ legalOvers: sept(() => ({ overs: [habituel] })) }).detail).toMatch(
      /^Ana : .* ; Fay : [^;]* ; et 1 autre\. /,
    );
  });
  it("une seule personne : le lien et le bouton mènent à sa fiche", () => {
    const une = [{ id: "p0", name: "Ana" }];
    const deux = [...une, { id: "p1", name: "Bob" }];
    expect([seul({ idle: une }), seul({ idle: deux })].map((c) => [c.action, c.href])).toEqual([
      ["Fiche", "/equipe/p0"],
      ["Planning", "/planning?e=e1&vue=mois&mois=2026-11"],
    ]);
    expect([seul({ transportTwice: une }), seul({ transportTwice: deux })].map((c) => c.action)).toEqual([
      "Voir la fiche",
      "Équipe",
    ]);
  });
  it("extras et heures supplémentaires : rouge dès qu'une personne dépasse, même si une autre non", () => {
    const extras = (...days: number[]) =>
      seul({ extrasDays: days.map((d, i) => ({ id: `p${i}`, name: `N${i}`, days: d })) }).severity;
    expect([extras(60), extras(61), extras(50, 61)]).toEqual(["orange", "rouge", "rouge"]);
    const heures = (...hours: number[]) =>
      seul({ overtimeYear: hours.map((h, i) => ({ id: `p${i}`, name: `N${i}`, hours: h })) }).severity;
    expect([heures(360), heures(360.5), heures(300, 361)]).toEqual(["orange", "rouge", "rouge"]);
    expect(seul({ extrasDays: sept((i) => ({ days: 50 + i })) }).detail).toMatch(
      /^Gus 56 j, .*, Bob 51 j et 1 autre : /,
    );
    expect(seul({ overtimeYear: sept((i) => ({ hours: 300.5 + i })) }).detail).toMatch(
      /^Gus 306,5 h, .*, Bob 301,5 h et 1 autre depuis/,
    );
  });
  it("du plus grave au moins grave", () => {
    const r = monthChecks({
      ...vide,
      sickness: [{ name: "Ana", days: 1 }],
      pendingAdvances: 1,
      pendingClock: 1,
      idle: [{ id: "p", name: "Bob" }],
    });
    expect(r.map((c) => c.severity)).toEqual(["rouge", "orange", "orange", "bleu"]);
  });
});

import { describe, expect, it } from "vitest";
import {
  keywords,
  matchRecall,
  normalizeGtin,
  parseRecall,
  strengthOfTitle,
  type RecallProduct,
  recallWhy,
} from "@/lib/haccp/recalls";
import { normalizeLot } from "@/lib/haccp/lot-number";

const raw = {
  id: 24226,
  numero_fiche: "2026-12-0001",
  numero_version: 1,
  date_publication: "2026-12-01T15:51:28+00:00",
  categorie_produit: "alimentation",
  sous_categorie_produit: "plats préparés et snacks",
  marque_produit: "traiteur leclerc",
  modeles_ou_references: "pizza maroilles (200001328866)¤pizza montagnarde (2000001328941)",
  identification_produits: [
    "2000001328866$28/11/2026$date limite de consommation$2026-12-02$",
    "3250391631513$6 3130348$date limite de consommation$2026-12-04$",
  ],
  libelle: "pizza maroilles et pizza montagnarde",
  motif_rappel: "risque bactériologique",
  risques_encourus: "bacillus cereus",
  conduites_a_tenir_par_le_consommateur: "ne plus consommer|rapporter le produit au point de vente",
  lien_vers_la_fiche_rappel: "https://rappel.conso.gouv.fr/fiche-rappel/24226/interne",
  liens_vers_les_images: "https://rappel.conso.gouv.fr/image/a.jpg|https://x/b.jpg",
};

describe("RappelConso : lecture des fiches", () => {
  it("lit codes-barres, lots, liens et conduite à tenir", () => {
    const r = parseRecall(raw)!;
    expect(r.sourceId).toBe(24226);
    expect(r.gtins).toEqual(["02000001328866", "03250391631513"]);
    expect(r.lots).toContain("28112026");
    expect(r.lots).toContain("63130348");
    expect(r.consumerActions).toBe("ne plus consommer · rapporter le produit au point de vente");
    expect(r.imageUrl).toBe("https://rappel.conso.gouv.fr/image/a.jpg");
  });
  it("écarte les fiches hors alimentation ou incomplètes", () => {
    expect(parseRecall({ ...raw, categorie_produit: "maison-habitat" })).toBeNull();
    expect(parseRecall({ ...raw, id: null })).toBeNull();
    expect(parseRecall({ ...raw, date_publication: "n'importe quoi" })).toBeNull();
    expect(parseRecall({ ...raw, libelle: null, modeles_ou_references: null })).toBeNull();
  });
  it("refuse un lien non https", () => {
    expect(parseRecall({ ...raw, lien_vers_la_fiche_rappel: "javascript:alert(1)" })!.ficheUrl).toBeNull();
  });
  it("normalise GTIN et lots", () => {
    expect(normalizeGtin("3 250391 631513")).toBe("03250391631513");
    expect(normalizeGtin("123")).toBeNull();
    expect(normalizeLot(" l-24 ")).toBe("L24");
    expect(normalizeLot("ab")).toBeNull();
    expect([...keywords("Pizzas Montagnardes au fromage")]).toEqual(["pizza", "montagnarde", "fromage"]);
  });
  it("C01-129 : « œufs » et « bœuf » se comparent, même marque sur l'étiquette", () => {
    expect([...keywords("Œufs plein air, bœuf haché")]).toEqual(["oeuf", "plein", "boeuf", "hache"]);
    const m = matchRecall({ gtins: [], lots: [], brand: "Ferme Fictive", label: "OEUFS FRAIS", references: null }, [
      { kind: "etiquette", id: "1", name: "Œufs", brand: "Ferme Fictive" },
    ]);
    expect(m?.strength).toBe("a_verifier");
  });
});

describe("RappelConso : croisement avec les produits", () => {
  const r = parseRecall(raw)!;
  it("même code-barres et même lot : concerné", () => {
    const p: RecallProduct[] = [
      { kind: "etiquette", id: "1", name: "Ravioles", barcode: "3250391631513", lot: "6 3130348" },
    ];
    expect(matchRecall(r, p)?.strength).toBe("certain");
  });
  it("même code-barres, autre lot : probable", () => {
    const p: RecallProduct[] = [
      { kind: "produit", id: "1", name: "Ravioles", barcode: "3250391631513", lot: "999999" },
    ];
    expect(matchRecall(r, p)?.strength).toBe("probable");
  });
  it("même marque et un mot du nom sur une étiquette : à vérifier", () => {
    const p: RecallProduct[] = [{ kind: "etiquette", id: "2", name: "Pizza montagnarde", brand: "Traiteur Leclerc" }];
    const m = matchRecall(r, p)!;
    expect(m.strength).toBe("a_verifier");
    expect(m.reasons[0]).toMatch(/même marque/);
  });
  it("rien en commun : aucune alerte", () => {
    expect(
      matchRecall(r, [{ kind: "etiquette", id: "3", name: "Pizza montagnarde", brand: "Autre marque" }]),
    ).toBeNull();
    expect(matchRecall(r, [{ kind: "produit", id: "4", name: "Beurre", barcode: "3017620422003" }])).toBeNull();
  });
});

describe("RappelConso : force relue dans le titre de l'action (bandeau v0.385)", () => {
  it("distingue concerné, probablement concerné et à vérifier", () => {
    expect(strengthOfTitle("Rappel produit (concerné) : Comté")).toBe("certain");
    expect(strengthOfTitle("Rappel produit (probablement concerné) : Comté")).toBe("probable");
    expect(strengthOfTitle("Rappel produit (à vérifier) : Yaourt")).toBe("a_verifier");
  });
});

describe("RappelConso : « tous les lots » (fiche réelle du 12/12/2026)", () => {
  it("n'en fait pas un numéro de lot : même code-barres = concerné", () => {
    const r = parseRecall({
      ...raw,
      id: 24389,
      identification_produits: ["4335619209497$tous les lots$non concerné$$", "4335619209480$Tous lots$non concerné$$"],
    })!;
    expect(r.lots).toEqual([]);
    const m = matchRecall(r, [{ kind: "produit", id: "p1", name: "Tortilla", barcode: "4335619209497" }]);
    expect(m?.strength).toBe("certain");
  });
});

describe("RappelConso : pourquoi ce rappel vous concerne (C01-362)", () => {
  const why = "Concerné : lot L-4512 identique.";
  it("ne garde que la raison, que la fiche donne ou non un motif", () => {
    expect(recallWhy(`${why} Motif : listeria. Risque : listériose. À faire : vérifier le stock.`)).toBe(why);
    expect(recallWhy(`${why} Risque : listériose. À faire : vérifier le stock.`)).toBe(why);
    expect(recallWhy(`${why} À faire : vérifier le stock. Fiche officielle : https://exemple.fr/1`)).toBe(why);
    expect(recallWhy(why)).toBe(why);
  });
});

describe("RappelConso : code du carton et code de l'unité (C01-384)", () => {
  const unite = "3760001234565",
    carton = "13760001234562";
  const fiche = (code: string) => parseRecall({ ...raw, id: 9, identification_produits: [`${code}$L2401$$$`] })!;
  const produit = (barcode: string, lot?: string) => [
    { kind: "produit" as const, id: "p", name: "Comté", barcode, lot },
  ];
  it("se reconnaissent dans les deux sens, et la raison le dit", () => {
    const m = matchRecall(fiche(unite), produit(carton));
    expect(m?.strength).toBe("probable");
    expect(m?.reasons[0]).toMatch(/carton ou de l'unité 13760001234562/);
    expect(matchRecall(fiche(carton), produit(unite, "L2401"))?.strength).toBe("certain");
  });
  it("un autre produit ou un poids variable (9) ne se confondent pas", () => {
    expect(matchRecall(fiche(unite), produit("13017620422000"))).toBeNull();
    expect(matchRecall(fiche(unite), produit("93760001234568"))).toBeNull();
  });
});

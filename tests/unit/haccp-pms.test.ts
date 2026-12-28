import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPms, type PmsInput } from "@/lib/haccp/pms";
import { pmsFingerprint, pmsLisible } from "@/lib/services/haccp/haccp-pms";

const empty: PmsInput = {
  establishment: {
    name: "Brasserie Test",
    company: null,
    addressLine: null,
    postalCode: null,
    city: null,
    siret: null,
    apeCode: null,
  },
  activity: null,
  profile: null,
  equipment: [],
  cleaning: [],
  checklists: [],
  coolingMethods: [],
  shelfLife: { recipes: [], items: [] },
  suppliers: [],
  pest: null,
  lab: null,
  records: [{ label: "Relevés de température", total: 0, nonConform: 0 }],
  corrective: { total: 0, open: 0 },
  today: "2026-12-13",
};
const full: PmsInput = {
  ...empty,
  establishment: {
    name: "Brasserie Test",
    company: "Test SAS",
    addressLine: "1 rue de l'Exemple",
    postalCode: "75001",
    city: "Paris",
    siret: "12345678900011",
    apeCode: "56.10A",
  },
  activity: { onSite: true, takeaway: false, delivery: null, seatingCapacity: 40 },
  profile: {
    responsibleName: "Chef de cuisine",
    waterSource: "reseau_public",
    waterNote: null,
    wasteNote: "Poubelles à pédale, collecte chaque soir.",
  },
  equipment: [
    {
      name: "Frigo 1",
      kind: "refrigerateur",
      location: "Cuisine",
      tempTracked: true,
      tempMin: "0",
      tempMax: "4",
      readingsPerDay: 2,
      serviceEveryMonths: 12,
      servicePartner: "Froid Express",
      sensor: true,
    },
    {
      name: "Friteuse",
      kind: "friteuse",
      location: null,
      tempTracked: false,
      tempMin: null,
      tempMax: null,
      readingsPerDay: 1,
      serviceEveryMonths: null,
      servicePartner: null,
      sensor: false,
    },
  ],
  cleaning: [
    {
      zone: "Cuisine",
      tasks: [{ name: "Plans de travail", frequency: "service", method: "Dégraissant désinfectant, 5 min, rinçage" }],
    },
  ],
  coolingMethods: [{ name: "Cellule", method: "cellule", targetTemp: "10", maxMinutes: 120, maxQuantityKg: "5.00" }],
  shelfLife: {
    recipes: [{ name: "Sauce tomate", days: 3, storageNote: "0 à 3 °C" }],
    items: [{ name: "Crème", days: 2 }],
  },
  suppliers: [{ name: "Primeur Exemple", siret: null, family: "Fruits et légumes" }],
  pest: { provider: "Nuisibles Exemple", certibiocide: "CB-1", visitsPerYear: 4, endsOn: "2027-06-30" },
  lab: { provider: "Labo Exemple", visitsPerYear: 2, endsOn: null },
  records: [{ label: "Relevés de température", total: 60, nonConform: 1 }],
};

describe("plan de maîtrise sanitaire (v0.390)", () => {
  it("établissement sans réglage : chaque manque est signalé avec le lien pour le régler, jamais une valeur inventée", () => {
    const p = buildPms(empty);
    const all = JSON.stringify(p.sections);
    expect(all).toContain("Donnée manquante");
    expect(p.todo.map((t) => t.href)).toEqual(
      expect.arrayContaining([
        "/haccp/equipements",
        "/haccp/nettoyage",
        "/haccp/nuisibles",
        "/haccp/pms#reglages",
        "/haccp/receptions",
      ]),
    );
    expect(p.counts.manquant).toBeGreaterThan(0);
    // Aucun lien vers un module masqué (Conformité).
    expect(all).not.toContain("/conformite");
  });

  it("C01-179 : sans fiche technique ni refroidissement, le plan se valide ; il reste à confirmer, avec le lien", () => {
    const p = buildPms({
      ...full,
      coolingMethods: [],
      shelfLife: { recipes: [], items: [] },
      suppliers: [],
      receptionSuppliers: ["Primeur Exemple"],
    });
    expect(p.counts.manquant).toBe(0);
    expect(p.todo).toEqual([]);
    const links = p.sections.flatMap((s) => s.blocks).flatMap((b) => (b.kind === "verify" && b.href ? [b.href] : []));
    expect(links).toEqual(["/haccp/refroidissement", "/haccp/etiquettes/conservation"]);
    expect(JSON.stringify(p.sections)).toContain("Primeur Exemple");
  });

  it("C01-179 : une cellule de refroidissement sans méthode reste une donnée manquante", () => {
    const cellule = { ...full.equipment[0]!, name: "Cellule", kind: "cellule" };
    const p = buildPms({ ...full, coolingMethods: [], equipment: [...full.equipment, cellule] });
    expect(p.todo.map((t) => t.href)).toContain("/haccp/refroidissement");
  });

  it("C01-179 : ni une nouvelle fiche sans durée ni une livraison ne font revalider le plan", () => {
    const r = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ name: `Plat ${i}`, days: null, storageNote: null }));
    const print = (n: number, noted: string[]) =>
      pmsFingerprint(
        buildPms({ ...full, shelfLife: { recipes: r(n), items: [] }, receptionSuppliers: noted }).sections,
      );
    expect(print(1, [])).toBe(print(9, ["Primeur Exemple", "Marée Exemple"]));
  });

  it("C11-166 : ranger les fournisseurs à l'écran ne touche pas l'empreinte d'un plan déjà validé", () => {
    const noms = ["Metro", "Zoé Primeur", "metro 2", "Épicerie"];
    const p = buildPms({ ...full, suppliers: noms.map((name) => ({ name, siret: null, family: null })) });
    const avant = pmsFingerprint(p.sections);
    const lus = pmsLisible(p.sections)
      .flatMap((s) => s.blocks)
      .flatMap((b) => (b.kind === "table" && b.columns[0] === "Fournisseur" ? b.rows.map((r) => r[0]) : []));
    expect(lus).toEqual(["Épicerie", "Metro", "metro 2", "Zoé Primeur"]);
    expect(pmsFingerprint(p.sections)).toBe(avant);
    expect(pmsFingerprint(pmsLisible(p.sections))).not.toBe(avant);
    // L'ordre lu dans la base, celui des plans déjà validés, ne change pas.
    expect(readFileSync("src/lib/services/haccp/haccp-pms.ts", "utf8")).toContain(".orderBy(asc(SU.name)),");
  });

  it("C01-180 : « Autre (préciser) » sans précision est un manque ; avec, le plan écrit la précision", () => {
    const eau = (waterNote: string | null) =>
      buildPms({ ...full, profile: { ...full.profile!, waterSource: "autre", waterNote } });
    expect(eau(null).todo.map((t) => t.href)).toEqual(["/haccp/pms#reglages"]);
    expect(JSON.stringify(eau(null).sections)).not.toContain("(préciser)");
    expect(JSON.stringify(eau("Citerne livrée").sections)).toContain("Eau : Citerne livrée.");
    expect(eau("Citerne livrée").todo).toEqual([]);
  });

  it("établissement réglé : les réglages sont repris, les textes types restent « à valider »", () => {
    const p = buildPms(full);
    const all = JSON.stringify(p.sections);
    expect(all).toContain("Frigo 1 (Cuisine)");
    expect(all).toContain("0 à 4 °C");
    expect(all).toContain("sonde connectée");
    expect(all).toContain("Plans de travail");
    expect(all).toContain("J+3");
    expect(all).toContain("Nuisibles Exemple");
    expect(all).toContain("Réseau public");
    expect(p.sections.find((s) => s.id === "plan-haccp")!.status).toBe("a_valider");
    // Friteuse présente : l'étape friture figure avec la limite de 25 % de composés polaires.
    expect(all).toContain("Composés polaires 25 %");
    expect(p.sections.find((s) => s.id === "presentation")!.status).toBe("renseigne");
    // Seul manque restant : le SIRET d'un fournisseur s'affiche « Donnée manquante » dans le tableau, sans bloquer la section.
    expect(p.todo).toEqual([]);
  });

  it("une obligation citée nomme toujours son texte ; sinon la phrase est « à valider »", () => {
    const p = buildPms(full);
    const verify = p.sections
      .flatMap((s) => s.blocks)
      .filter((b) => b.kind === "verify")
      .map((b) => (b as { text: string }).text);
    expect(verify.some((t) => t.includes("arrêté du 12 février 2024"))).toBe(true);
    const texts = p.sections
      .flatMap((s) => s.blocks)
      .filter((b) => b.kind === "text")
      .map((b) => (b as { text: string }).text);
    for (const t of texts) if (/obligatoire|oblige/i.test(t)) expect(t).toMatch(/règlement|arrêté|décret/);
  });

  it("contrat nuisibles échu et actions correctives ouvertes : à compléter", () => {
    const p = buildPms({ ...full, pest: { ...full.pest!, endsOn: "2026-01-01" }, corrective: { total: 3, open: 2 } });
    expect(p.todo.map((t) => t.href)).toEqual(
      expect.arrayContaining(["/haccp/nuisibles", "/haccp/actions-correctives"]),
    );
  });

  it("C01-118 : une action corrective ouverte ne rend pas le plan incomplet et ne demande pas de revalider", () => {
    const calme = buildPms(full);
    const p = buildPms({ ...full, corrective: { total: 3, open: 2 } });
    expect(p.counts).toEqual(calme.counts);
    expect(p.todo.map((t) => t.href)).toEqual(["/haccp/actions-correctives"]);
    expect(p.todo[0]!.text).toBe("2 actions correctives encore à traiter.");
    expect(pmsFingerprint(p.sections)).toBe(pmsFingerprint(calme.sections));
  });

  it("C01-119 : contrat de laboratoire terminé, le plan le dit", () => {
    const p = buildPms({ ...full, lab: { provider: "Labo Fictif", visitsPerYear: 4, endsOn: "2026-01-01" } });
    const s = p.sections.find((x) => x.id === "enregistrements")!;
    expect(JSON.stringify(s.blocks)).toContain("(Labo Fictif) terminé le 01/01/2026");
    expect(JSON.stringify(s.blocks)).not.toContain("contrat jusqu'au");
  });
});

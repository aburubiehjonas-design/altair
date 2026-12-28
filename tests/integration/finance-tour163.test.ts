/** Audit 360°, chantier 19, tour 163 : hausses « en un an », part d'une charge, TVA par taux, commissions (C19-430 à C19-434), et ce qu'un tableau ne sépare pas (C19-435 à C19-441, tours 164 à 166). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { importSalesFile } from "@/lib/services/finance/sales";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. Ventes : 200 € HT par jour en 2025, 400 € en 2026, moitié à 10 %, moitié à 20 %.
// Chaque mois : loyer 600 € en 2025 et 900 € en 2026, énergie 300 €, frais bancaires 60 €.
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let T: Awaited<ReturnType<typeof makeTenant>>;
const poser = async (q: string) => {
  const b = (await repondre(T.ctx, q, vue, null, new Date("2026-11-11T11:00:00Z"))).blocs[0]!;
  return { ...b, texte: b.texte.replace(/[\u202f\u00a0]/g, " ") };
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Tour163");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour163 SAS" })).id;
  const establishmentId = (await createEstablishment(T.ctx, { companyId, name: "Le Café" })).id;
  const lignes: string[] = [];
  for (let t = Date.UTC(2025, 0, 1); t <= Date.UTC(2026, 10, 10); t += 86_400_000) {
    const jour = new Date(t).toISOString().slice(0, 10);
    const [a, b] = jour < "2026" ? ["110,00", "120,00"] : ["220,00", "240,00"];
    lignes.push(`${jour};A-${jour};Cuisine;${a};10;;4;CB`, `${jour};B-${jour};Vins;${b};20;;0;CB`);
  }
  const r = await importSalesFile(T.ctx, {
    establishmentId,
    fileName: "ventes.csv",
    today: "2026-11-11",
    content: ["date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement", ...lignes].join("\n"),
  });
  expect(r.ok).toBe(true);
  for (let i = 0; i < 23; i++) {
    const de = new Date(Date.UTC(2025, i, 1)).toISOString().slice(0, 10);
    const a = new Date(Date.UTC(2025, i + 1, 0)).toISOString().slice(0, 10);
    for (const [category, label, montant] of [
      ["rent", "Loyer", i < 12 ? "600.00" : "900.00"],
      ["energy", "Électricité", "300.00"],
      ["bank_fees", "Frais bancaires", "60.00"],
    ] as const)
      await createExpense(T.ctx, {
        establishmentId,
        periodStart: de,
        periodEnd: a,
        dataStatus: "real_unvalidated",
        category,
        label,
        amountHt: montant,
        vatRate: "0",
      });
  }
}, 60_000);
afterAll(async () => {
  await pool.end();
});

describe("« En un an » compare à l'année dernière (C19-430)", () => {
  it.each(["Mon CA a-t-il doublé en un an ?", "De combien mon CA a augmenté en un an"])("%s", async (q) => {
    expect((await poser(q)).texte).toContain("+100,0 % par rapport à l'année 2025");
  });
  it("le loyer aussi, avec son évolution", async () => {
    const b = await poser("De combien mon loyer a augmenté en un an ?");
    expect(b.texte).toContain("pour l'année 2025");
    expect(b.points?.[0]).toContain("+50,0 % par rapport à l'année 2025");
  });
});

describe("La part d'une charge (C19-431)", () => {
  it.each(["Part de l'énergie dans mes charges en octobre", "L'énergie représente combien de mes charges en octobre"])(
    "%s",
    async (q) => {
      // 300 € sur 1 260 €.
      expect((await poser(q)).texte).toContain("C'est 23,8 % de vos charges.");
    },
  );
  it("face au CA, rien ne change", async () => {
    // 900 € sur 31 jours à 400 €.
    expect((await poser("Quel pourcentage de mon CA part en loyer en octobre")).texte).toContain("7,3 % du CA HT");
  });
});

it.each(["TVA par taux en octobre", "Ventilation de la TVA en octobre"])(
  "%s : chaque taux est dit (C19-432)",
  async (q) => {
    const { texte } = await poser(q);
    expect(texte).toContain("1 860,00 € de TVA");
    expect(texte).toContain("20 % : 1 240,00 €");
    expect(texte).toContain("10 % : 620,00 €");
    expect(texte).not.toContain("pas compris");
  },
);

it.each(["Commissions moyennes par mois", "Commissions carte moyennes par mois", "Commissions en moyenne par mois"])(
  "%s (C19-433)",
  async (q) => {
    expect((await poser(q)).texte).toMatch(/^60,00 € HT par mois en moyenne/);
  },
);

it("« Coût du personnel par heure travaillée » : l'heure, et non la masse salariale (C19-434)", async () => {
  expect((await poser("Coût du personnel par heure travaillée")).titre).toBe("Coût d'une heure de travail");
});

describe("Un tableau par semaine ou par mois dit ce qu'il ne sépare pas (C19-435)", () => {
  it.each([
    ["Combien je gagne en moyenne par semaine en terrasse ?", "terrasse"],
    ["Mes charges moyennes par semaine en terrasse", "terrasse"],
    ["Combien je dépense en moyenne chaque semaine le midi", "midi"],
    ["Couverts mois par mois en terrasse", "terrasse"],
  ])("%s", async (q, mot) => {
    const b = await poser(q);
    expect(b.titre).toMatch(/, (?:mois par mois|semaine par semaine)$/);
    expect(b.texte).toContain(`je ne sais pas isoler « ${mot} »`);
  });
  it.each(["Énergie mois par mois", "Bénéfice moyen par semaine"])("%s : rien à signaler", async (q) => {
    expect((await poser(q)).texte).not.toContain("isoler");
  });
});

describe("Le résultat net est après impôt (C19-437)", () => {
  it.each(["Résultat net en octobre", "Mon bénéfice net du mois dernier"])("%s", async (q) => {
    const b = await poser(q);
    expect(b.titre).toBe("Bénéfice après impôt estimé");
    expect(b.texte).toContain("11 140,00 € de bénéfice estimé");
  });
  it("« et en septembre ? » garde la question", async () => {
    const jour = new Date("2026-11-11T11:00:00Z");
    const un = await repondre(T.ctx, "Résultat net en octobre", vue, null, jour);
    const deux = await repondre(T.ctx, "et en septembre ?", vue, un.contexte, jour);
    expect(deux.blocs[0]!.titre).toBe("Bénéfice après impôt estimé");
  });
  it.each(["Résultat net par mois", "Bénéfice après impôt par mois"])("%s : le tableau dit avant impôt", async (q) => {
    const b = await poser(q);
    expect(b.titre).toBe("Résultat estimé, mois par mois");
    expect(b.texte).toContain("Avant impôt");
  });
});

describe("Des tournures mal lues (C19-438, C19-439)", () => {
  it.each(["Factures en retard de paiement", "Retards de paiement fournisseurs"])("%s : à payer", async (q) => {
    expect((await poser(q)).sujet).toBe("a_payer");
  });
  it.each([
    ["Entrées d'argent en octobre", "tresorerie"],
    ["Encaissements bancaires en octobre", "tresorerie"],
    ["Offerts en octobre", "caisse"],
    ["Mon ratio matière plus personnel en octobre", "prime_cost"],
  ])("%s", async (q, sujet) => {
    expect((await poser(q)).sujet).toBe(sujet);
  });
  it("« Écart de stock » n'est pas un stock sous son minimum", async () => {
    expect((await poser("Écart de stock en octobre")).titre).toBe("Écart d'inventaire");
  });
});

describe("Un tableau de ventes dit l'endroit qu'il ne sépare pas (C19-440)", () => {
  it.each([
    ["Chiffre d'affaires par mois en livraison", "livraison"],
    ["Mes ventes par semaine au bar", "bar"],
    ["Ventes par jour à emporter", "à emporter"],
  ])("%s", async (q, endroit) => {
    const b = await poser(q);
    expect(b.texte).toContain(`je ne sais pas isoler « ${endroit} »`);
    expect(b.certitude).toBe("partielle");
  });
  it("sans endroit, rien à dire", async () => {
    expect((await poser("Mes ventes par semaine")).texte).not.toContain("isoler");
  });
});

it("« rentré dans la caisse » : les ventes, et non la banque (C19-441)", async () => {
  expect((await poser("Combien d'argent est rentré dans la caisse en octobre")).sujet).toBe("ca");
  expect((await poser("Combien d'argent est rentré en octobre")).sujet).toBe("tresorerie");
});

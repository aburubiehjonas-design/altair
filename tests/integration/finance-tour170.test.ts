/** Audit 360°, chantier 19, tour 170 : les encaissements par mois et par jour, « Mixte », les ventes jour par jour (C19-446 à C19-448). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { type Reponse } from "@/lib/ialtair/reponse";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile } from "@/lib/services/finance/sales";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. Chaque jour de 2025 : 110 € en carte et 40 € en espèces ; en 2026 : 220 € et 80 €, plus 500 € « Mixte »
// le 1er de chaque mois. Aujourd'hui : le 11 novembre 2026, ventes reçues jusqu'au 10.
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let T: Awaited<ReturnType<typeof makeTenant>>;
/** Pose les questions l'une après l'autre et rend la dernière réponse. */
const poser = async (...questions: string[]) => {
  let r: Reponse | null = null;
  for (const q of questions) r = await repondre(T.ctx, q, vue, r?.contexte ?? null, new Date("2026-11-11T11:00:00Z"));
  const propre = (t: string) => t.replace(/[\u202f\u00a0]/g, " ");
  const b = r!.blocs[0]!;
  return {
    ...b,
    texte: propre(b.texte),
    notes: propre((b.aSavoir ?? []).join(" ")),
    lignes: (b.tableau?.lignes ?? []).map((l) => l.map((c) => propre(String(c)))),
    blocs: r!.blocs.length,
  };
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Tour170");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour170 SAS" })).id;
  const establishmentId = (await createEstablishment(T.ctx, { companyId, name: "Le Café" })).id;
  const lignes: string[] = [];
  for (let t = Date.UTC(2025, 0, 1); t <= Date.UTC(2026, 10, 10); t += 86_400_000) {
    const jour = new Date(t).toISOString().slice(0, 10);
    const recent = jour >= "2026";
    lignes.push(
      `${jour};A-${jour};Cuisine;${recent ? "220,00;10;200,00" : "110,00;10;100,00"};4;CB`,
      `${jour};B-${jour};Cuisine;${recent ? "80,00;10;72,73" : "40,00;10;36,36"};2;Espèces`,
    );
    if (recent && jour.endsWith("-01")) lignes.push(`${jour};C-${jour};Cuisine;500,00;10;454,55;8;Mixte`);
  }
  const r = await importSalesFile(T.ctx, {
    establishmentId,
    fileName: "ventes.csv",
    today: "2026-11-11",
    content: ["date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement", ...lignes].join("\n"),
  });
  expect(r.ok).toBe(true);
}, 60_000);
afterAll(async () => {
  await pool.end();
});

describe("Un moyen de paiement, mois par mois (C19-446)", () => {
  it.each([
    "Espèces par mois en 2025",
    "Encaissements par mois en espèces en 2025",
    "Part des espèces mois par mois en 2025",
  ])("%s", async (q) => {
    const b = await poser(q);
    expect(b.titre).toBe("Encaissements en espèces, mois par mois");
    // 365 jours × 40 € ÷ 12 ; 40 € sur 150 € encaissés.
    expect(b.texte).toContain("1 216,67 € TTC en espèces par mois en moyenne, sur 12 mois finis, soit 26,67 %");
    expect(b.lignes).toHaveLength(12);
    expect(b.lignes[1]).toEqual([expect.stringContaining("évrier 2025"), "1 120,00 €", "26,67 %"]);
    expect(b.certitude).toBe("sure");
    expect(b.blocs).toBe(1);
  });
  it("le mois en cours est montré, mais pas compté ; « Mixte » est dit", async () => {
    const b = await poser("Espèces par mois cette année");
    expect(b.lignes.at(-1)![0]).toContain("(incomplet)");
    expect(b.notes).toContain("notés « Mixte »");
    expect(b.notes).toContain("n'est pas compté");
    expect(b.certitude).toBe("partielle");
  });
  it("les questions s'enchaînent", async () => {
    const carte = await poser("Espèces par mois", "et la carte ?");
    expect(carte.titre).toBe("Encaissements en carte bancaire, mois par mois");
    const avant = await poser("Espèces par mois", "et la carte ?", "et l'an dernier ?");
    // 365 jours × 110 € ÷ 12.
    expect(avant.texte).toContain("3 345,83 € TTC en carte bancaire par mois en moyenne");
    const retour = await poser("Moyens de paiement par mois", "et l'an dernier ?", "et les espèces ?");
    expect(retour.texte).toContain("1 216,67 € TTC en espèces");
  });
  it("un seul mois demandé : son montant", async () => {
    const b = await poser("Espèces par mois", "et en octobre ?");
    expect(b.texte).toContain("2 480,00 € TTC en espèces");
  });
  it("jamais zéro pour un moyen jamais vu", async () => {
    const b = await poser("Titres restaurant par mois");
    expect(b.texte).toContain("Aucun encaissement en titre restaurant n'est connu");
    expect(b.certitude).toBe("absente");
  });
  it("« espèces en moyenne par jour » : une moyenne, seule", async () => {
    const b = await poser("Combien d'espèces en moyenne par jour en octobre");
    expect(b.texte).toBe("80,00 € TTC en espèces par jour en moyenne, sur 31 jours de vente (2 480,00 € au total).");
    expect(b.blocs).toBe(1);
  });
  it.each(["Encaissements par mois", "Mes encaissements mensuels", "Encaissements moyens par mois"])(
    "%s",
    async (q) => {
      expect((await poser(q)).titre).toBe("Ventes par mois");
    },
  );
});

describe("« Mixte » n'est pas un moyen de paiement (C19-447)", () => {
  it("le premier vrai moyen est nommé, et le reste est dit", async () => {
    // Le 1er octobre : 500 € « Mixte », 220 € en carte, 80 € en espèces.
    const b = await poser("Moyens de paiement du 1er octobre 2026");
    expect(b.texte).toBe("Moyen le plus utilisé : CB, 220,00 € TTC (27,50 %).");
    expect(b.notes).toContain("500,00 € sont notés « Mixte »");
    expect(b.certitude).toBe("partielle");
  });
});

describe("Les ventes, jour par jour (C19-448)", () => {
  it.each([
    ["CA par jour en octobre", 31],
    ["Encaissements d'octobre par jour", 31],
    ["CA de chaque jour de la semaine dernière", 7],
    ["Ventes par jour de la semaine dernière", 7],
  ])("%s", async (q, jours) => {
    const b = await poser(q);
    expect(b.titre).toBe("Ventes jour par jour");
    expect(b.texte).toContain(`${jours} jours de vente`);
  });
  it("« par jour de la semaine » : toujours du lundi au dimanche", async () => {
    expect((await poser("Ventes par jour de la semaine")).titre).toBe("Ventes par jour de la semaine");
  });
  it("« combien je vends par jour en moyenne » : des euros, et non des couverts", async () => {
    const b = await poser("Combien je vends par jour en moyenne");
    expect(b.sujet).toBe("ca");
    expect(b.texte).toContain("en moyenne par jour de vente");
  });
});

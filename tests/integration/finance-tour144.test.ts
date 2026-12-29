/**
 * Audit 360°, chantier 19, tours 142 à 144 : le chiffre d'affaires année par année (C19-388) et la date de clôture des comptes
 * (C19-389), demandés à IA.LTAIR.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile } from "@/lib/services/finance/sales";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
let T: Awaited<ReturnType<typeof makeTenant>>;
const poser = async (q: string, jour = "2026-12-24", avant: Contexte | null = null) => {
  const r = await repondre(T.ctx, q, vue, avant, new Date(`${jour}T11:00:00Z`));
  const b = r.blocs[0]!;
  return { ...b, texte: plat(b.texte), lignes: b.tableau?.lignes.map((l) => l.map(plat)), contexte: r.contexte };
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Tour144");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour144 SAS" })).id;
  const est = (await createEstablishment(T.ctx, { companyId, name: "Le Café" })).id;
  // Montants HT, TVA à 10 %. Ouverture le 10 mai 2024 ; 100 € par mois en 2025, 110 € en 2026, dernière vente le 10 décembre 2026.
  const lignes = ["date;reference;categorie;montant_ttc;taux_tva;couverts;mode_paiement"];
  const mois = (an: number, m: number, jour: number, ht: number) =>
    lignes.push(
      `${an}-${String(m).padStart(2, "0")}-${String(jour).padStart(2, "0")};T${an}-${m}-${jour};Plats;${(ht * 11) / 10}.00;10;1;CB`,
    );
  for (let m = 5; m <= 12; m++) mois(2024, m, 10, 50);
  for (let m = 1; m <= 12; m++) mois(2025, m, 10, 100);
  mois(2025, 12, 28, 40);
  for (let m = 1; m <= 12; m++) mois(2026, m, 10, 110);
  const imp = await importSalesFile(T.ctx, {
    establishmentId: est,
    fileName: "ventes.csv",
    content: lignes.join("\n"),
    today: "2026-12-24",
  });
  expect(imp).toMatchObject({ ok: true });
});
afterAll(() => pool.end());

describe("ventes année par année (C19-388)", () => {
  it.each([
    "mon CA par an",
    "évolution de mon CA sur 3 ans",
    "mon CA des 3 dernières années",
    "comparer 2024, 2025 et 2026",
    "évolution sur 3 ans",
  ])("%s : une ligne par année, comparée aux mêmes dates", async (q) => {
    const b = await poser(q);
    expect(b.titre).toBe("Ventes par année");
    // 12 × 110 = 1 320 € face aux 1 200 € de 2025 jusqu'au 10 décembre : la vente du 28 n'entre pas dans la comparaison.
    expect(b.texte).toBe("2026, jusqu'au 10/12/2026 : 1 320,00 € HT. C'est +10 %, comparé aux mêmes dates de 2025.");
    expect(b.lignes).toEqual([
      ["2024, depuis le 10/05/2024", "400,00 €"],
      ["2025", "1 240,00 €"],
      ["2026, jusqu'au 10/12/2026", "1 320,00 €"],
    ]);
  });
  it("une année commencée en cours de route n'est jamais comparée", async () => {
    expect((await poser("mon CA par an", "2025-06-15")).texte).not.toContain("%");
  });
  it("puis « et par mois » montre les mois, et non le seul mois en cours", async () => {
    const un = await poser("mon CA par an");
    const deux = await poser("et par mois", "2026-12-24", un.contexte);
    expect(deux.titre).toBe("Ventes mois par mois");
    expect(deux.lignes!.length).toBeGreaterThan(11);
  });
  it("« mon CA de l'année » garde sa réponse", async () => {
    expect((await poser("mon CA de l'année")).titre).toBe("Chiffre d'affaires");
  });
});

describe("date de clôture des comptes (C19-389)", () => {
  it.each(["quand se termine mon exercice", "quelle est ma date de clôture comptable"])("%s", async (q) => {
    const b = await poser(q);
    expect(b.titre).toBe("Clôture des comptes");
    expect(b.texte).toContain("Réglages › Mes restaurants, sur la société : « Exercice et impôt »");
  });
});

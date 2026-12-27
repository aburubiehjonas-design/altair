/**
 * Audit 360°, chantier 19, tours 136 à 138 : factures à payer sans montant lu dans Pennylane, questions d'argent posées à
 * IA.LTAIR (C19-372 à C19-378).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { direPremiers } from "@/lib/ialtair/rang";
import type { Bloc, Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { unreadPayables } from "@/lib/services/finance/payables";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement ; Pennylane simulé.
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
const SANS_MONTANT = "1 facture sans montant lu dans Pennylane : non comptée, le total à payer est plus élevé.";
const EN_PARTIE = "1 facture payée en partie, reste inconnu : comptée en entier.";
let T: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const poser = async (q: string, avant: Contexte | null = null) => {
  const r = await repondre(T.ctx, q, vue, avant, new Date("2026-11-30T11:00:00Z"));
  return { ...r.blocs[0]!, texte: plat(r.blocs[0]!.texte), contexte: r.contexte };
};

beforeAll(async () => {
  vi.stubEnv("ALTAIR_PENNYLANE_TRANSPORT", "mock");
  await resetTestDatabase();
  T = await makeTenant("Tour138");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour138 SAS" })).id;
  est = (await createEstablishment(T.ctx, { companyId, name: "Le Café" })).id;
  await savePennylaneToken(T.ctx, est, "pl_test_0123456789abcdefWXYZ");
  const R = schema.pennylaneRecords;
  await db.delete(R).where(and(eq(R.establishmentId, est), eq(R.kind, "supplier_invoice")));
  const facture = (id: string, paymentStatus: string, amount: string | null, remaining: string | null, raw = {}) => ({
    organizationId: T.org.id,
    establishmentId: est,
    kind: "supplier_invoice" as const,
    externalId: id,
    thirdParty: `Fournisseur ${id}`,
    number: id,
    date: "2026-11-20",
    dueDate: "2026-12-10",
    paymentStatus,
    amount,
    remaining,
    raw,
  });
  await db
    .insert(R)
    .values([
      facture("f1", "unpaid", "100", "100"),
      facture("f2", "unpaid", null, null),
      facture("f3", "partial", "60", null),
      facture("f4", "paid", null, null),
    ]);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await pool.end();
});

describe("À payer : montants que Pennylane ne donne pas (C19-372)", () => {
  it("la page dit la facture sans montant et celle payée en partie", async () => {
    expect((await unreadPayables(T.ctx, [est])).map(plat)).toEqual([SANS_MONTANT, EN_PARTIE]);
  });
  it("jamais les factures d'un restaurant hors de ses accès", async () => {
    expect(await unreadPayables({ ...T.ctx, establishmentIds: [] }, [est])).toEqual([]);
    const autre = await makeTenant("Voisin138");
    expect(await unreadPayables(autre.ctx, [est])).toEqual([]);
  });
  it("IA.LTAIR le dit aussi, et ne se dit plus sûr du total", async () => {
    const r = await poser("combien il reste à payer aux fournisseurs");
    expect(r.texte).toContain("160,00 € TTC à payer en 2 factures");
    expect(r.certitude).toBe("partielle");
    expect(r.aSavoir?.map(plat)).toEqual(expect.arrayContaining([SANS_MONTANT, EN_PARTIE]));
  });
});

describe("Questions d'argent (C19-373 à C19-378)", () => {
  it("enlever un serveur : le coût du poste, et non les ventes d'un service", async () => {
    expect((await poser("combien j'économise si j'enlève un serveur")).titre).toBe("Coût moyen d'un salarié");
  });
  it.each(["quelle est ma marge par mois", "taux de marge par mois"])("« %s » : chaque mois", async (q) => {
    expect((await poser(q)).contexte?.periode).toContain("12 derniers mois");
  });
  it("ventes par heure travaillée, et non les heures", async () => {
    expect((await poser("combien je facture par heure travaillée")).titre).toBe("Ventes par heure travaillée");
  });
  it("emprunts, puis « combien par mois »", async () => {
    const total = await poser("quel est le total de mes emprunts");
    expect((await poser("combien par mois", total.contexte)).titre).toBe("Emprunts");
    expect((await poser("combien je rembourse par mois à la banque")).titre).toBe("Emprunts");
  });
  it("à payer, puis « combien par mois » : les charges, et non le résultat", async () => {
    const du = await poser("combien je dois payer aux fournisseurs");
    expect(du.sujet).toBe("a_payer");
    expect((await poser("combien par mois", du.contexte)).sujet).toBe("charges");
  });
  it("les trois premiers fournisseurs : leur somme et leur part, et non tout le total", () => {
    const bloc = {
      sujet: "achats",
      titre: "Achats",
      texte: "512,43 € HT d'achats en 5 factures. Premier fournisseur : A, 174,00 €.",
      certitude: "sure",
      tableau: {
        colonnes: ["Fournisseur", "Achats HT"],
        lignes: [
          ["A", "174,00 €"],
          ["B", "154,38 €"],
          ["C", "92,90 €"],
          ["D", "91,15 €"],
        ],
      },
    } as unknown as Bloc;
    expect(plat(direPremiers("mes 3 plus gros fournisseurs", [bloc])[0]!.texte)).toContain(
      "Ensemble : 421,28 €, soit 82,2 % du total.",
    );
  });
  it("les plus gros fournisseurs, puis « combien ils représentent »", async () => {
    const trois = await poser("qui sont mes 3 plus gros fournisseurs");
    const r = await poser("combien ils représentent", trois.contexte);
    expect(r.sujet).toBe("achats");
    expect(r.contexte?.derniere).toContain("mes 3 plus gros fournisseurs");
  });
  it.each(["quelle est la différence entre mon ca et mes encaissements", "c'est quoi un encaissement"])(
    "« %s » : une explication",
    async (q) => {
      expect((await poser(q)).titre).toBe("Chiffre d'affaires et encaissements");
    },
  );
  it("« combien j'ai encaissé hier » garde son chiffre", async () => {
    expect((await poser("combien j'ai encaissé hier")).sujet).toBe("ca");
  });
});

describe("Toutes les factures à payer sont sans montant (C19-372)", () => {
  it("la phrase le dit, au lieu de « aucune facture à payer »", async () => {
    const R = schema.pennylaneRecords;
    await db.delete(R).where(and(eq(R.establishmentId, est), inArray(R.externalId, ["f1", "f3"])));
    const r = await poser("combien il reste à payer aux fournisseurs");
    expect(r.texte).toBe("Je ne peux pas donner de total : 1 facture sans montant lu dans Pennylane.");
  });
});

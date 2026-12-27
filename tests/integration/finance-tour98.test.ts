/** Finance, tour 98 : la Trésorerie compte tous les encaissements de la caisse, quel que soit le format (C19-309, C19-310). */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { cashPosition } from "@/lib/services/finance/cash-position";
import { salesDays } from "@/lib/services/finance/cash-position-ventes";
import { importSalesFile } from "@/lib/services/finance/sales";
import { addDays } from "@/lib/reservations/rules";
import { repondre } from "@/lib/services/steering/ialtair";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let mixte: string, articles: string;
const TODAY = "2026-11-30";
const HEAD = "type_ligne;date;heure;reference;categorie;montant_ttc;taux_tva;montant_ht;mode_paiement";
const importer = async (establishmentId: string, lines: string[]) => {
  const lu = await importSalesFile(A.ctx, {
    establishmentId,
    fileName: "caisse.csv",
    content: [HEAD, ...lines].join("\n"),
    today: TODAY,
  });
  expect(lu.ok, JSON.stringify(lu)).toBe(true);
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Encaissements");
  const companyId = (await createCompany(A.ctx, { legalName: "Encaissements fictifs SAS" })).id;
  mixte = (await createEstablishment(A.ctx, { companyId, name: "Mixte" })).id;
  articles = (await createEstablishment(A.ctx, { companyId, name: "Articles" })).id;
  await importer(mixte, [
    // Midi : ticket partagé, réglé par des lignes de paiement. Soir : moyen noté sur l'article.
    "vente;2026-11-28;12:00;M1;Cuisine;110,00;10;100,00;",
    "paiement;2026-11-28;12:00;M1;;80,00;;;CB",
    "paiement;2026-11-28;12:00;M1;;30,00;;;Espèces",
    "vente;2026-11-28;20:00;S1;Cuisine;220,00;10;200,00;CB",
    "vente;2026-11-28;20:30;S2;Cuisine;55,00;10;50,00;Carte titre-restaurant",
    "vente;2026-11-28;21:00;S3;Cuisine;11,00;10;10,00;",
  ]);
  // Cinq semaines, moyen noté sur chaque article du fichier détaillé : 110 € par carte et par jour.
  await importer(
    articles,
    Array.from({ length: 36 }, (_, i) => `vente;${addDays(TODAY, -36 + i)};12:00;A${i};Cuisine;110,00;10;100,00;CB`),
  );
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await pool.end();
});

describe("encaissements de la caisse", () => {
  it("un même jour réunit lignes de paiement et moyens notés sur les articles, sans les titres-restaurant", async () => {
    expect(await salesDays(A.ctx, mixte, "2026-11-01", TODAY, db)).toEqual([
      { date: "2026-11-28", card: "300.00", cash: "30.00" },
    ]);
  });
  it("les encaissements à venir sont estimés avec un fichier détaillé sans ligne de paiement", async () => {
    const p = await cashPosition(A.ctx, articles, TODAY, 30);
    expect(p.salesNote).toMatch(/^Moyenne par jour de la semaine des paiements carte et espèces de la caisse/);
    expect(p.salesFlows.map((f) => f.amount)).toEqual(Array(30).fill("110.00"));
  });
});

describe("IA.LTAIR", () => {
  const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
  const un = async (q: string, avant: Contexte | null = null) => {
    const r = await repondre(A.ctx, q, vue, avant, new Date(`${TODAY}T11:00:00Z`));
    const b = r.blocs[0]!;
    const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
    return { ...b, texte: plat(b.texte), aSavoir: (b.aSavoir ?? []).map(plat), contexte: r.contexte };
  };

  it("la carte sans les titres-restaurant, et les ventes sans moyen de paiement sont dites (C19-310, C19-311)", async () => {
    const carte = await un("Combien en carte en novembre chez Mixte ?");
    expect(carte.texte).toMatch(/^300,00 € TTC en carte bancaire/);
    expect(carte.certitude).toBe("partielle");
    expect(carte.aSavoir).toContain("11,00 € de ventes ne disent pas comment les clients ont payé.");
    expect((await un("Combien en titres restaurant en novembre chez Mixte ?")).texte).toMatch(/^55,00 € TTC/);
  });
  it("les ventes sans moyen de paiement ne sont jamais « le moyen le plus utilisé »", async () => {
    await importer(mixte, ["vente;2026-11-29;12:00;X1;Cuisine;1100,00;10;1000,00;"]);
    expect((await un("Quels moyens de paiement en novembre chez Mixte ?")).texte).toMatch(
      /^Moyen le plus utilisé : CB, 300,00 € TTC/,
    );
  });
  it("du chiffre du comptable à l'estimation d'ALTAIR, et retour (C19-312)", async () => {
    vi.stubEnv("ALTAIR_PENNYLANE_TRANSPORT", "mock");
    await savePennylaneToken(A.ctx, mixte, "pl_test_0123456789abcdefWXYZ");
    const c = await un("Résultat du comptable pour novembre chez Mixte");
    expect(c.titre).toBe("Résultat net du comptable");
    const e = await un("et ton estimation ?", c.contexte);
    expect(e.titre).toBe("Résultat estimé");
    expect((await un("et selon le comptable ?", e.contexte)).texte).toBe(c.texte);
    expect((await un("et d'après toi ?", (await un("et en octobre ?", c.contexte)).contexte)).titre).toBe(e.titre);
  });
});

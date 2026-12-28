/**
 * Audit 360°, chantier 19, tours 127 à 129 : début d'année sans aucune charge connue, charge par couvert, charges face aux
 * ventes, trésorerie sur la durée demandée, part de l'EBE, factures de la semaine demandée (C19-352 à C19-359).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { pool } from "@/lib/db/pool";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { importSalesFile } from "@/lib/services/finance/sales";
import { repondre } from "@/lib/services/steering/ialtair";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let T: Tenant, P: Tenant;
let cafe: string;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ").replace(/\u2212/g, "-");
const poser = async (q: string, jour = "2026-12-24", chez = T, avant: Contexte | null = null) => {
  const r = await repondre(chez.ctx, q, vue, avant, new Date(`${jour}T11:00:00Z`));
  return { ...r.blocs[0]!, texte: plat(r.blocs[0]!.texte), contexte: r.contexte };
};
const site = async (t: Tenant, name: string) =>
  (
    await createEstablishment(t.ctx, {
      companyId: (await createCompany(t.ctx, { legalName: `${name} SAS` })).id,
      name,
    })
  ).id;

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Tour127");
  P = await makeTenant("Tour127P");
  cafe = await site(T, "Café Tour");
  // 1 000 € HT par jour en octobre, 2 000 € ensuite jusqu'au 4 janvier 2027 ; 100 couverts par jour, TVA à 10 %.
  const lignes = ["date;reference;categorie;montant_ttc;taux_tva;couverts;mode_paiement"];
  for (let t = Date.UTC(2026, 9, 1); t <= Date.UTC(2027, 0, 4); t += 86_400_000) {
    const j = new Date(t).toISOString().slice(0, 10);
    lignes.push(`${j};T${j};Plats;${j < "2026-11" ? "1100.00" : "2200.00"};10;100;CB`);
  }
  const imp = await importSalesFile(T.ctx, {
    establishmentId: cafe,
    fileName: "ventes.csv",
    content: lignes.join("\n"),
    today: "2027-01-05",
  });
  expect(imp.ok).toBe(true);
  // Octobre : 31 000 € de ventes et 20 000 € de charges. Novembre : 60 000 € et 25 000 €. Rien en janvier.
  for (const [mois, fin, montants] of [
    ["2026-10", "31", { food: "8000", rent: "3000", payroll: "9000" }],
    ["2026-11", "30", { food: "13000", rent: "3000", payroll: "9000" }],
  ] as const)
    for (const [category, amountHt] of Object.entries(montants))
      await createExpense(T.ctx, {
        establishmentId: cafe,
        category,
        label: `Fictif ${category}`,
        periodStart: `${mois}-01`,
        periodEnd: `${mois}-${fin}`,
        amountHt,
        vatRate: "0",
        dataStatus: "provisional",
        recurrence: "none",
      } as Parameters<typeof createExpense>[1]);
  vi.stubEnv("ALTAIR_PENNYLANE_TRANSPORT", "mock");
  await savePennylaneToken(P.ctx, await site(P, "Bistrot Tour"), "pl_test_0123456789abcdefWXYZ");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await pool.end();
});

describe("aucune charge connue", () => {
  const janvier = { from: "2027-01-01", to: "2027-01-04" };

  it("le résultat manque, il n'est pas égal aux ventes (C19-352)", async () => {
    const r = await getOperatingResult(T.ctx, [cafe], janvier);
    expect(r.revenueHt.value).toBe("8000.00");
    expect([r.operatingResult.value, r.operatingResult.status, r.operatingMargin.value]).toEqual([
      null,
      "missing",
      null,
    ]);
    expect(r.operatingResult.warnings[0]).toMatch(/^Aucune charge connue sur la période/);
    const b = await poser("mon résultat cette année", "2027-01-05");
    expect(b.texte).toBe(
      "Je ne peux pas estimer le résultat : aucune charge connue (salaires, loyer, factures…) sur cette période. Vos ventes : 8 000,00 € HT.",
    );
    expect(b.certitude).toBe("absente");
  });

  it("le seuil de rentabilité manque, il n'est pas de 0 € déjà atteint (C19-353)", async () => {
    expect((await poser("seuil de rentabilité cette année", "2027-01-05")).texte).not.toMatch(/atteint|0,00/);
  });

  it("dès qu'une charge est connue, le résultat revient", async () => {
    const r = await getOperatingResult(T.ctx, [cafe], { from: "2026-11-01", to: "2026-11-30" });
    expect(r.operatingResult.value).toBe("35000.00");
  });
});

describe("ventes par mois en janvier (C19-354)", () => {
  it.each(["mon ca par mois", "quel est mon meilleur mois"])("%s : les douze derniers mois", async (q) => {
    expect((await poser(q, "2027-01-05")).texte).toBe(
      "Cette année n'a pas encore deux mois terminés, voici les douze derniers mois. Votre meilleur mois est décembre 2026 (62 000,00 € HT), le plus faible octobre 2026 (31 000,00 € HT).",
    );
  });

  it("une année écrite reste cette année-là", async () => {
    expect((await poser("mon ca par mois en 2026", "2027-01-05")).texte).toMatch(/^Votre meilleur mois est décembre/);
  });
});

describe("charges", () => {
  it("un poste par couvert, et non toutes les charges (C19-356)", async () => {
    // 3 000 € ÷ 3 000 couverts.
    expect((await poser("combien me coûte le loyer par couvert en novembre")).texte).toMatch(
      /^Environ 1,00 € HT par couvert, pour 3 000 couverts\. Loyer/,
    );
    expect((await poser("combien me coûte un couvert en novembre")).texte).toMatch(
      /^Un couvert vous coûte environ 8,33 € HT, toutes charges comprises/,
    );
  });

  it("charges face aux ventes : +25,0 % contre +93,5 % (C19-357)", async () => {
    const b = await poser("mes charges augmentent plus vite que mes ventes en novembre");
    expect(b.texte).toMatch(
      /^Vos ventes avancent plus vite que vos charges : charges \+25,0 %, ventes \+93,5 % par rapport au mois d'avant/,
    );
  });

  it("des charges absentes d'un côté : la comparaison est refusée", async () => {
    expect((await poser("mes ventes augmentent plus vite que mes charges en décembre", "2027-01-05")).texte).toBe(
      "Aucune charge n'est connue sur cette période.",
    );
  });
});

describe("avec Pennylane (simulé)", () => {
  const demander = async (q: string) => (await poser(q, "2026-12-24", P)).texte;

  it("la durée demandée, et non la fin du mois (C19-355)", async () => {
    expect(await demander("est-ce que j'ai assez de trésorerie pour tenir 2 mois")).toMatch(
      /^Oui, d'après la prévision : aucun compte connu ne passe sous zéro d'ici le 21\/02\/2027\./,
    );
    expect(await demander("ai-je assez pour tenir 6 mois")).toMatch(
      /^Je ne peux pas le dire : ma prévision s'arrête à 90 jours\./,
    );
  });

  it("les factures de la période demandée d'abord (C19-359)", async () => {
    expect(await demander("quelles factures je dois payer cette semaine")).toMatch(
      /^Aucune facture n'arrive à échéance du 21 au 27 décembre 2026, hors retards\. En tout, 751,00 € TTC à payer/,
    );
  });

  it("l'EBE et sa part, y compris en suite (C19-358)", async () => {
    const b = await poser("quel est mon ebe", "2026-12-24", P);
    const s = await poser("en pourcentage", "2026-12-24", P, b.contexte);
    expect(b.texte).toMatch(/^Votre EBE est de 12 740,00 €, soit 19,5 % du chiffre d'affaires du comptable/);
    expect(s.texte).toBe(b.texte);
  });
});

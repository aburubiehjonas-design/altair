/** Finance, tour 97 : même dépense par couvert partout (C19-307) ; commissions d'une caisse à lignes de paiement (C19-308). */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile, salesByDayAndService } from "@/lib/services/finance/sales";
import { getSalesDetail } from "@/lib/services/finance/sales-detail";
import { feeOverview, saveFeeRule } from "@/lib/services/purchasing/fee-rules";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { ventes } from "@/lib/services/steering/ialtair-ventes";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

const NOV = { from: "2026-11-01", to: "2026-11-30" };
let A: Awaited<ReturnType<typeof makeTenant>>;
let e1: string, e2: string;

/** Lignes fictives : [restaurant, jour, ticket, TTC, couverts, canal, service]. */
type Ligne = [string, string, string, string, number | null, string | null, string];
async function vendre(lignes: Ligne[]) {
  for (const est of new Set(lignes.map((l) => l[0]))) {
    const siennes = lignes.filter((l) => l[0] === est);
    const [b] = await db
      .insert(schema.salesImportBatches)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        source: "csv",
        fileName: "essai.csv",
        fileSha256: `essai-${est}`,
        rowCount: siennes.length,
        totalHt: "0",
        totalTtc: "0",
        periodFrom: NOV.from,
        periodTo: NOV.to,
        status: "completed",
        importedBy: A.ctx.userId,
      })
      .returning();
    await db.insert(schema.salesEntries).values(
      siennes.map(([, day, ref, ttc, covers, channel, service], i) => ({
        organizationId: A.org.id,
        establishmentId: est,
        batchId: b!.id,
        ticketRef: ref,
        businessDate: day,
        amountHt: ttc,
        vatAmount: "0",
        amountTtc: ttc,
        vatRate: "0",
        covers,
        channel,
        service,
        rowHash: `${est}-${i}`,
        dataStatus: "real_unvalidated" as const,
      })),
    );
  }
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Couverts");
  const companyId = (await createCompany(A.ctx, { legalName: "Couverts fictifs SAS" })).id;
  e1 = (await createEstablishment(A.ctx, { companyId, name: "Salle" })).id;
  e2 = (await createEstablishment(A.ctx, { companyId, name: "Comptoir" })).id;
  await vendre([
    // 4 personnes, 110 € : les couverts sont sur une seule ligne, et les deux lignes n'ont pas le même canal.
    [e1, "2026-11-02", "T1", "90.00", 4, "sur_place", "Midi"],
    [e1, "2026-11-02", "T1 ", "20.00", null, null, "Midi"],
    // Ventes à emporter : 0 couvert, ou rien.
    [e1, "2026-11-02", "T2", "15.00", 0, "emporter", "Midi"],
    [e1, "2026-11-02", "T3", "25.00", null, "emporter", "Midi"],
    // Même numéro un autre jour, sans couverts.
    [e1, "2026-11-03", "T1", "30.00", null, "emporter", "Soir"],
    // Même numéro le même jour dans l'autre restaurant.
    [e2, "2026-11-02", "T3", "60.00", 1, "sur_place", "Soir"],
  ]);
});
afterAll(() => pool.end());

describe("dépense par couvert", () => {
  const lire = async (ids: string[]) => {
    const [resultat, detail, ia] = await Promise.all([
      getOperatingResult(A.ctx, ids, NOV),
      getSalesDetail(A.ctx, ids, NOV),
      ventes({ ctx: A.ctx, ids, isDemo: false } as unknown as Parameters<typeof ventes>[0], NOV),
    ]);
    return [resultat.averageTicketTtc, detail.kpis.averageCoverTtc, ia.ticket].map((f) => [f.value, f.reliability]);
  };

  it("un ticket entier compte dès qu'une de ses lignes porte les couverts ; bar et emporté restent dehors", async () => {
    expect(await lire([e1])).toEqual([
      ["27.50", "medium"],
      ["27.50", "medium"],
      ["27.50", "medium"],
    ]);
    // (110 + 60) ÷ 5
    expect((await lire([e1, e2])).map((x) => x[0])).toEqual(["34.00", "34.00", "34.00"]);
    expect((await lire([e2])).map((x) => x[0])).toEqual(["60.00", "60.00", "60.00"]);
  });

  it("par jour et par service : couverts connus et TTC de leurs tickets", async () => {
    const rows = await salesByDayAndService(A.ctx, [e1], NOV);
    const de = (day: string) => {
      const r = rows.find((x) => x.businessDate === day)!;
      return [r.covers, r.coversKnown, Number(r.seatedTtc)];
    };
    expect([de("2026-11-02"), de("2026-11-03")]).toEqual([
      [null, 4, 110],
      [null, 0, 0],
    ]);
  });
});

describe("commissions d'une caisse qui donne des lignes de paiement (C19-308)", () => {
  const DEC = { from: "2026-12-01", to: "2026-12-31" };
  beforeAll(async () => {
    const content = [
      "type_ligne;date;heure;reference;categorie;montant_ttc;taux_tva;montant_ht;mode_paiement;canal",
      // 110 € entièrement réglés par Uber Eats.
      "vente;2026-12-02;12:00;U1;Cuisine;110,00;10;100,00;;livraison",
      "paiement;2026-12-02;12:00;U1;;110,00;;;Uber Eats;",
      // 220 € : la moitié par Uber Eats, la moitié par carte.
      "vente;2026-12-03;12:00;U2;Cuisine;132,00;10;120,00;;livraison",
      "vente;2026-12-03;12:00;U2;Cuisine;88,00;10;80,00;;livraison",
      "paiement;2026-12-03;12:00;U2;;110,00;;;Uber Eats;",
      "paiement;2026-12-03;12:00;U2;;110,00;;;CB;",
      // Livraison maison, sans plateforme.
      "vente;2026-12-04;12:00;L1;Cuisine;55,00;10;50,00;;livraison",
      "paiement;2026-12-04;12:00;L1;;55,00;;;Espèces;",
    ].join("\n");
    const lu = await importSalesFile(A.ctx, { establishmentId: e1, fileName: "p.csv", content, today: "2026-12-24" });
    expect(lu.ok ? "" : JSON.stringify(lu)).toBe("");
  });
  const regle = (label: string, ratePct: string, m: { matchPayment?: string; matchChannel?: string }) =>
    saveFeeRule(A.ctx, null, {
      establishmentId: e1,
      kind: "plateforme",
      label,
      ratePct,
      basis: "ttc",
      validFrom: "2026-01-01",
      ...m,
    });

  it("la plateforme est repérée, avec sa seule part des tickets partagés", async () => {
    const { detected } = await feeOverview(A.ctx, [e1], DEC, "2026-12-24");
    expect(detected.map((x) => [x.label, x.amountTtc])).toEqual([
      ["Uber Eats", "220.00"],
      ["Livraison (plateforme à préciser)", "165.00"],
    ]);
  });

  it("chaque euro paie une seule commission, sur la page comme dans le résultat", async () => {
    await regle("Commission Uber Eats", "30", { matchPayment: "uber" });
    await regle("Coursier", "10", { matchChannel: "livraison" });
    const { detail } = await feeOverview(A.ctx, [e1], DEC, "2026-12-24");
    // Uber : 220 × 30 % ; le reste de la livraison (110 + 55) × 10 %.
    expect(
      detail
        .map((x) => [x.label, Number(x.base), Number(x.amountHt)])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ["Commission Uber Eats", 220, 66],
      ["Coursier", 165, 16.5],
    ]);
    const r = await getOperatingResult(A.ctx, [e1], DEC);
    expect([r.revenueTtc.value, r.chargesHt.value]).toEqual(["385.00", "82.50"]);
  });
});

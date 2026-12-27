/** Audit 360°, chantier 19, tour 111 : IA.LTAIR répond sur ce qui est vraiment passé en banque (C19-326 à C19-329). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { seal } from "@/lib/auth/secret-box";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { bankMoves, lastStatement } from "@/lib/services/finance/bank-periode";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let R: Tenant, P: Tenant, V: Tenant, releves: string, relie: string;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
const poser = async (t: Tenant, q: string, avant: Parameters<typeof repondre>[3] = null) => {
  const r = await repondre(t.ctx, q, vue, avant, NOW);
  const b = r.blocs[0]!;
  return { ...b, texte: plat(b.texte), aSavoir: b.aSavoir?.map(plat), n: r.blocs.length, contexte: r.contexte };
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
  R = await makeTenant("Relevés");
  P = await makeTenant("Pennylane");
  V = await makeTenant("Vide");
  releves = await site(R, "Café des Relevés");
  relie = await site(P, "Café Relié");
  await site(V, "Café Vide");

  const o = R.ctx.organizationId;
  const [compte] = await db
    .insert(schema.bankAccounts)
    .values({
      organizationId: o,
      establishmentId: releves,
      name: "Compte courant",
      openingBalance: "1000.00",
      openingDate: "2026-10-01",
      createdBy: R.ctx.userId,
    })
    .returning({ id: schema.bankAccounts.id });
  await db.insert(schema.bankImports).values({
    organizationId: o,
    accountId: compte!.id,
    fileName: "decembre.csv",
    fileSha256: "tour111",
    format: "csv",
    rowsTotal: 60,
    rowsInserted: 60,
    periodFrom: "2026-11-01",
    periodTo: "2026-12-22",
    createdBy: R.ctx.userId,
    createdAt: new Date("2026-12-23T08:00:00Z"),
  });
  // Plus de 50 opérations : la page n'en montre que 50, la plus grosse est la plus ancienne.
  const lignes: [string, string, string, string | null][] = [
    ["2026-11-02", "VIR LOYER NOVEMBRE", "-2500.00", "loyer"],
    ["2026-11-05", "PRLV URSSAF", "-700.00", "charges_sociales"],
    ["2026-12-04", "PRLV URSSAF", "-800.10", "charges_sociales"],
    ["2026-12-05", "VIR VERS LIVRET", "-300.00", "virement_interne"],
    ["2026-12-06", "REMISE CARTE", "900.00", "ventes_cb"],
    ["2026-12-07", "PAIEMENT INCONNU", "-42.00", null],
    ...Array.from({ length: 55 }, (_, i): [string, string, string, string] => [
      "2026-11-20",
      `CARTE ACHAT ${i}`,
      "-10.00",
      "fournisseurs",
    ]),
  ];
  await db.insert(schema.bankTransactions).values(
    lignes.map(([bookingDate, label, amount, category], i) => ({
      organizationId: o,
      establishmentId: releves,
      accountId: compte!.id,
      bookingDate,
      label,
      amount,
      category,
      rowHash: `tour111-${i}`,
    })),
  );

  const base = { organizationId: P.ctx.organizationId, establishmentId: relie, kind: "transaction" as const };
  await db.insert(schema.integrationConnections).values({
    organizationId: base.organizationId,
    establishmentId: relie,
    provider: "pennylane",
    status: "connected",
    secretEnc: seal("jeton-pennylane-fictif-tour111"),
    publicConfig: { lastSync: { transaction: { at: "2026-12-24T06:00:00Z", count: 4 } } },
  });
  await db.insert(schema.pennylaneRecords).values([
    { ...base, externalId: "1", label: "PRLV DGFIP TVA", date: "2026-12-02", amount: "-640.00", raw: {} },
    { ...base, externalId: "2", label: "REMISE CB", date: "2026-12-03", amount: "1500.50", raw: {} },
    {
      ...base,
      externalId: "3",
      label: "VIR 0042",
      date: "2026-12-10",
      amount: "-60.00",
      raw: { categories: [{ label: "Loyer" }] },
    },
    { ...base, externalId: "4", label: "WIRE", date: "2026-12-11", amount: "-99.00", currency: "USD", raw: {} },
  ]);
  // Un ancien relevé importé avant de relier Pennylane : la même sortie ne doit pas compter deux fois.
  const [ancien] = await db
    .insert(schema.bankAccounts)
    .values({
      organizationId: base.organizationId,
      establishmentId: relie,
      name: "Ancien import",
      openingBalance: "0.00",
      openingDate: "2026-12-01",
      createdBy: P.ctx.userId,
    })
    .returning({ id: schema.bankAccounts.id });
  await db.insert(schema.bankTransactions).values({
    organizationId: base.organizationId,
    establishmentId: relie,
    accountId: ancien!.id,
    bookingDate: "2026-12-02",
    label: "PRLV DGFIP TVA",
    amount: "-640.00",
    rowHash: "tour111-ancien",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("ce qui est sorti n'est pas ce qui va sortir (C19-326)", () => {
  it("donne les sorties déjà passées du mois en cours", async () => {
    const b = await poser(R, "combien d'argent est sorti ce mois-ci");
    expect([b.sujet, b.titre, b.texte, b.n]).toEqual([
      "tresorerie",
      "Argent sorti de la banque",
      "1 142,10 € sortis de la banque.",
      1,
    ]);
    expect(b.aSavoir).toContain("Dont 1 virement entre vos comptes, pour 300,00 €.");
    expect(b.aSavoir).toContain("Dernière opération connue sur la période : le 07/12/2026.");
  });
  it("garde la prévision quand la question porte sur l'avenir", async () =>
    expect((await poser(R, "combien d'argent va sortir la semaine prochaine")).titre).toBe("Sorties d'argent prévues"));
  it("« et le mois dernier ? » parle encore des sorties, et non du solde (C19-327)", async () => {
    const b = await poser(R, "et le mois dernier", (await poser(R, "combien d'argent est sorti ce mois-ci")).contexte);
    expect(b.texte).toBe("3 750,00 € sortis de la banque.");
  });
  it("cherche la plus grosse opération dans toute la période, et non dans les 50 dernières", async () => {
    const b = await poser(R, "plus gros prélèvement de novembre");
    expect(b.texte).toMatch(/^La plus grosse opération : 2 500,00 €, le 02\/11\/2026 \(VIR LOYER NOVEMBRE\)\./);
    expect(b.tableau?.reste).toMatch(/autres opérations\.$/);
  });
});

describe("les opérations lues dans Pennylane (C19-326)", () => {
  it("sont comptées, une seule fois, sans les devises étrangères", async () => {
    const b = await poser(P, "mouvements bancaires de décembre");
    expect(b.texte).toBe("1 500,50 € reçus et 700,00 € sortis de la banque.");
    expect(b.aSavoir).toContain("1 opération en devise étrangère, non comptée.");
    expect(b.liens?.[0]?.href).toContain("/banque/mouvements");
  });
  it("suivent la catégorie donnée dans Pennylane", async () => {
    const { source, moves, foreign } = await bankMoves(P.ctx, relie, { from: "2026-12-01", to: "2026-12-31" });
    expect([source, foreign]).toEqual(["pennylane", 1]);
    expect(moves.find((x) => x.label === "VIR 0042")?.category).toBe("loyer");
  });
});

describe("URSSAF et impôts (C19-328)", () => {
  it.each([
    ["combien j'ai versé à l'URSSAF en novembre", "700,00 € versés à l'URSSAF, en 1 opération."],
    ["combien j'ai payé à l'URSSAF cette année", "1 500,10 € versés à l'URSSAF, en 2 opérations."],
    ["combien j'ai versé à l'URSSAF en octobre", "Aucune opération bancaire n'est connue sur cette période."],
    [
      "combien on a payé aux impôts en décembre",
      "Aucune opération bancaire versée aux impôts n'est connue sur cette période.",
    ],
  ])("%s", async (q, texte) => {
    const b = await poser(R, q);
    expect([b.sujet, b.texte, b.n]).toEqual(["tresorerie", texte, 1]);
  });
  it("reconnaît les impôts lus dans Pennylane", async () =>
    expect((await poser(P, "combien j'ai payé aux impôts en décembre")).texte).toBe(
      "640,00 € versés aux impôts, en 1 opération.",
    ));
  it("laisse les échéances à « combien je dois »", async () =>
    expect((await poser(R, "combien je dois à l'URSSAF")).sujet).toBe("echeances"));
});

describe("à classer et dernier relevé (C19-329)", () => {
  it("compte les opérations sans catégorie", async () => {
    const b = await poser(R, "quelles opérations sont à classer");
    expect(b.texte).toBe("1 opération à classer : 0,00 € reçus et 42,00 € sortis.");
    expect(b.tableau?.lignes[0]?.[2]).toBe("PAIEMENT INCONNU");
  });
  it("dit le dernier relevé importé, ou qu'il n'y en a pas", async () => {
    expect((await poser(R, "quel est le dernier relevé importé")).texte).toBe(
      "Compte courant, importé le 23/12/2026, opérations du 01/11/2026 au 22/12/2026 (decembre.csv).",
    );
    expect((await poser(V, "dernier relevé bancaire")).texte).toBe("Aucun relevé bancaire n'a été importé.");
    expect((await poser(V, "opérations à classer")).texte).toBe("Aucune opération bancaire n'est connue.");
  });
  it("« remises carte » : l'argent des cartes, et non les remises faites aux clients", async () => {
    expect((await poser(R, "remises carte de décembre")).texte).toBe("900,00 € de remises de carte, en 1 opération.");
    expect((await poser(R, "remises CB de novembre")).texte).toBe(
      "Aucune remise de carte n'est reconnue en banque sur cette période.",
    );
    expect((await poser(R, "remises et offerts de décembre")).sujet).toBe("caisse");
  });
  it.each([
    ["qu'est-ce qui est sorti de la banque en novembre", "tresorerie", "3 750,00 € sortis de la banque."],
    ["combien j'ai dépensé en banque en novembre", "tresorerie", "3 750,00 € sortis de la banque."],
    ["le dernier virement reçu", "tresorerie", "900,00 € reçus le 06/12/2026 (REMISE CARTE)."],
    ["quel est le dernier prélèvement de l'URSSAF", "tresorerie", "800,10 € sortis le 04/12/2026 (PRLV URSSAF)."],
    ["montant des prélèvements de novembre", "tresorerie", "3 750,00 € sortis de la banque."],
  ])("%s", async (q, sujet, texte) => {
    const b = await poser(R, q);
    expect([b.sujet, b.texte]).toEqual([sujet, texte]);
  });
  it("« combien ma banque m'a coûté » : les frais bancaires, et non le solde", async () =>
    expect((await poser(R, "combien ma banque m'a coûté cette année")).sujet).toBe("charges"));
  it("à deux restaurants, le lien ouvre les opérations du bon", async () => {
    await site(P, "Bistrot Second");
    const b = await poser(P, "mouvements bancaires de décembre au Café Relié");
    expect(b.texte).toBe("1 500,50 € reçus et 700,00 € sortis de la banque.");
    expect(b.liens?.[0]?.href).toBe(`/banque/mouvements?voir=toutes&e=${relie}`);
  });
  it("refuse l'établissement d'une autre organisation", async () => {
    await expect(bankMoves(V.ctx, releves, { from: "2026-12-01", to: "2026-12-31" })).rejects.toThrow();
    await expect(lastStatement(V.ctx, releves)).rejects.toThrow();
  });
});

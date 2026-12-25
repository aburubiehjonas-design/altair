/** IA.LTAIR : alertes du planning, absences par motif, demandes, ventes par heure, conditions des fournisseurs, huile et avis. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext, Permission } from "@/lib/auth/permissions";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createShift } from "@/lib/services/team/planning";
import { createEmployee } from "@/lib/services/team/team";
import { repondre } from "@/lib/services/steering/ialtair";
import type { Reponse } from "@/lib/ialtair/reponse";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;

const poser = (q: string, ctx: AccessContext = A.ctx, avant: Reponse | null = null) =>
  repondre(ctx, q, vue, avant?.contexte ?? null, NOW);
const un = async (q: string, ctx: AccessContext = A.ctx) => (await poser(q, ctx)).blocs[0]!;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
const seul = (permissions: Permission[]): AccessContext => ({
  ...A.ctx,
  role: "staff",
  permissions: new Set(permissions),
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Alertes");
  B = await makeTenant("Voisin");
  const site = async (T: typeof A, name: string) =>
    (
      await createEstablishment(T.ctx, {
        companyId: (await createCompany(T.ctx, { legalName: `${name} SAS` })).id,
        name,
      })
    ).id;
  const est = await site(A, "Chez Nino"),
    estB = await site(B, "Le Voisin");
  const personne = async (T: typeof A, e: string, firstName: string) =>
    (
      await createEmployee(T.ctx, {
        establishmentId: e,
        team: "Salle",
        firstName,
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: "2025-11-03",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
  const camille = await personne(A, est, "Camille"),
    yanis = await personne(A, est, "Yanis");
  await personne(B, estB, "Lou");
  // Camille : cinq journées de 10 h du 21 au 25/12, soit 50 h ; Yanis : un seul service de 5 h.
  for (const date of ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"])
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: camille,
      date,
      startTime: "10:00",
      endTime: "20:00",
      breakMinutes: 0,
    });
  await createShift(A.ctx, {
    establishmentId: est,
    employeeId: yanis,
    date: "2026-12-22",
    startTime: "10:00",
    endTime: "15:00",
    breakMinutes: 0,
  });
  await db.insert(schema.planningAbsences).values([
    {
      organizationId: A.ctx.organizationId,
      employeeId: yanis,
      date: "2026-12-03",
      kind: "maladie",
      part: "journee",
      createdBy: A.ctx.userId,
    },
    {
      organizationId: A.ctx.organizationId,
      employeeId: camille,
      date: "2026-12-10",
      kind: "conge_paye",
      part: "journee",
      createdBy: A.ctx.userId,
    },
  ]);
  await db.insert(schema.absenceRequests).values({
    organizationId: A.ctx.organizationId,
    createdBy: A.ctx.userId,
    employeeId: yanis,
    kind: "conge_paye",
    startDate: "2027-02-01",
    endDate: "2027-02-05",
    status: "en_attente",
  });
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      source: "csv",
      fileName: "caisse.csv",
      fileSha256: "alertes",
      rowCount: 2,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: "2026-12-01",
      periodTo: "2026-12-22",
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  // Le 1er : aucune heure ce jour-là. Le 22 : 15 h de travail pour 1 500 € HT.
  await db.insert(schema.salesEntries).values(
    (
      [
        ["2026-12-01", "9000.00"],
        ["2026-12-22", "1500.00"],
      ] as const
    ).map(([businessDate, amountHt], i) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      batchId: batch!.id,
      businessDate,
      ticketRef: `T${i}`,
      formatVersion: 2,
      product: "Steak",
      quantity: "10",
      amountHt,
      vatRate: "0.1000",
      vatAmount: "0.00",
      amountTtc: amountHt,
      covers: 10,
      rowHash: `alertes-${i}`,
    })),
  );
  const fournisseur = async (T: typeof A, name: string, set: Partial<typeof schema.suppliers.$inferInsert>) => {
    await createSupplier(T.ctx, { name });
    await db.update(schema.suppliers).set(set).where(eq(schema.suppliers.name, name));
  };
  await fournisseur(A, "Maree Fictive", {
    deliveryDays: [2, 6],
    minOrderHt: "120.00",
    paymentTermsDays: 30,
    orderCutoff: "17:00",
    leadTimeDays: 1,
  });
  await fournisseur(A, "Primeur Fictif", { deliveryDays: [2], paymentTermsDays: 0 });
  await fournisseur(B, "Secret du voisin", { deliveryDays: [6], minOrderHt: "999.00" });
  const [friteuse] = await db
    .insert(schema.equipment)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      name: "Friteuse fictive",
      kind: "friteuse",
      createdBy: A.ctx.userId,
    })
    .returning({ id: schema.equipment.id });
  await db.insert(schema.oilChecks).values([
    {
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      equipmentId: friteuse!.id,
      checkedAt: new Date("2026-12-10T10:00:00Z"),
      kind: "changement",
      conform: true,
      recordedBy: A.ctx.userId,
    },
    {
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      equipmentId: friteuse!.id,
      checkedAt: new Date("2026-12-20T10:00:00Z"),
      kind: "controle",
      polarPct: "27.0",
      conform: false,
      correctiveAction: "Huile à changer",
      recordedBy: A.ctx.userId,
    },
  ]);
  const avis = (T: typeof A, e: string, texte: string, i: number) => ({
    organizationId: T.ctx.organizationId,
    establishmentId: e,
    source: "google",
    reviewedOn: `2026-12-0${i}`,
    rating: 3,
    text: texte,
    fingerprint: `avis-${i}`,
    createdBy: T.ctx.userId,
  });
  await db
    .insert(schema.reviews)
    .values([
      avis(A, est, "Bon repas mais trop de bruit le soir.", 1),
      avis(A, est, "Service rapide.", 2),
      avis(B, estB, "Du bruit chez le voisin.", 3),
    ]);
});
afterAll(() => pool.end());

describe("équipe", () => {
  it("dit qui dépasse 48 h d'après le planning, et garde la règle pour une question de droit", async () => {
    const b = await un("est-ce que quelqu'un dépasse 48 heures");
    expect(b).toMatchObject({ sujet: "equipe_jour", titre: "Alertes du planning" });
    expect(plat(b.texte)).toContain("pour 1 personne");
    expect(JSON.stringify(b.tableau)).toContain("Camille");
    expect((await un("combien d'heures maximum par semaine")).sujet).toBe("definition");
  });
  it("ne contrôle pas une semaine vide", async () => {
    const r = await poser("y a-t-il des alertes dans le planning cette semaine");
    const b = (await poser("et la semaine prochaine ?", A.ctx, r)).blocs[0]!;
    expect(b).toMatchObject({ titre: "Alertes du planning", certitude: "absente" });
  });
  it("compte un seul motif d'absence, réservé au droit sur les données sensibles", async () => {
    const r = await poser("combien de jours d'arrêt maladie en 2026");
    expect(r.blocs[0]).toMatchObject({ texte: "1 jour (maladie), 1 personne." });
    expect(JSON.stringify(r.blocs[0])).not.toContain("Camille");
    expect((await poser("et l'année dernière ?", A.ctx, r)).blocs[0]!.texte).toContain("Aucune absence de ce motif");
    const sans = await un("combien de jours d'arrêt maladie en 2026", seul(["team.view"]));
    expect(sans.certitude).toBe("absente");
    expect(JSON.stringify(sans)).not.toContain("Yanis");
  });
  it("donne les demandes de congés qui attendent une réponse", async () => {
    const b = await un("qui a demandé des congés");
    expect(b.texte).toBe("1 demande attend votre réponse.");
    expect(b.tableau!.lignes[0]!.slice(1, 3)).toEqual(["01/02/2027", "05/02/2027"]);
  });
  it("rapporte les ventes aux heures des mêmes jours seulement", async () => {
    const b = await un("combien de ca par heure travaillée");
    // 1 500 € ÷ 15 h, et non 10 500 € ÷ 15 h.
    expect(plat(b.texte)).toContain("100,00 € HT par heure de travail");
    expect(b.aSavoir!.join(" ")).toContain("1 jour");
    expect(plat((await un("combien d'heures de travail pour 1000 euros de ventes")).texte)).toContain("10 h");
  });
});

describe("fournisseurs, huile et avis", () => {
  it("dit qui livre un jour donné, puis un autre", async () => {
    const r = await poser("quel fournisseur livre le mardi");
    expect(r.blocs[0]!.texte).toContain("2 fournisseurs livrent le mardi");
    const s = (await poser("et le samedi ?", A.ctx, r)).blocs[0]!;
    expect(s.texte).toBe("1 fournisseur livre le samedi : Maree Fictive.");
  });
  it("lit le minimum, le délai de paiement et l'heure limite dans les fiches", async () => {
    expect(plat((await un("quel est le minimum de commande")).texte)).toBe("Maree Fictive : 120,00 € HT.");
    const delai = await un("quel est le délai de paiement de mes fournisseurs");
    expect(delai.tableau!.lignes).toEqual([
      ["Maree Fictive", "30 jours"],
      ["Primeur Fictif", "À la livraison"],
    ]);
    expect((await un("quand je dois passer commande")).texte).toContain("avant 17:00, 1 jour avant la livraison");
  });
  it("dit que l'huile est à changer après un contrôle non conforme", async () => {
    const b = await un("quand changer l'huile de friteuse");
    expect(b.texte).toContain("L'huile est à changer");
    expect(b.tableau!.lignes[0]!.slice(1)).toEqual(["10/12/2026", "20/12/2026", "À changer"]);
  });
  it("cherche un mot dans les avis de ce restaurant seulement", async () => {
    const b = await un("quels avis parlent du bruit");
    expect(b.texte).toBe("1 avis contient ce mot, sur 2 avec un texte.");
    expect(JSON.stringify(b)).not.toContain("voisin");
  });
});

describe("questions mal écrites, dates et limites", () => {
  it.each([
    ["c koi le ca dier", "ca"],
    ["jveux savoir ki bosse 2main", "equipe_jour"],
    ["cb jai fait samedi", "ca"],
    ["paiements cb hier", "paiements"],
    ["kel est le plat le + vendu", "meilleures_ventes"],
    ["combien il va me rester à la fin du mois", "tresorerie"],
    ["fais moi un point sur les stocks", "stock"],
    ["donne-moi les 5 plats à mettre en avant", "plats"],
    ["qui est le plus souvent en retard", "retards"],
    ["est-ce que les contrôles d'hier sont faits", "haccp"],
    ["combien coûte une journée d'ouverture", "seuil"],
    ["mes assurances me coûtent combien", "charges"],
  ])("comprend « %s »", async (q, sujet) => {
    expect((await un(q)).sujet).toBe(sujet);
  });
  it("place les fêtes et les longues périodes", async () => {
    expect((await un("la saint valentin de cette année")).portee).toContain("14 février 2026");
    expect((await un("mon meilleur chiffre de tous les temps")).portee).toContain("1er janvier 2023");
    expect((await un("le même jour de l'an dernier")).portee).toContain("25 décembre 2025");
  });
  it.each([
    ["combien de portions je peux faire avec 5 kg de boeuf", "Nombre de portions"],
    ["quels plats sont végétariens", "Plats végétariens, vegan, halal"],
    ["quand est-ce que je travaille", "Mon planning"],
    ["y a-t-il des grèves cette semaine", "Grèves"],
    ["traçabilité du lot 123", "Traçabilité d'un lot"],
    ["combien me coûte un dimanche", "Coût d'une journée"],
  ])("dit sa limite pour « %s »", async (q, titre) => {
    expect((await un(q)).titre).toBe(titre);
  });
});

/** IA.LTAIR : météo, quartier, dates de TVA et d'URSSAF, contrôle sanitaire, tickets et remises (contre-audit du 24/12/2026). */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext, Permission } from "@/lib/auth/permissions";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-routines";
import { repondre } from "@/lib/services/steering/ialtair";
import type { Reponse } from "@/lib/ialtair/reponse";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-23T11:00:00Z");
const PLACE = "48.8700,2.3300";
const SIRET = "73282932000074";
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;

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
  A = await makeTenant("Dehors");
  B = await makeTenant("Voisin");
  const co = (await createCompany(A.ctx, { legalName: "Dehors SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Chez Nino" })).id;
  const coB = (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id;
  await createEstablishment(B.ctx, { companyId: coB, name: "Le Voisin" });
  await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName: "Alex",
    birthName: "Fictif",
    contract: {
      kind: "cdi",
      startDate: "2026-01-05",
      position: "Serveur",
      weeklyHours: "35",
      hourlyRateGross: "13",
    },
  });
  await db.insert(schema.weatherPlaces).values({ place: PLACE, lat: "48.8700", lng: "2.3300", department: "75" });
  await db
    .update(schema.establishments)
    .set({ weatherPlace: PLACE, siret: SIRET })
    .where(eq(schema.establishments.id, est));
  const jour = (day: string, rainMm: string, symbol: string) => ({
    place: PLACE,
    day,
    kind: "prevision",
    tMin: "3.6",
    tMax: "9.2",
    rainMm,
    symbol,
  });
  await db
    .insert(schema.weatherDays)
    .values([jour("2026-12-26", "4.0", "rain"), jour("2026-12-27", "0.0", "clearsky_day")]);
  await db.insert(schema.nearbyEvents).values({
    place: PLACE,
    eventId: "e1",
    title: "Concert fictif",
    startsAt: new Date("2026-12-26T19:00:00Z"),
    endsAt: new Date("2026-12-26T21:00:00Z"),
    venue: "Salle fictive",
    distanceM: 350,
  });
  await db.insert(schema.treasurySettings).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    vatRegime: "monthly",
    vatDueDay: 19,
  });
  await db.insert(schema.alimconfianceInspections).values({
    inspectionNumber: "fictif-1",
    siret: SIRET,
    inspectedOn: "2026-09-14",
    level: 2,
    levelLabel: "Satisfaisant",
  });
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      source: "csv",
      fileName: "caisse.csv",
      fileSha256: "caisse",
      rowCount: 4,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: "2026-12-19",
      periodTo: "2026-12-22",
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  await db.insert(schema.salesEntries).values(
    (
      [
        // Jour, ticket, article, quantité, TTC, couverts, remise.
        ["2026-12-19", "T1", "Steak", "1", "60.00", 2, null],
        ["2026-12-22", "T2", "Steak", "2", "40.00", 4, "5.00"],
        ["2026-12-22", "T2", "Café", "3", "10.00", 0, null],
        ["2026-12-22", "T3", "Café", "1", "10.00", 2, null],
      ] as const
    ).map(([businessDate, ticketRef, product, quantity, ttc, covers, discountTtc], i) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      batchId: batch!.id,
      businessDate,
      ticketRef,
      formatVersion: 2,
      product,
      quantity,
      amountHt: ttc,
      vatRate: "0.1000",
      vatAmount: "0.00",
      amountTtc: ttc,
      covers,
      discountTtc,
      rowHash: `caisse-${i}`,
    })),
  );
});
afterAll(async () => {
  await pool.end();
});

describe("météo et quartier", () => {
  it("la météo d'un jour, puis d'un autre", async () => {
    const r = await poser("quel temps fera-t-il samedi");
    expect(r.blocs[0]!.texte).toBe("Chez Nino, samedi 26/12 : Pluie, de 4° à 9°, 4 mm de pluie.");
    expect(r.blocs[0]!.certitude).toBe("partielle");
    expect((await poser("et dimanche ?", A.ctx, r)).blocs[0]!.texte).toMatch(/27\/12 : Soleil/);
    expect((await un("il va pleuvoir ce week-end ?")).texte).toBe("De la pluie 1 jour sur 2.");
  });
  it("un jour sans prévision est dit, et un autre restaurant n'a rien", async () => {
    expect((await un("météo du 15 janvier")).certitude).toBe("absente");
    expect((await un("quel temps fera-t-il samedi", B.ctx)).certitude).toBe("absente");
  });
  it("le froid de la chambre froide n'est pas la météo", async () => {
    expect((await un("il fait froid dans la chambre froide")).sujet).toBe("haccp");
  });
  it("les événements proches, et ce qui n'est pas couvert", async () => {
    const b = await un("y a-t-il un événement dans le quartier ce week-end");
    expect(b.texte).toBe("1 événement à moins d'un kilomètre.");
    expect(b.tableau!.lignes).toEqual([["samedi 26/12", "Concert fictif", "Salle fictive", "350 m"]]);
    expect((await un("un événement dans le quartier ?", B.ctx)).certitude).toBe("absente");
  });
});

describe("dates de l'État", () => {
  it("la prochaine TVA et l'URSSAF, sans montant inventé", async () => {
    expect((await un("quand payer la TVA")).texte).toMatch(
      /^Déclaration et paiement de la TVA .* : le \w+ 19\/01\/2027/,
    );
    const b = await un("combien on doit à l'URSSAF");
    expect(b.texte).toMatch(/15\/01\/2027\. Le montant exact n'est pas dans ALTAIR/);
    expect(b.certitude).toBe("partielle");
  });
  it("un réglage manquant est nommé, jamais une date inventée", async () => {
    const b = await un("quand payer la TVA", B.ctx);
    expect(b.certitude).toBe("absente");
    expect(b.aSavoir!.join(" ")).toMatch(/régime et jour d'échéance de la TVA/);
  });
  it("sans le droit, aucune date", async () => {
    expect((await un("quand payer la TVA", seul(["sales.view", "ai.use"] as Permission[]))).sujet).toBe("refus");
  });
  it("le contrôle sanitaire publié par l'État", async () => {
    expect((await un("j'ai déjà eu un contrôle sanitaire ?")).texte).toBe(
      "Dernier contrôle publié : satisfaisant, le 14/09/2026.",
    );
    expect((await un("j'ai déjà eu un contrôle sanitaire ?", B.ctx)).certitude).toBe("absente");
  });
});

describe("caisse", () => {
  it("tickets, articles et remises ont leur propre compte", async () => {
    expect(plat((await un("combien de tickets hier")).texte)).toBe("2 tickets, 30,00 € TTC par ticket.");
    expect((await un("combien d'articles vendus hier")).texte).toBe("6 articles vendus.");
    const remises = await un("combien de remises hier");
    expect(plat(remises.texte)).toBe("5,00 € TTC de remises.");
    expect(remises.aSavoir!.join(" ")).toMatch(/offerts ne sont pas/);
    expect((await un("annulations en caisse hier")).texte).toMatch(/Je ne vois pas les tickets annulés/);
  });
  it("aucune vente : dit, sans zéro", async () => {
    for (const q of ["combien de tickets hier", "combien d'articles vendus hier", "combien de remises hier"])
      expect((await un(q, B.ctx)).texte, q).toBe("Je n'ai aucune vente sur cette période.");
  });
  it("le samedi en général, et non le dernier samedi", async () => {
    const b = await un("quel est mon panier moyen le samedi");
    expect(b.portee).toMatch(/^du 26 octobre au 20 décembre 2026/);
    expect(plat(b.texte)).toMatch(/^30,00 € TTC par couvert en moyenne le samedi/);
    expect((await un("mon ticket moyen samedi dernier")).portee).toMatch(/19 décembre/);
  });
  it("la meilleure journée est une date", async () => {
    expect(plat((await un("ma meilleure journée de l'année")).texte)).toBe(
      "Votre meilleure journée : samedi 19/12/2026, 60,00 € HT.",
    );
    expect((await un("ma pire journée du mois")).titre).toBe("Journées les plus faibles");
  });
  it("en avance sur l'an dernier compare la même durée", async () => {
    expect((await un("est-ce que je suis en avance sur l'année dernière")).portee).toMatch(/2026/);
  });
});

describe("tournures parlées", () => {
  it.each([
    ["qui finit sa période d'essai bientôt", "equipe_jour"],
    ["est-ce que tout le monde a pointé hier", "retards"],
    ["qui a le plus d'heures cette semaine", "absences"],
    ["quels salariés n'ont pas pris leurs congés", "absences"],
    ["combien de personnes demain midi", "reservations"],
    ["quels jours je manque de personnel la semaine prochaine", "planning_propose"],
    ["quels produits je perds le plus", "stock"],
    ["combien il me reste à payer avant fin décembre", "a_payer"],
    ["la plus grosse dépense du mois", "charges"],
    ["combien coûte Alex par mois", "page"],
    ["quand tombent les salaires", "incompris"],
    ["combien me coûte Uber Eats", "incompris"],
    ["combien de vues instagram", "incompris"],
  ])("%s", async (q, sujet) => {
    expect((await un(q)).sujet).toBe(sujet);
  });
  it("les contrôles oubliés d'hier, et non les contrôles faits", async () => {
    expect((await un("quels contrôles HACCP ont été oubliés hier")).titre).toBe("Contrôles HACCP oubliés");
  });
  it("le coût d'une heure sans heures ni salaires n'est pas inventé", async () => {
    const b = await un("combien coûte une heure de travail");
    expect(b.titre).toBe("Coût d'une heure de travail");
    expect(b.certitude).toBe("absente");
  });
  it("charges fixes : les salaires n'y sont pas", async () => {
    expect((await un("combien de charges fixes par mois")).titre).toBe("Charges fixes");
  });
});

describe("comparaisons parlées", () => {
  it("« mieux qu'hier » compare aujourd'hui à hier, et non hier à lui-même", async () => {
    expect((await un("on a fait mieux qu'hier ?")).portee).toMatch(/mercredi 23 décembre 2026/);
  });
  it("« dépasse celui de novembre » : le mois en cours face à novembre", async () => {
    expect((await un("mon chiffre d'affaires dépasse-t-il celui de novembre")).portee).toMatch(/décembre 2026/);
  });
  it("« si je ferme le samedi » : tous les samedis", async () => {
    expect((await un("combien j'économise si je ferme le samedi")).titre).toBe("Ventes par jour de la semaine");
  });
  it("une question polie reste une question", async () => {
    expect((await un("bonjour, combien de tickets hier")).sujet).toBe("caisse");
    expect((await un("bonjour")).sujet).toBe("politesse");
  });
});

describe("registres d'hygiène", () => {
  let hotte: string, frigo: string;
  beforeAll(async () => {
    const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Cuisine" });
    const t = { zoneId: zone.id, frequency: "semaine" as const, method: null };
    hotte = (await saveCleaningTask(A.ctx, null, { ...t, name: "Hotte et filtres" })).id;
    await saveCleaningTask(A.ctx, null, { ...t, name: "Chambre froide" });
    await db.insert(schema.cleaningRecords).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      taskId: hotte,
      doneAt: new Date("2026-12-18T21:30:00Z"),
      recordedBy: A.ctx.userId,
    });
    const appareil = (name: string) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      name,
      kind: "refrigerateur" as const,
      createdBy: A.ctx.userId,
      tempMin: "0",
      tempMax: "4",
    });
    const [a, b] = await db
      .insert(schema.equipment)
      .values([appareil("Frigo bar"), appareil("Chambre froide positive")])
      .returning();
    frigo = a!.id;
    const releve = (equipmentId: string, temperature: string, conform: boolean, readAt: string) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      equipmentId,
      temperature,
      conform,
      correctiveAction: conform ? null : "Porte refermée",
      readAt: new Date(readAt),
      recordedBy: A.ctx.userId,
    });
    await db
      .insert(schema.temperatureReadings)
      .values([
        releve(frigo, "3.2", true, "2026-12-22T09:00:00Z"),
        releve(frigo, "7.5", false, "2026-12-23T08:00:00Z"),
        releve(b!.id, "2.0", true, "2026-12-23T08:05:00Z"),
      ]);
  });

  it("« quand a été nettoyée la hotte » : la date notée, à l'heure de Paris, sans nom de personne", async () => {
    const b = await un("quand a été nettoyée la hotte");
    expect(b.texte).toBe("Hotte et filtres : dernier nettoyage noté le vendredi 18/12/2026 à 22:30.");
    expect(b.certitude).toBe("sure");
  });
  it("un poste jamais noté, un poste inconnu : dit sans inventer", async () => {
    expect((await un("quand a-t-on nettoyé la chambre froide")).texte).toBe(
      "Aucun nettoyage n'est noté pour « Chambre froide ».",
    );
    expect((await un("quand a été nettoyée la hotte", B.ctx)).texte).toBe(
      "Aucun plan de nettoyage n'est créé dans ALTAIR.",
    );
  });
  it("les températures relevées, un écart en premier", async () => {
    const b = await un("température des frigos ce matin");
    expect(plat(b.texte)).toBe("2 appareils relevés aujourd'hui sur 2. Derniers relevés : 1 hors limites.");
    expect(b.tableau!.lignes[0]!.slice(0, 2)).toEqual(["Frigo bar", "7,5 °C"]);
    expect((await un("température de la chambre froide")).texte).toMatch(
      /^Chambre froide positive : 2,0 °C, relevé le mercredi 23\/12\/2026 à 09:05\. C'est dans les limites\.$/,
    );
    expect((await un("température des frigos hier")).tableau!.lignes).toEqual([
      ["Frigo bar", "1", "3,2 °C", "3,2 °C", "0"],
    ]);
  });
  it("sans le droit HACCP, rien n'est lu", async () => {
    for (const q of ["quand a été nettoyée la hotte", "température des frigos ce matin"])
      expect((await un(q, seul(["sales.view", "ai.use"] as Permission[]))).sujet).toBe("refus");
  });
});

describe("un produit, un plat", () => {
  it("les ventes d'un produit par jour, avec la moyenne par jour ouvert", async () => {
    const nom = (await un("produits les plus vendus")).tableau!.lignes[0]![0]!;
    const b = await un(`combien de ${nom} vendus par jour ce mois-ci`);
    expect(b.texte).toMatch(/En moyenne .* par jour ouvert/);
    expect(b.tableau!.colonnes).toEqual(["Jour", "Quantité", "CA HT"]);
  });
  it("la marge d'un plat précis n'est jamais celle du restaurant", async () => {
    for (const q of ["marge sur le café gourmand", "combien me rapporte un burger"]) {
      const b = await un(q);
      expect(b.sujet).toBe("plats");
      expect(b.certitude).toBe("absente");
    }
    expect((await un("quelle est ma marge")).sujet).toBe("marge");
  });
});

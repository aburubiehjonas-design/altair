/** IA.LTAIR : météo, quartier, dates de TVA et d'URSSAF, contrôle sanitaire, tickets et remises (contre-audit du 24/12/2026). */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext, Permission } from "@/lib/auth/permissions";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { repondre } from "@/lib/services/steering/ialtair";
import type { Reponse } from "@/lib/ialtair/reponse";
import { addDaysIso } from "@/lib/reports/period";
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
  it("une limite en degrés garde la période et l'appareil demandés", async () => {
    for (const q of [
      "combien de fois le frigo a dépassé 4 degrés en novembre",
      "combien de fois le frigo a dépassé 4,5 degrés en novembre 2026",
    ]) {
      const b = await un(q);
      expect(b.portee, q).toContain("novembre 2026");
      expect(b.titre, q).toBe("Températures : frigo");
    }
  });
  it("un seuil sous zéro garde son signe", async () => {
    // « Dépassé −15 degrés » cherchait au-dessus de +15 (C01-586).
    const b = await un("combien de fois la chambre froide a dépassé -15 degrés en décembre");
    expect(plat(b.texte)).toMatch(/^\d+ relevés? au-dessus de −15 °C/);
    expect(plat((await un("combien de fois la chambre froide a dépassé 15 degrés en décembre")).texte)).toMatch(
      /^Aucun relevé au-dessus de 15 °C/,
    );
    // Sans « degrés » ni période : les relevés des 30 derniers jours, pas la tournée du jour.
    expect((await un("combien de fois la chambre froide a dépassé -15")).titre).toMatch(/^Températures/);
    // Un appareil qui monte maintenant : la consigne de sécurité, jamais un décompte.
    for (const q of ["le frigo est passé au dessus de 8", "le congélateur est monté à plus de -5 cette nuit"]) {
      expect((await un(q)).texte, q).toMatch(/hors limite/);
    }
  });
  it("le HACCP est-il obligatoire ? La règle, pas les contrôles du jour", async () => {
    for (const q of ["le haccp est-il obligatoire", "pms obligatoire", "les relevés de température sont obligatoires"])
      expect((await un(q)).titre, q).toBe("Le HACCP est-il obligatoire ?");
    expect((await un("qui est obligé de signer le PMS")).titre).not.toBe("Le HACCP est-il obligatoire ?");
    expect((await un("la formation haccp est obligatoire")).titre).not.toBe("Le HACCP est-il obligatoire ?");
  });
  it("la crème solaire n'est pas un aliment", async () => {
    expect((await un("combien de temps garder la crème solaire")).titre).toBe("Garder un produit non alimentaire");
    // Contre-audit du tour 165 : la durée d'un geste n'est pas une durée de conservation.
    for (const q of [
      "combien de temps laisser le dégraissant sur la hotte",
      "combien de temps se laver les mains au savon",
    ])
      expect((await un(q)).titre, q).not.toBe("Garder un produit non alimentaire");
    expect((await un("combien de temps rincer une brûlure")).titre).toBe("Une brûlure à soigner tout de suite");
    expect((await un("on a refusé quoi comme congés")).titre).toBe("Absences");
    expect((await un("combien de temps garder la crème fraîche")).titre).toBe("Conserver un produit");
  });
  it("les températures relevées, un écart en premier", async () => {
    const b = await un("température des frigos ce matin");
    expect(plat(b.texte)).toBe("2 appareils relevés aujourd'hui sur 2. Derniers relevés : 1 hors limites.");
    expect(b.tableau!.lignes[0]!.slice(0, 2)).toEqual(["Frigo bar", "7,5 °C"]);
    // « Température anormale », « le frigo a eu un problème » : l'appareil hors limites est nommé (CA15-28).
    for (const q of [
      "il y a eu une température anormale cette semaine",
      "une température anormale cette semaine",
      "des soucis de froid ces derniers jours ?",
      "le frigo a eu un problème",
    ])
      expect(plat((await un(q)).texte)).toMatch(/hors limites\. Le dernier : Frigo bar, 7,5 °C/);
    // Un problème annoncé : mesurer maintenant, puis les relevés d'avant (CA15-89).
    expect((await un("le frigo a eu un problème")).texte).toMatch(/^Mesurez d'abord la température maintenant/);
    expect((await un("température de la chambre froide")).texte).toMatch(
      /^Chambre froide positive : 2,0 °C, relevé le mercredi 23\/12\/2026 à 09:05\. C'est dans les limites\.$/,
    );
    // Le lendemain matin, rien n'est relevé : le dernier relevé connu est annoncé comme tel (C01-585).
    const demain = new Date(NOW.getTime() + 86_400_000);
    expect(
      (await repondre(A.ctx, "température de la chambre froide ce matin", vue, null, demain)).blocs[0]!.texte,
    ).toMatch(/^Aucun relevé aujourd'hui\. Le dernier connu : Chambre froide positive : 2,0 °C/);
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

/** Une vente fictive par jour, au montant HT voulu. */
async function vendre(ctx: AccessContext, site: string, jours: { day: string; ht: number }[]) {
  const base = { organizationId: ctx.organizationId, establishmentId: site };
  const [lot] = await db
    .insert(schema.salesImportBatches)
    .values({
      ...base,
      source: "csv",
      fileName: "pluie.csv",
      fileSha256: "pluie",
      rowCount: jours.length,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: "2026-08-01",
      periodTo: "2026-12-22",
      status: "completed",
      importedBy: ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  await db.insert(schema.salesEntries).values(
    jours.map((j, i) => ({
      ...base,
      batchId: lot!.id,
      businessDate: j.day,
      ticketRef: `P${i}`,
      formatVersion: 2,
      product: "Plat",
      quantity: "1",
      amountHt: `${j.ht}.00`,
      amountTtc: `${j.ht}.00`,
      vatAmount: "0.00",
      covers: 1,
      vatRate: "0.1000",
      rowHash: `pluie-${i}`,
    })),
  );
}

describe("liaisons, acomptes, pluie", () => {
  it("Pennylane non relié, puis relié, puis en erreur, sans recopier l'erreur ni la clé", async () => {
    expect((await un("est-ce que pennylane est relié")).texte).toBe("Pennylane n'est pas relié à ALTAIR.");
    expect((await un("est-ce que ma caisse est connectée")).texte).toBe("Aucune caisse n'est reliée à ALTAIR.");
    await db.insert(schema.integrationConnections).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      provider: "pennylane",
      status: "connected",
      secretEnc: "cle-fictive",
      lastSyncAt: new Date("2026-12-23T08:30:00Z"),
    });
    const b = await un("quand pennylane a été synchronisé");
    expect(b.texte).toMatch(/^Pennylane : en bonne santé\./);
    expect(plat(b.points!.join(" "))).toMatch(/Dernière lecture réussie : 23 déc.*09:30/);
    await db
      .update(schema.integrationConnections)
      .set({ status: "error", consecutiveFailures: 2, lastError: "refus-interne-42" })
      .where(eq(schema.integrationConnections.organizationId, A.ctx.organizationId));
    const e = await un("pourquoi pennylane ne marche plus");
    expect(e.texte).toMatch(/^Pennylane : en erreur/);
    expect(JSON.stringify(e)).not.toMatch(/refus-interne-42|cle-fictive/);
    expect((await un("est-ce que pennylane est relié", B.ctx)).texte).toBe("Pennylane n'est pas relié à ALTAIR.");
    expect((await un("est-ce que pennylane est relié", seul(["ai.use"] as Permission[]))).sujet).toBe("refus");
  });
  it("la date des salaires n'est jamais inventée", async () => {
    expect((await un("quand est-ce que je dois payer les salaires")).titre).toBe("Date des salaires");
    expect((await un("combien de salaires à payer ce mois-ci")).sujet).toBe("personnel");
  });
  it("les acomptes : comptes et montants, aucun nom", async () => {
    const [e] = await db.select().from(schema.employees).where(eq(schema.employees.establishmentId, est));
    const ligne = (amount: string, status: "demande" | "accepte", paidOn: string | null) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      employeeId: e!.id,
      kind: "acompte",
      monthFrom: "2026-12",
      monthTo: "2026-12",
      amount,
      status,
      paidOn,
      createdBy: A.ctx.userId,
    });
    await db
      .insert(schema.payrollDeductions)
      .values([ligne("150", "demande", null), ligne("200.50", "accepte", "2026-12-15")]);
    const b = await un("combien d'acomptes versés");
    expect(plat(b.texte)).toBe("1 demande à traiter. 1 acompte versé, pour 200,50 €.");
    expect(JSON.stringify(b)).not.toMatch(/Alex/);
    expect((await un("qui a demandé un acompte", seul(["team.view", "ai.use"] as Permission[]))).sujet).toBe("refus");
  });
  it("la pluie se compare au même jour de la semaine, et se tait sans assez de jours", async () => {
    expect((await un("est-ce que la pluie fait baisser mon chiffre")).certitude).toBe("absente");
    const co = (await createCompany(B.ctx, { legalName: "Averse SAS" })).id;
    const site = (await createEstablishment(B.ctx, { companyId: co, name: "Averse" })).id;
    const place = "48.8000,2.3000";
    await db.insert(schema.weatherPlaces).values({ place, lat: "48.8000", lng: "2.3000", department: "75" });
    await db.update(schema.establishments).set({ weatherPlace: place }).where(eq(schema.establishments.id, site));
    // Mardis et samedis : pluie une semaine sur deux, et surtout le samedi, qui vend cinq fois plus.
    const jours = Array.from({ length: 16 }, (_, i) => i).flatMap((i) => [
      { day: addDaysIso("2026-08-04", i * 7), ht: i % 4 === 0 ? 80 : 100, pluie: i % 4 === 0 },
      { day: addDaysIso("2026-08-08", i * 7), ht: i % 2 === 0 ? 400 : 500, pluie: i % 2 === 0 },
    ]);
    await db.insert(schema.weatherDays).values(
      jours.map((j) => ({
        place,
        day: j.day,
        kind: "observe",
        tMin: "10",
        tMax: "20",
        rainMm: j.pluie ? "4.0" : "0.0",
      })),
    );
    await vendre(B.ctx, site, jours);
    const b = await un("combien on fait quand il pleut", B.ctx);
    expect(b.texte).toBe("Les jours de pluie, vous faites 20 % de moins que les mêmes jours secs.");
    expect(b.certitude).toBe("partielle");
  });
});

describe("questions du quotidien, 24/12/2026", () => {
  it("chaque question reçoit sa réponse ou sa limite, jamais un chiffre voisin", async () => {
    for (const [q, titre] of [
      ["est-ce que je suis ouvert demain", "Ouvert ou fermé"],
      ["combien de tables j'ai", "Tables de la salle"],
      ["combien coûte un extra", "Coût d'un extra"],
      ["quel fournisseur est le plus cher", "Comparer les fournisseurs"],
      ["quand envoyer les heures au comptable", "Heures pour le comptable"],
      ["quel serveur a fait le plus d'heures", "Heures de travail : équipe salle"],
      ["quel est mon plat le plus cher", "Prix de la carte"],
      ["quelle est la meilleure heure pour fermer", "Ventes par heure"],
    ] as const)
      expect((await un(q)).titre, q).toBe(titre);
    // C07-198 : les jours fermés sont un réglage d'ALTAIR, la réponse dit où les lire.
    expect((await un("on est fermé quel jour ?")).liens?.map((l) => l.href)).toEqual(["/administration/jours"]);
    expect((await poser("mon loyer représente combien du CA")).blocs.map((b) => b.sujet)).toEqual(["charges"]);
    expect((await un("combien de repas servis hier")).texte).not.toMatch(/isoler/);
  });
});

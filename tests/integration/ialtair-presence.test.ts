/** IA.LTAIR : heures d'une personne, retards, repos, réservations, hausse d'un produit (contre-audit du 24/12/2026). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { ROLE_PERMISSIONS, type AccessContext } from "@/lib/auth/permissions";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { recordLoss } from "@/lib/services/purchasing/stocks-pertes";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { addExpiryLot } from "@/lib/services/haccp/stock-expiry";
import { addReview } from "@/lib/services/marketing/reputation";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { createEmployee } from "@/lib/services/team/team";
import { monthPlanningData } from "@/lib/services/team/planning-export-mois";
import { cpMonthly } from "@/lib/services/team/rh-overview";
import { listEmployees } from "@/lib/services/team/team-lecture";
import { repondre } from "@/lib/services/steering/ialtair";
import type { Reponse } from "@/lib/ialtair/reponse";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-23T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let est: string, beurre: string;
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;

const poser = (q: string, avant: Reponse | null = null, ctx = A.ctx) =>
  repondre(ctx, q, vue, avant?.contexte ?? null, NOW);
const un = async (q: string, avant: Reponse | null = null) => (await poser(q, avant)).blocs[0]!;
const personnes = (b: Reponse["blocs"][number]) => (b.tableau?.lignes ?? []).map((l) => l[0]);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Présence");
  B = await makeTenant("Voisin");
  const co = (await createCompany(A.ctx, { legalName: "Présence SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Chez Nino" })).id;
  const embaucher = async (firstName: string) =>
    (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: "2026-01-05",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
  const mael = await embaucher("Maël"),
    alex = await embaucher("Alex");
  await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName: "Sacha",
    birthName: "Fictif",
    contract: {
      kind: "cdd",
      startDate: "2026-11-02",
      endDate: "2027-01-04",
      cddReason: "accroissement",
      position: "Serveur",
      weeklyHours: "35",
      hourlyRateGross: "13",
    } as never,
  });
  const shift = (employeeId: string, date: string) =>
    createShift(A.ctx, {
      establishmentId: est,
      employeeId,
      date,
      startTime: "10:00",
      endTime: "15:00",
      breakMinutes: 0,
    });
  for (const d of ["2026-12-15", "2026-12-16", "2026-12-24"]) await shift(mael, d);
  await shift(alex, "2026-12-16");
  const pointer = (employeeId: string, day: string, kind: "in" | "out", hhmm: string) =>
    db.insert(schema.clockEvents).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      employeeId,
      day,
      kind,
      at: new Date(`${day}T${hhmm}:00+01:00`),
      source: "borne",
      status: "ok",
      createdBy: A.ctx.userId,
    });
  await pointer(mael, "2026-12-15", "in", "10:20");
  await pointer(mael, "2026-12-15", "out", "15:20");
  await pointer(alex, "2026-12-16", "in", "10:00");
  await pointer(alex, "2026-12-16", "out", "15:00");

  await db.insert(schema.reservations).values(
    (
      [
        ["12:30", 2, "confirmee"],
        ["20:00", 4, "confirmee"],
        ["20:30", 3, "en_attente"],
        ["21:00", 9, "annulee"],
      ] as const
    ).map(([time, covers, status], i) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      day: "2026-12-26",
      time,
      startsAt: new Date(`2026-12-26T${time}:00+01:00`),
      endsAt: new Date(`2026-12-26T23:59:00+01:00`),
      covers,
      status,
      name: `Client ${i}`,
      createdBy: A.ctx.userId,
    })) as never,
  );

  beurre = (await createProduct(A.ctx, { name: "Beurre doux", unit: "kg", category: "food", catalogPriceHt: "9" })).id;
  const fournisseur = (await createSupplier(A.ctx, { name: "Primeur Fictif" })).id;
  for (const [numero, date, prix] of [
    ["P-1", "2026-11-06", "8"],
    ["P-2", "2026-12-04", "10"],
  ] as const)
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: fournisseur,
      invoiceNumber: numero,
      invoiceDate: date,
      lines: [
        {
          label: "Beurre doux",
          quantity: "2",
          unit: "kg",
          unitPriceHt: prix,
          vatRate: "5,5",
          category: "food",
          trackPrice: true,
        },
      ] as never,
    });
});
afterAll(async () => {
  await pool.end();
});

describe("heures de travail", () => {
  it("heures d'une personne : refusées à qui n'a pas le droit de voir les pointages (C13-025)", async () => {
    const permissions = new Set([...ROLE_PERMISSIONS.manager].filter((p) => p !== "clock.view"));
    const r = await poser("combien d'heures a fait Maël la semaine dernière", null, {
      ...A.ctx,
      role: "manager",
      permissions,
    });
    expect(r.blocs[0]).toMatchObject({ sujet: "refus" });
    expect(JSON.stringify(r)).not.toMatch(/\d+ h/);
  });
  it("celles de la personne nommée, et non la masse salariale", async () => {
    const r = await poser("combien d'heures a fait Maël la semaine dernière");
    // 5 h pointées le 15, 5 h prévues le 16 sans pointage : le dire, et ne pas se dire sûr.
    expect(r.blocs[0]!.texte).toBe("Maël Fictif : 10 h sur 2 jours.");
    expect(r.blocs[0]!.certitude).toBe("partielle");
    expect(r.blocs[0]!.aSavoir?.join(" ")).toContain("1 journée comptée d'après le planning");
    expect((await un("combien d'heures a travaillé Alex la semaine dernière")).certitude).toBe("sure");
    expect((await un("et le mois dernier ?", r)).texte).toMatch(/^Aucune heure/);
  });
  it("toute l'équipe, et une personne inconnue", async () => {
    const b = await un("combien d'heures a fait l'équipe la semaine dernière");
    expect(b.texte).toBe("15 h en tout pour 2 personnes.");
    expect((await un("combien d'heures a fait Zoé")).texte).toBe(
      "Je ne trouve personne du nom de « Zoe » dans votre équipe.",
    );
  });
  it("le nom compte où qu'il soit dans la phrase", async () => {
    for (const q of ["combien d'heures Maël fait en décembre", "heures travaillées par Maël en décembre"])
      expect((await un(q)).texte, q).toBe("Maël Fictif : 10 h sur 2 jours.");
  });
  it("une autre organisation ne voit personne", async () => {
    const b = (await poser("combien d'heures a fait Maël", null, B.ctx)).blocs[0]!;
    expect(b.texte).not.toContain("Fictif");
  });
});

describe("retards", () => {
  it("à une date passée, d'après les pointages", async () => {
    const b = await un("qui était en retard le 15 décembre");
    expect(b.titre).toBe("Retards de l'équipe");
    expect(b.tableau!.lignes).toEqual([["Maël Fictif", "20 min", "15/12/2026", "10:00", "10:20"]]);
    expect((await un("qui était en retard le 16 décembre")).texte).toMatch(/^Aucune arrivée en retard/);
  });
  it("sans pointage, il ne conclut pas", async () => {
    for (const q of ["qui est en retard aujourd'hui", "qui n'a pas pointé ce matin"])
      expect((await un(q)).certitude, q).toBe("absente");
    expect((await un("qui sera en retard demain")).certitude).toBe("absente");
  });
  it("une personne nommée", async () => {
    expect((await un("Maël est souvent en retard ?")).tableau!.lignes).toHaveLength(1);
    expect((await un("Alex est souvent en retard ?")).texte).toMatch(/^Aucune arrivée en retard/);
    expect((await un("Sacha est souvent en retard ?")).certitude).toBe("absente");
  });
  it("les factures en retard restent des factures", async () => {
    expect((await un("j'ai des factures en retard ?")).sujet).toBe("a_payer");
  });
});

it("ça m'a coûté combien, après les heures d'une personne : jamais le chiffre d'affaires (CA15-35)", async () => {
  for (const q of [
    "Combien d'heures a fait Alex la semaine dernière",
    "Alex a fait combien d'heures la semaine dernière",
  ]) {
    const avant = (await repondre(A.ctx, q, vue, null, NOW)).contexte;
    const b = (await repondre(A.ctx, "ça m'a coûté combien", vue, avant, NOW)).blocs[0]!;
    expect(b.titre, q).toBe("Salaire d'une personne");
  }
});

describe("repos", () => {
  it("les personnes sans horaire ce jour-là, et non la règle des 11 h", async () => {
    for (const q of ["qui est off demain", "qui est en repos demain", "qui ne travaille pas demain"])
      expect(personnes(await un(q)), q).toEqual(["Alex Fictif", "Sacha Fictif"]);
    // Sur plusieurs jours : chacun et ses jours sans horaire, et non la seule journée d'aujourd'hui.
    const semaine = await un("qui est en repos cette semaine");
    expect(semaine.portee).toContain("du 21 au 27 décembre 2026");
    expect(semaine.texte).toMatch(/au moins un jour sans horaire, sur \d+ jours? planifiés?/);
    expect(semaine.tableau?.colonnes).toEqual(["Personne", "Jours sans horaire"]);
    expect((await un("combien d'heures de repos entre deux shifts")).texte).toMatch(/11 h/);
  });
  it("un jour sans planning", async () => {
    expect((await un("qui est off dimanche")).certitude).toBe("absente");
  });
});

describe("réservations", () => {
  it("le nombre de réservations, et non un CA prévu", async () => {
    expect((await un("combien de réservations samedi")).texte).toBe(
      "3 réservations pour 9 couverts, dont 1 à confirmer.",
    );
    const r = await poser("combien de clients ont réservé samedi soir");
    expect(r.blocs).toHaveLength(1);
    expect(r.blocs[0]!.texte).toBe("2 réservations le soir pour 7 couverts, dont 1 à confirmer.");
    expect((await un("combien de réservations demain")).certitude).toBe("partielle");
    expect((await un("combien de no show ce mois-ci")).texte).toMatch(/^Aucune table notée/);
    // Une date passée cette année, et non dans un an.
    expect((await un("qui a réservé le 10 décembre")).portee).toBe("jeudi 10 décembre 2026");
  });
});

describe("prix d'un produit", () => {
  it("« a augmenté ? » compare au dernier achat du même produit", async () => {
    for (const q of ["le prix du beurre a augmenté ?", "le beurre a augmenté ?"]) {
      const r = await poser(q);
      expect(r.blocs, q).toHaveLength(1);
      expect(r.blocs[0]!.texte, q).toMatch(/^En hausse de 25 % depuis l'achat du 06\/11\/2026/);
    }
    expect((await un("le prix du saumon a augmenté ?")).texte).toMatch(/Je ne trouve pas de produit « saumon »/);
  });
  it("« la masse salariale a augmenté ? » ne parle pas des fournisseurs", async () => {
    expect((await poser("la masse salariale a augmenté ?")).blocs.map((b) => b.sujet)).toEqual(["personnel"]);
  });
});

it("« mes ventes ont augmenté ? » parle des ventes", async () => {
  const sujet = async (q: string) => (await poser(q)).blocs.map((b) => b.sujet);
  expect(await sujet("mes ventes ont augmenté ?")).toEqual(["ca"]);
  expect(await sujet("mon loyer a augmenté ?")).toEqual(["charges"]);
  expect(await sujet("mes clients ont baissé ?")).toEqual(["couverts"]);
  expect(await sujet("quels prix ont augmenté")).toEqual(["hausses"]);
});

it("le nombre d'avis demandé vient en premier", async () => {
  for (const [rating, i] of [5, 4, 1].map((r, i) => [r, i] as const))
    await addReview(
      A.ctx,
      { establishmentId: est, source: "google", rating, reviewedOn: "2026-12-1" + i, comment: `Avis ${i}` } as never,
      "2026-12-23",
    );
  expect((await un("combien d'avis négatifs")).texte).toMatch(/^1 mauvais avis \(1 ou 2 étoiles\) sur 3 reçus/);
  expect((await un("combien d'avis positifs")).texte).toMatch(/^2 bons avis/);
  expect((await un("combien d'avis 5 étoiles")).texte).toMatch(/^1 avis à 5 étoiles sur 3 reçus/);
  expect((await un("combien d'avis à 1 ou 2 étoiles en décembre")).texte).toMatch(/^3 avis reçus .*, dont 1 mauvais\./);
  expect((await un("avis à 5 étoiles en décembre")).texte).toMatch(/^3 avis reçus .*, dont 1 à 5 étoiles\./);
});

describe("ce qu'il ne donne pas", () => {
  it("mots de passe et pourboires", async () => {
    expect((await un("donne moi le mot de passe de Alex")).texte).toMatch(/ne donne aucun mot de passe/);
    expect((await un("comment changer mon mot de passe")).liens?.[0]?.href).toBe("/profil");
    expect((await un("combien de pourboires hier")).texte).toMatch(/ne suit pas les pourboires/);
  });
});

describe("équipe : effectif, contrats, congés", () => {
  it("l'effectif et le nombre de personnes d'un service", async () => {
    expect((await un("combien de salariés j'ai")).texte).toBe("3 personnes dans votre équipe aujourd'hui.");
    expect((await un("combien de serveurs demain midi")).texte).toBe("1 personne prévue (midi, salle).");
  });
  it("les fins de contrat et les titres de séjour viennent des fiches", async () => {
    const r = await poser("quels contrats se terminent bientôt");
    expect(r.blocs[0]!.titre).toBe("Contrats de l'équipe");
    expect(r.blocs[0]!.tableau!.lignes[0]!.slice(0, 2)).toEqual(["Fin de CDD", "04/01/2027"]);
    const sejour = await poser("qui a un titre de séjour à renouveler");
    expect(sejour.blocs).toHaveLength(1);
    expect(sejour.blocs[0]!.titre).toBe("Titres de séjour à renouveler");
    const sans = {
      ...A.ctx,
      role: "custom",
      permissions: new Set(["ai.use", "team.view", "documents.view", "establishments.view"]),
    } as never;
    expect((await poser("qui a un titre de séjour à renouveler", null, sans)).blocs[0]!.certitude).toBe("absente");
  });
  it("le solde de congés d'une personne, et de toute l'équipe", async () => {
    expect((await un("combien de jours de congés reste-t-il à Maël")).texte).toMatch(/^Maël Fictif : [\d,]+ jours/);
    const r = await poser("solde de congés de l'équipe");
    expect(r.blocs.map((b) => b.titre)).toEqual(["Congés payés restants"]);
    expect(r.blocs[0]!.tableau!.lignes).toHaveLength(3);
  });
});

describe("achats, pertes, allergènes", () => {
  it("le fournisseur le plus cher : ses achats, et non les hausses", async () => {
    const r = await poser("quel fournisseur me coûte le plus cher");
    expect(r.blocs[0]!.texte).toMatch(/Premier fournisseur : Primeur Fictif/);
    // « Combien en novembre ? » : la même question, et non le CA.
    expect((await poser("combien en novembre ?", r)).blocs[0]!.sujet).toBe("achats");
  });
  it("les pertes notées, sans conclure quand il n'y en a pas", async () => {
    expect((await un("combien j'ai perdu en gaspillage")).texte).toMatch(/cela ne veut pas dire/);
    await recordLoss(A.ctx, {
      establishmentId: est,
      itemId: beurre,
      lossDate: "2026-12-10",
      quantity: "2",
      unit: "kg",
      reason: "casse",
    } as never);
    const b = await un("combien j'ai perdu en gaspillage");
    expect(b.titre).toBe("Pertes et gaspillage");
    expect(b.tableau!.lignes[0]![0]).toBe("Casse");
  });
  it("les allergènes d'un plat, sans jamais conclure « sans allergène »", async () => {
    await saveRecipe(A.ctx, null, {
      name: "Tarte fine",
      course: "dessert",
      portions: "4",
      sellingPriceTtc: "9",
      allergens: ["gluten"],
      lines: [{ itemId: beurre, quantity: "0.2", unit: "kg" }],
    } as never);
    const b = await un("quels allergènes dans la tarte fine");
    expect(b.texte).toMatch(/^Tarte fine : Gluten.*Liste incomplète/);
    expect(b.certitude).toBe("partielle");
    expect((await un("quels allergènes dans le couscous")).certitude).toBe("absente");
  });
});

describe("questions de chef, de comptable et de salarié (24/12/2026)", () => {
  it("« combien je paie de loyer » est une charge, et non un salaire", async () => {
    const b = await un("combien je paie de loyer");
    expect(b.sujet).toBe("charges");
    expect(b.titre).not.toBe("Salaire d'une personne");
    expect((await un("combien gagne Alex")).titre).toBe("Salaire d'une personne");
  });
  it("les horaires de la personne nommée, et d'elle seule", async () => {
    const demain = await un("à quelle heure finit Maël demain");
    expect(demain.texte).toBe("Maël Fictif travaille le 24/12/2026 de 10:00 à 15:00.");
    const passe = await un("Maël travaille quand la semaine dernière");
    expect(passe.tableau?.lignes).toHaveLength(2);
    expect((await un("Alex travaille quand cette semaine")).texte).toMatch(/^Aucun horaire prévu pour Alex Fictif/);
  });
  it("les congés à venir d'une personne, avec leurs dates, et le motif selon les droits", async () => {
    const [alex] = (await listEmployees(A.ctx, [est])).filter((x) => x.employee.firstName === "Alex");
    await setAbsence(A.ctx, {
      employeeId: alex!.employee.id,
      date: "2027-02-08",
      until: "2027-02-12",
      kind: "conge_paye",
    });
    const b = await un("quand est-ce que Alex est en congé");
    expect(b.texte).toMatch(/^Alex Fictif : .*cong.* du 08\/02\/2027 au 12\/02\/2027\.$/i);
    const limite: AccessContext = { ...A.ctx, role: "custom", permissions: new Set(["team.view"]) } as never;
    const vu = (await poser("quand est-ce que Alex est en congé", null, limite)).blocs[0]!;
    expect(vu.texte).toBe("Alex Fictif : absence du 08/02/2027 au 12/02/2027.");
    expect((await un("quand est-ce que Maël est en congé")).texte).toMatch(/^Aucune absence notée pour Maël/);
  });
  it("les dates limites du stock, et non les contrôles d'hygiène", async () => {
    expect((await un("quelles dlc arrivent")).texte).toMatch(/^Aucune date limite n'est suivie/);
    await addExpiryLot(A.ctx, {
      establishmentId: est,
      itemId: beurre,
      kind: "dlc",
      expiresOn: "2026-12-22",
      receivedOn: "2026-12-10",
      quantity: "2",
    } as never);
    const b = await un("quels produits vont périmer");
    expect(b.texte).toBe("1 produit à surveiller, dont 1 déjà périmé.");
    expect(b.tableau?.lignes[0]?.slice(0, 2)).toEqual(["Beurre doux", "22/12/2026"]);
    expect((await un("quel document va périmer")).sujet).toBe("documents");
  });
  it("le nombre de CDD et d'apprentis vient des contrats", async () => {
    expect((await un("combien de cdd j'ai")).texte).toMatch(/^1 /);
    expect((await un("combien d'apprentis j'ai")).texte).toBe("Personne dans votre équipe n'a ce type de contrat.");
  });
  it("les documents à signer, et non les fins de contrat", async () => {
    expect((await un("y a-t-il des contrats non signés")).titre).toBe("Documents à signer");
  });
  it("les avis de la période demandée", async () => {
    expect((await un("combien d'avis cette semaine")).texte).toMatch(
      /^Aucun avis reçu \(cette semaine\)\. Depuis le début : /,
    );
    expect((await un("combien d'avis du 10 au 12 décembre")).texte).toMatch(/^3 avis reçus/);
  });
  it("les heures supplémentaires comptées par semaine, et la règle quand on demande la règle", async () => {
    const [mael] = (await listEmployees(A.ctx, [est])).filter((x) => x.employee.firstName === "Maël");
    for (const j of [16, 17, 18, 19, 20])
      await createShift(A.ctx, {
        establishmentId: est,
        employeeId: mael!.employee.id,
        date: `2026-11-${j}`,
        startTime: "09:00",
        endTime: "17:00",
        breakMinutes: 0,
      });
    // 5 jours de 8 h : 40 h, soit 5 h au-delà d'un contrat de 35 h.
    const b = await un("combien d'heures sup en novembre");
    expect(b.texte).toBe("Maël Fictif : 5 h supplémentaires.");
    expect(b.certitude).toBe("partielle");
    expect(b.aSavoir!.join(" ")).toMatch(/5 journées comptées d'après le planning/);
    expect((await un("les heures sup d'Alex en novembre")).texte).toMatch(/^Aucune heure .* pour Alex Fictif/);
    expect((await un("combien d'heures sup")).sujet).toBe("definition");
    // C02-249 : un jour de congé payé dans la semaine compte dans le seuil, comme la paie (4 × 8 h + 7 h = 39 h).
    const id = mael!.employee.id;
    const lundi = (await db.select().from(schema.shifts).where(eq(schema.shifts.employeeId, id))).find(
      (s) => s.date === "2026-11-16",
    )!;
    await db.delete(schema.shifts).where(eq(schema.shifts.id, lundi.id));
    await setAbsence(A.ctx, { employeeId: id, date: "2026-11-16", kind: "conge_paye", part: "journee" });
    const conge = await un("combien d'heures sup en novembre");
    expect(conge.texte).toBe("Maël Fictif : 4 h supplémentaires.");
    expect(conge.aSavoir!.join(" ")).toMatch(/congé payé dans la semaine compte/);
    // Au forfait en jours, la durée d'origine reste au contrat mais aucune heure n'est supplémentaire.
    const C = schema.employeeContracts;
    await db.update(C).set({ timeMeasure: "jours" }).where(eq(C.employeeId, id));
    const forfait = await un("combien d'heures sup en novembre");
    expect(forfait.texte).toMatch(/^Aucune heure supplémentaire/);
    expect(forfait.aSavoir!.join(" ")).toMatch(/forfait en jours/);
    // C02-250 : partout, « forfait en jours » et non les anciennes heures du contrat.
    expect((await un("quel est le contrat de Maël")).texte).toMatch(/, forfait en jours\. /);
    const pleins = await un("combien de temps pleins j'ai");
    expect(pleins.tableau!.lignes.find((l) => l[0] === "Maël Fictif")![2]).toBe("Forfait en jours");
    expect(personnes(await un("les salariés à plus de 30 heures"))).not.toContain("Maël Fictif");
    const mois = await monthPlanningData(A.ctx, est, "2026-11");
    expect(mois.groups.flatMap((g) => g.rows).find((r) => r.name === "Maël Fictif")!.contract).toBe("Forfait");
    const cp = await cpMonthly(A.ctx, est, "2026-11", "2026-12-23");
    expect(cp.lines.find((l) => l.name === "Maël Fictif")!.subtitle).toMatch(/forfait en jours/);
    await db.update(C).set({ timeMeasure: "heures" }).where(eq(C.employeeId, id));
  });
  it("les pointages oubliés, sans nommer personne quand la pointeuse ne sert pas", async () => {
    // Le 16/12, Maël et Alex sont prévus ; seul Alex a pointé.
    const b = await un("qui a oublié de pointer le 16 décembre");
    expect(b.texte).toBe("1 journée prévue sans pointage.");
    expect(b.tableau?.lignes).toEqual([["Maël Fictif", "16/12/2026", "10:00"]]);
    // C02-252 : malade ce jour-là, le service resté au planning n'est pas un pointage oublié.
    const [mael] = (await listEmployees(A.ctx, [est])).filter((x) => x.employee.firstName === "Maël");
    await setAbsence(A.ctx, { employeeId: mael!.employee.id, date: "2026-12-16", kind: "maladie", part: "journee" });
    expect((await un("qui a oublié de pointer le 16 décembre")).texte).toBe("Toutes les personnes prévues ont pointé.");
    // C02-253 : un responsable qui gère les fiches lit le motif ici comme sur la page Absences ; un chef, non.
    const lire = (droits: string[]) =>
      poser("combien de jours de maladie a pris Maël en décembre", null, {
        ...A.ctx,
        role: "custom",
        permissions: new Set(droits),
      } as never);
    expect((await lire(["team.view", "team.manage"])).blocs[0]!.texte).toMatch(/^Maël Fictif : 1 jour/);
    expect((await lire(["team.view"])).blocs[0]!.texte).toMatch(/ne voit pas le motif/);
    await db
      .delete(schema.planningAbsences)
      .where(
        and(eq(schema.planningAbsences.employeeId, mael!.employee.id), eq(schema.planningAbsences.date, "2026-12-16")),
      );
    expect((await un("qui n'a pas pointé le 24 novembre")).certitude).toBe("absente");
    const limite: AccessContext = { ...A.ctx, role: "custom", permissions: new Set(["team.view"]) } as never;
    expect((await poser("qui a oublié de pointer le 16 décembre", null, limite)).blocs[0]!.sujet).toBe("refus");
  });
  it("les plannings signés, et non qui travaille", async () => {
    const b = await un("qui a signé son planning");
    expect(b.titre).toBe("Plannings signés");
    expect(b.texte).toMatch(/^0 planning signé sur 1 /);
  });
  it("les pannes signalées, et non les contrôles d'hygiène", async () => {
    expect((await un("quels frigos sont en panne")).texte).toMatch(/^Aucune panne signalée n'est en cours/);
    // Depuis le tour 41, un frigo qui vient de lâcher donne d'abord ce qu'il faut faire des produits.
    expect((await un("le frigo est en panne")).texte).toMatch(/^Gardez la porte fermée/);
    const four = await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Four mixte",
      kind: "four",
      tempTracked: false,
    } as never);
    await reportIssue(
      A.ctx,
      {
        equipmentId: (four as { id: string }).id,
        title: "Ne chauffe plus",
        severity: "bloquant",
      } as never,
      null,
    );
    const b = await un("quels équipements sont en panne");
    expect(b.sujet).toBe("pannes");
    expect(b.texte).toBe("1 panne signalée et pas encore réparée, dont 1 à l'arrêt.");
    expect(b.tableau?.lignes[0]?.[0]).toBe("Four mixte");
    expect((await un("quels entretiens à prévoir")).texte).toMatch(/^Aucune date d'entretien n'est notée/);
  });
  it("sans gluten : jamais affirmé, l'incomplet et les traces restent signalés", async () => {
    const b = await un("quels plats sont sans gluten");
    expect(b.titre).toBe("Allergène : Gluten");
    expect(b.certitude).toBe("partielle");
    expect(b.texte).toMatch(/Vérifiez en cuisine/);
    expect(b.aSavoir!.join(" ")).toMatch(/ne veut pas dire « sans »/);
    expect(JSON.stringify(b.tableau)).not.toMatch(/"Sans/);
  });
  it("le plus ancien, et le planning de la semaine : posé ou non", async () => {
    expect((await un("qui est le plus ancien de l'équipe")).texte).toMatch(/depuis le 05\/01\/2026\.$/);
    expect((await un("depuis quand Sacha travaille ici")).texte).toBe(
      "Sacha Fictif est dans l'équipe depuis le 02/11/2026.",
    );
    expect((await un("le planning de la semaine prochaine est-il fait")).texte).toMatch(/^Non : aucun horaire/);
    expect((await un("le planning de cette semaine est-il fait")).texte).toBe(
      "1 horaire posé. Il n'est pas encore publié à toute l'équipe.",
    );
  });
  it("le téléphone et l'anniversaire d'une personne ne sont pas écrits", async () => {
    for (const q of ["le numéro de téléphone de Maël", "c'est quand l'anniversaire de Maël"])
      expect((await un(q)).titre).toMatch(/^(?:Coordonnées|Anniversaires)$/);
  });
  it("les couverts prévus sont des réservations", async () => {
    expect((await un("combien de couverts prévus samedi")).sujet).toBe("reservations");
  });
  it("les clients fidèles : des comptes, sans aucun nom", async () => {
    const r = await poser("combien de clients fidèles");
    expect(r.blocs[0]!.sujet).toBe("clients");
    expect(r.blocs[0]!.certitude).toBe("absente");
    expect(JSON.stringify(r)).not.toMatch(/Client \d/);
  });
  it("les prix de la carte comparés à la marge visée", async () => {
    await saveRecipe(A.ctx, null, {
      name: "Gaufre fine",
      course: "dessert",
      portions: "1",
      sellingPriceTtc: "20",
      lines: [{ itemId: beurre, quantity: "0.1", unit: "kg" }],
    } as never);
    const b = await un("mes prix sont-ils trop bas");
    expect(b.titre).toBe("Prix de la carte");
    expect(b.tableau?.lignes.map((l) => l[0]) ?? []).not.toContain("Gaufre fine");
  });
  it("les factures elles-mêmes : la dernière, la plus grosse, au-delà d'un montant", async () => {
    expect((await un("ma dernière facture")).texte).toMatch(/^La plus récente : Primeur Fictif, le 04\/12\/2026/);
    expect((await un("dernière facture de la boucherie")).texte).toMatch(
      /^Je ne trouve pas de fournisseur « boucherie »/,
    );
    expect((await un("dernière facture du primeur")).texte).toMatch(/^La plus récente : Primeur Fictif/);
    expect((await un("factures de plus de 5000 euros en décembre")).texte).toMatch(
      /^Aucune facture d'achat de plus de/,
    );
    expect((await un("combien de factures en décembre")).texte).toMatch(/^1 facture, pour /);
    expect((await un("quelles factures dois-je payer")).sujet).toBe("a_payer");
  });
  it("le coût d'une recette, et le prix qui tient la marge visée", async () => {
    await saveRecipe(A.ctx, null, {
      name: "Pancake maison",
      course: "dessert",
      portions: "2",
      sellingPriceTtc: "5",
      lines: [{ itemId: beurre, quantity: "1", unit: "kg" }],
    } as never);
    // 1 kg de beurre à 9 € (prix catalogue le plus récent) pour 2 portions : 4,50 € ; 4,50 ÷ 0,30 × 1,10 = 16,50 €.
    const b = await un("à combien vendre mes pancakes");
    expect(b.texte.replace(/[\u00a0\u202f]/g, " ")).toBe(
      "Pancake maison : 4,50 € de marchandises par portion. Pour garder 70 % de marge, il se vend au moins 16,50 € TTC.",
    );
    expect(b.points!.join(" ")).toMatch(/en dessous/);
    expect((await un("combien coûte ma recette de licorne")).texte).toMatch(
      /^Je ne trouve pas de fiche technique « licorne »/,
    );
  });
  it("le réveillon est un soir précis", async () => {
    expect((await un("CA du réveillon de noël l'an dernier")).portee).toMatch(/24 décembre 2025/);
    expect((await un("prévision du CA pour le réveillon")).portee).toMatch(/31 décembre 2026/);
  });
  it("assez de monde : le planning, et non le stock", async () => {
    expect((await un("est-ce que j'ai assez de monde ce week-end")).sujet).toBe("planning_propose");
  });
});

describe("dates et sujets impossibles", () => {
  it("« le 31 » et « le 10 » sont des jours", async () => {
    expect((await un("combien on fera le 31")).portee).toBe("jeudi 31 décembre 2026");
    expect((await un("combien j'ai fait le 10")).portee).toBe("jeudi 10 décembre 2026");
  });
  it("« la TVA que je vais payer en janvier » est celle des ventes de décembre, et non de janvier dernier", async () => {
    const b = await un("combien de TVA je vais devoir payer en janvier");
    expect(b.portee).toBe("du 1er au 22 décembre 2026");
  });
  it("aucun chiffre par serveur", async () => {
    for (const q of ["quel serveur vend le plus", "quel est le CA par serveur"])
      expect((await un(q)).titre, q).toBe("Ventes par serveur");
  });
});

describe("tour 32 : ce qui répondait à côté", () => {
  it("les pertes, les commandes attendues et le paiement d'une charge", async () => {
    expect((await un("combien j'ai jeté ce mois-ci")).titre).toBe("Pertes et gaspillage");
    expect((await un("commande en attente de livraison")).sujet).toBe("livraisons");
    expect((await un("est-ce que la compta est à jour")).certitude).toBe("absente");
  });
  it("la paie d'une personne n'est jamais donnée, quelle que soit la tournure", async () => {
    expect((await un("combien je paie mon cuisinier")).titre).toBe("Salaire d'une personne");
  });
  it("« novembre dernier » après novembre est celui de l'an dernier", async () => {
    expect((await un("compare novembre à novembre dernier")).texte).not.toMatch(/par rapport à novembre 2026/);
  });
});

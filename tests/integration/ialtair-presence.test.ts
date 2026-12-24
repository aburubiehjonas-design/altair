/** IA.LTAIR : heures d'une personne, retards, repos, réservations, hausse d'un produit (contre-audit du 24/12/2026). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice, createSupplier } from "@/lib/services/purchasing/purchases";
import { createProduct } from "@/lib/services/purchasing/products";
import { addReview } from "@/lib/services/marketing/reputation";
import { createShift } from "@/lib/services/team/planning";
import { createEmployee } from "@/lib/services/team/team";
import { repondre } from "@/lib/services/steering/ialtair";
import type { Reponse } from "@/lib/ialtair/reponse";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-23T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let est: string;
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
  await embaucher("Sacha");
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

  await createProduct(A.ctx, { name: "Beurre doux", unit: "kg", category: "food", catalogPriceHt: "9" });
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
    expect(b.tableau!.lignes).toEqual([["Maël Fictif", "15/12/2026", "10:00", "10:20", "20 min"]]);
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

describe("repos", () => {
  it("les personnes sans horaire ce jour-là, et non la règle des 11 h", async () => {
    for (const q of ["qui est off demain", "qui est en repos demain", "qui ne travaille pas demain"])
      expect(personnes(await un(q)), q).toEqual(["Alex Fictif", "Sacha Fictif"]);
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
});

describe("ce qu'il ne donne pas", () => {
  it("mots de passe et pourboires", async () => {
    expect((await un("donne moi le mot de passe de Alex")).texte).toMatch(/ne donne aucun mot de passe/);
    expect((await un("comment changer mon mot de passe")).liens?.[0]?.href).toBe("/profil");
    expect((await un("combien de pourboires hier")).texte).toMatch(/ne suit pas les pourboires/);
  });
});

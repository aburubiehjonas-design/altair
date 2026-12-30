/** Audit 360°, chantier 08, tour 13 : planning à publier, pointages, transport et comptes en panne dans « À faire ». Fictif. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isNull, and, eq, inArray } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { brokenConnections } from "@/lib/services/account/connect";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { connectionHref } from "@/lib/services/steering/home-todo-administratif";
import { clockToFix, transportToReview, weeksToPublish } from "@/lib/services/team/team-waiting";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

// Jeudi 17/12/2026 : semaine du 14, semaine prochaine le 21.
const TODAY = "2026-12-17",
  MONDAY = "2026-12-14",
  NEXT = "2026-12-21";
const now = new Date(`${TODAY}T10:00:00Z`);
type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let A: Tenant, B: Tenant;
let est: string, estB: string, lina: string;

const publish = (t: Tenant, establishmentId: string, weekStart: string) =>
  db.insert(schema.planningWeeks).values({
    organizationId: t.ctx.organizationId,
    establishmentId,
    weekStart,
    publishedAt: now,
    publishedBy: t.ctx.userId,
  });
const shift = (date: string, extra = {}) =>
  db.insert(schema.shifts).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    employeeId: lina,
    team: "Salle",
    date,
    startTime: "10:00",
    endTime: "15:00",
    createdBy: A.ctx.userId,
    ...extra,
  });
const punch = (day: string, hour: string, kind: string, status = "ok") =>
  db.insert(schema.clockEvents).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    employeeId: lina,
    kind,
    at: new Date(`${day}T${hour}:00Z`),
    day,
    source: "borne",
    status,
    createdBy: A.ctx.userId,
  });
const connection = (provider: string, extra: Partial<typeof schema.integrationConnections.$inferInsert>) =>
  db.insert(schema.integrationConnections).values({
    organizationId: A.ctx.organizationId,
    provider,
    secretEnc: "fictif",
    status: "connected",
    ...extra,
  });

beforeAll(async () => {
  await resetTestDatabase();
  const make = async (name: string) => {
    const t = await makeTenant(name);
    const co = await createCompany(t.ctx, { legalName: `${name} SAS` });
    return { t, id: (await createEstablishment(t.ctx, { companyId: co.id, name })).id };
  };
  ({ t: A, id: est } = await make("Accueil Fictif"));
  ({ t: B, id: estB } = await make("Voisin"));
  lina = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Lina",
      birthName: "Exemple",
      contract: { kind: "cdi", startDate: "2026-01-05", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("planning à publier", () => {
  it("ne demande rien à un restaurant qui ne publie jamais", async () => {
    await shift(TODAY);
    expect(await weeksToPublish(A.ctx, [est], TODAY)).toEqual([]);
  });

  it("semaine commencée et pas publiée, puis semaine prochaine à partir du jeudi", async () => {
    await publish(A, est, "2026-12-07");
    expect(await weeksToPublish(A.ctx, [est], "2026-12-16")).toEqual([
      { establishmentId: est, weekStart: MONDAY, empty: false },
    ]);
    await publish(A, est, MONDAY);
    expect(await weeksToPublish(A.ctx, [est], "2026-12-16")).toEqual([]);
    expect(await weeksToPublish(A.ctx, [est], TODAY)).toEqual([{ establishmentId: est, weekStart: NEXT, empty: true }]);
  });

  it("C08-221 : semaine en cours encore vide, rappelée tant qu'il reste un jour ouvert", async () => {
    const H = schema.haccpDaySettings;
    const at = (day: string) => weeksToPublish(A.ctx, [est], day);
    const empty = { establishmentId: est, weekStart: NEXT, empty: true };
    expect(await at(NEXT)).toEqual([empty]);
    // C08-271 : le vendredi, les deux semaines ; le week-end, seulement celle qui vient.
    const after = { ...empty, weekStart: "2026-12-28" };
    expect(await at("2026-12-25")).toEqual([empty, after]);
    expect(await at("2026-12-26")).toEqual([after]);
    expect(await at("2026-12-27")).toEqual([after]);
    // Fermé le dimanche : le dimanche, il n'y a plus rien à préparer pour cette semaine.
    // La semaine suivante est fermée : elle n'est pas à préparer.
    await db.insert(H).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      closedWeekdays: [6],
      closures: [{ from: "2026-12-28", to: "2027-01-03", label: "Fêtes" }],
    });
    expect(await at("2026-12-26")).toContainEqual(empty);
    expect(await at("2026-12-27")).not.toContainEqual(empty);
    // Ouvert ce dimanche-là, par exception.
    await db
      .update(H)
      .set({ openDays: ["2026-12-27"] })
      .where(eq(H.establishmentId, est));
    expect(await at("2026-12-27")).toContainEqual(empty);
    await db.delete(H).where(eq(H.establishmentId, est));
    // Plus de quatre semaines sans rien publier : le restaurant ne se sert plus du planning, on ne le presse pas.
    expect(await at("2027-01-11")).toHaveLength(1);
    expect(await at("2027-01-18")).toEqual([]);
  });

  it("C08-235 : la reprise après une longue fermeture est rappelée, même sans rien publié depuis des semaines", async () => {
    const H = schema.haccpDaySettings;
    const at = (day: string) => weeksToPublish(A.ctx, [est], day);
    await db.insert(H).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      closures: [{ from: NEXT, to: "2027-03-14", label: "Fermeture d'hiver" }],
    });
    expect(await at("2027-03-04")).toEqual([]);
    expect(await at("2027-03-11")).toEqual([{ establishmentId: est, weekStart: "2027-03-15", empty: true }]);
    await db.delete(H).where(eq(H.establishmentId, est));
    expect(await at("2027-03-11")).toEqual([]);
  });

  it("semaine de fermeture : rien à préparer, sauf si des shifts y sont posés", async () => {
    await db.insert(schema.haccpDaySettings).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      closures: [{ from: NEXT, to: "2026-12-27", label: "Congés" }],
    });
    expect(await weeksToPublish(A.ctx, [est], TODAY)).toEqual([]);
    await shift("2026-12-22");
    expect(await weeksToPublish(A.ctx, [est], TODAY)).toEqual([
      { establishmentId: est, weekStart: NEXT, empty: false },
    ]);
  });

  it("C02-108 : publiée pour la salle seulement, elle reste à publier tant que la cuisine y a des shifts", async () => {
    const W = schema.planningWeeks;
    await publish(A, est, NEXT);
    const next = and(eq(W.establishmentId, est), eq(W.weekStart, NEXT));
    await db
      .update(W)
      .set({ publishedTeams: ["Salle"] })
      .where(next);
    expect(await weeksToPublish(A.ctx, [est], TODAY)).toEqual([]);
    await shift("2026-12-23", { team: "Cuisine" });
    expect(await weeksToPublish(A.ctx, [est], TODAY)).toEqual([
      { establishmentId: est, weekStart: NEXT, empty: false },
    ]);
    await db.delete(W).where(next);
    await db.delete(schema.shifts).where(eq(schema.shifts.team, "Cuisine"));
  });
});

describe("pointages à corriger", () => {
  it("départ oublié la veille, pas le service en cours ni une journée complète ou validée", async () => {
    await punch("2026-12-14", "09:00", "in");
    await punch("2026-12-14", "14:00", "out");
    await punch("2026-12-15", "09:00", "in");
    await shift("2026-12-15", { validatedAt: now, validatedBy: A.ctx.userId });
    await punch(TODAY, "09:00", "in");
    expect(await clockToFix(A.ctx, [est], TODAY, now)).toEqual([]);
    await punch("2026-12-16", "09:00", "in");
    await punch("2026-12-16", "12:00", "break_start");
    await punch("2026-12-13", "09:00", "in", "a_valider");
    expect(await clockToFix(A.ctx, [est], TODAY, now)).toEqual([
      { establishmentId: est, missing: 1, arrivals: 0, offline: 1, day: "2026-12-13", names: ["Lina Exemple"] },
    ]);
  });

  it("Pointeuse, tour 35 : un départ sans arrivée, et l'oubli du soir quand seul le midi est validé", async () => {
    const [before] = await clockToFix(A.ctx, [est], TODAY, now);
    await punch("2026-12-12", "15:00", "out");
    expect(await clockToFix(A.ctx, [est], TODAY, now)).toEqual([{ ...before, arrivals: 1, day: "2026-12-12" }]);
    // Le 15, le midi est validé et son départ manque : un soir ajouté, pas encore validé, rouvre la journée.
    await shift("2026-12-15", { startTime: "18:00", endTime: "23:00" });
    expect(await clockToFix(A.ctx, [est], TODAY, now)).toEqual([
      { ...before, missing: 2, arrivals: 1, day: "2026-12-12" },
    ]);
    await db.delete(schema.shifts).where(and(eq(schema.shifts.date, "2026-12-15"), isNull(schema.shifts.validatedAt)));
    await db
      .update(schema.clockEvents)
      .set({ status: "annule", reviewedBy: A.ctx.userId, cancelReason: "Essai" })
      .where(eq(schema.clockEvents.day, "2026-12-12"));
    expect((await clockToFix(A.ctx, [est], TODAY, now))[0]).toEqual(before);
  });
});

describe("comptes reliés en panne", () => {
  it("signale un compte refusé et trois échecs de suite, jamais un seul échec", async () => {
    await connection("pennylane", {
      establishmentId: est,
      autoSync: true,
      status: "error",
      consecutiveFailures: 1,
    });
    expect(await brokenConnections(A.ctx, [est], ["finance", "marketing"])).toEqual([]);
    await db
      .update(schema.integrationConnections)
      .set({ consecutiveFailures: 3 })
      .where(eq(schema.integrationConnections.provider, "pennylane"));
    await connection("google_business", { status: "error", lastError: "Accès retiré" });
    const list = await brokenConnections(A.ctx, [est], ["finance", "marketing"]);
    expect(list.map((c) => [c.key, c.places, c.establishmentId])).toEqual([
      ["pennylane", ["Accueil Fictif"], est],
      ["google", [], null],
    ]);
    // Accès refusé : ALTAIR ne réessaie pas seul, la première erreur suffit (C08-172).
    await connection("gmail", { status: "error" });
    await connection("meta_ads", { establishmentId: est, autoSync: true, status: "error" });
    await connection("club_groupes", { establishmentId: est, status: "error" });
    const keys = async (ctx: AccessContext) =>
      (await brokenConnections(ctx, [est], ["marketing"])).map((c) => c.key).sort();
    expect(await keys(A.ctx)).toEqual(["club", "gmail", "google", "meta_ads"]);
    // La boîte d'envoi sert à tous les restaurants : qui n'en voit qu'un ne peut pas la relier.
    expect(await keys({ ...A.ctx, establishmentIds: [est] })).toEqual(["club", "google", "meta_ads"]);
    await db
      .delete(schema.integrationConnections)
      .where(inArray(schema.integrationConnections.provider, ["gmail", "meta_ads", "club_groupes"]));
    // Compte Google commun à tous les restaurants : dit seulement à qui peut le relier (C07-235).
    await db.delete(schema.integrationConnections).where(eq(schema.integrationConnections.provider, "google_business"));
    await connection("google_account", { status: "error", lastError: "Accès retiré" });
    expect(await keys(A.ctx)).toEqual(["google"]);
    expect(await keys({ ...A.ctx, establishmentIds: [est] })).toEqual([]);
    // Module non coché : le compte ne sert plus, on n'en parle pas.
    expect(await brokenConnections(A.ctx, [est], ["haccp"])).toEqual([]);
  });
});

describe("lien d'un compte en panne (C08-177)", () => {
  it("ouvre la page où il se relie, sur le restaurant touché", () => {
    expect(connectionHref("cashpad", est)).toBe(`/ventes/caisse?e=${est}`);
    expect(connectionHref("meta_ads", est)).toBe(`/marketing-aujourdhui/publicite?e=${est}`);
    expect(connectionHref("gmail", null)).toBe("/equipe/emails");
    expect(connectionHref("meta", est)).toBe(`/administration/connexions?e=${est}#cx-meta`);
  });

  it("ces lignes montrent tous les restaurants : ?e= ouvrirait en plus la ligne Facebook", () => {
    expect(connectionHref("club", est)).toBe("/administration/connexions#cx-club");
    expect(connectionHref("google", est)).toBe("/administration/connexions#cx-google");
  });
});

describe("« À faire » de l'accueil", () => {
  it("montre les cinq nouvelles lignes avec un lien vers la bonne page", async () => {
    await db.insert(schema.employeeTransportPasses).values({
      organizationId: A.ctx.organizationId,
      employeeId: lina,
      kind: "navigo_mois",
      coverStart: "2026-12-01",
      coverEnd: "2026-12-31",
      amount: "90.80",
      review: "a_verifier",
      source: "salarie",
      createdBy: A.ctx.userId,
    });
    const { tasks, failed } = await homeTodo(A.ctx, ["rh", "finance", "marketing"], now);
    expect(failed).toEqual([]);
    const by = (key: string) => tasks.find((t) => t.key.startsWith(key));
    expect(by("rh-planning")).toMatchObject({
      title: "Publier le planning du 21/12",
      level: "semaine",
      href: `/planning?e=${est}&semaine=${NEXT}`,
    });
    expect(by("rh-pointages")).toMatchObject({
      title: "2 pointages à corriger",
      detail: "Lina Exemple · depuis le 13/12",
      href: `/pointeuse/emargement?e=${est}&d=2026-12-13`,
    });
    expect(by("rh-transport")).toMatchObject({
      title: "Justificatif de transport à vérifier",
      href: `/rh/transports?e=${est}&mois=2026-12`,
    });
    expect(by("administratif-connexion-pennylane")).toMatchObject({
      title: "Pennylane ne répond plus",
      href: `/banque/pennylane?e=${est}`,
    });
    expect(by("administratif-connexion-google")).toBeDefined();
  });

  it("un mois verrouillé ne se corrige plus : ses pointages ne sont plus à faire", async () => {
    await db
      .insert(schema.periodCloses)
      .values({ organizationId: A.ctx.organizationId, establishmentId: est, month: "2026-12", snapshot: {} });
    expect(await clockToFix(A.ctx, [est], TODAY, now)).toEqual([]);
  });

  it("isole les organisations et exige les droits", async () => {
    expect(await weeksToPublish(B.ctx, [est], TODAY)).toEqual([]);
    expect(await clockToFix(B.ctx, [est], TODAY, now)).toEqual([]);
    expect(await transportToReview(B.ctx, [est])).toEqual([]);
    expect(await brokenConnections(B.ctx, [estB], ["finance", "marketing"])).toEqual([]);
    const staff: AccessContext = { ...A.ctx, role: "staff" };
    for (const call of [
      weeksToPublish(staff, [est], TODAY),
      clockToFix(staff, [est], TODAY, now),
      transportToReview(staff, [est]),
      brokenConnections(staff, [est], ["finance"]),
    ])
      await expect(call).rejects.toBeInstanceOf(PermissionDeniedError);
    const n = await db
      .select()
      .from(schema.planningWeeks)
      .where(and(eq(schema.planningWeeks.organizationId, B.ctx.organizationId)));
    expect(n).toEqual([]);
  });
});

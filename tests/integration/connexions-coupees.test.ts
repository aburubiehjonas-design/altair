import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { ACCES_REFUSE } from "@/lib/cashpad/client";
import { CLE_REFUSEE } from "@/lib/pennylane/client";
import {
  signalerClesBientotFinies,
  signalerConnexionsCoupees,
  signalerLecturesIncompletes,
  signalerVentesIncompletes,
} from "@/lib/services/core/connexions-coupees";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { makeTenant, resetTestDatabase } from "./helpers";

/** C07-048 : une connexion coupée prévient les responsables, une fois par panne. Données fictives, aucun réseau. */
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const C = schema.integrationConnections,
  N = schema.notifications;
const mine = (provider: string) => and(eq(C.organizationId, A.org.id), eq(C.provider, provider));
const avis = () => db.select().from(N).where(eq(N.kind, "connexion_coupee")).orderBy(N.createdAt);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Coupure");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Coupure SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot du Port" })).id;
  const base = { organizationId: A.org.id, secretEnc: "x", publicConfig: { address: "resto@gmail.com" } };
  await db.insert(C).values([
    { ...base, provider: "gmail", status: "error", lastSyncAt: new Date() },
    // Trois échecs : ALTAIR réessaie encore tout seul, personne n'est dérangé.
    {
      ...base,
      provider: "cashpad",
      establishmentId: est,
      status: "error",
      lastSyncAt: new Date(),
      consecutiveFailures: 3,
    },
    // Jamais reliée : l'erreur a été vue à la saisie.
    { ...base, organizationId: B.org.id, provider: "gmail", status: "error" },
  ]);
});
afterAll(async () => {
  await pool.end();
});

describe("connexions coupées", () => {
  it("boîte d'envoi refusée : dit une seule fois, à la bonne société", async () => {
    expect(await signalerConnexionsCoupees()).toBe(1);
    expect(await signalerConnexionsCoupees()).toBe(0);
    const n = await avis();
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ organizationId: A.org.id, userId: A.userId, href: "/equipe/emails" });
    const [c] = await db.select().from(C).where(mine("gmail"));
    expect(c!.publicConfig).toMatchObject({ address: "resto@gmail.com" });
  });

  it("caisse : prévenu quand les essais automatiques s'arrêtent", async () => {
    await db.update(C).set({ consecutiveFailures: 6 }).where(mine("cashpad"));
    expect(await signalerConnexionsCoupees()).toBe(1);
    expect((await avis()).at(-1)!.title).toMatch(/Cashpad/);
  });

  it("deux passes au même instant : un seul message", async () => {
    await db.update(C).set({ status: "connected" }).where(mine("gmail"));
    await signalerConnexionsCoupees();
    await db.update(C).set({ status: "error" }).where(mine("gmail"));
    const r = await Promise.all([signalerConnexionsCoupees(), signalerConnexionsCoupees()]);
    expect(r[0]! + r[1]!).toBe(1);
  });

  it("personne prévenu : la panne reste à dire (C16-192)", async () => {
    const M = schema.memberships;
    const role = (r: "owner" | "staff") => db.update(M).set({ role: r }).where(eq(M.organizationId, A.org.id));
    await db.update(C).set({ status: "connected" }).where(mine("gmail"));
    await signalerConnexionsCoupees();
    await db.update(C).set({ status: "error" }).where(mine("gmail"));
    await role("staff");
    expect(await signalerConnexionsCoupees()).toBe(0);
    await role("owner");
    expect(await signalerConnexionsCoupees()).toBe(1);
    const [c] = await db.select().from(C).where(mine("gmail"));
    expect(c!.publicConfig).toMatchObject({ address: "resto@gmail.com" });
  });

  it("reliée de nouveau : seule son alerte passe à « lue »", async () => {
    await db.update(C).set({ status: "connected" }).where(mine("gmail"));
    await settleSolvedAlerts();
    const open = (await avis()).filter((n) => !n.readAt);
    expect(open.map((n) => n.title)).toEqual([expect.stringMatching(/Cashpad/)]);
  });

  it("Club des restaurants et publicité Meta : signalés une fois, réglés une fois relus (C16-115)", async () => {
    const base = { organizationId: A.org.id, establishmentId: est, secretEnc: "x", lastSyncAt: new Date() };
    // Le Club reste « relié » pendant ses échecs.
    await db.insert(C).values([
      { ...base, provider: "club_groupes", status: "connected", consecutiveFailures: 6 },
      { ...base, provider: "meta_ads", status: "error" },
    ]);
    const packs = (modulePacks: string[]) =>
      db.update(schema.organizations).set({ modulePacks }).where(eq(schema.organizations.id, A.org.id));
    await packs(["haccp"]);
    expect(await signalerConnexionsCoupees()).toBe(0);
    await packs(["haccp", "marketing"]);
    // Société suspendue : la panne n'est pas notée comme dite.
    const pause = (suspendedAt: Date | null) =>
      db.update(schema.organizations).set({ suspendedAt }).where(eq(schema.organizations.id, A.org.id));
    await pause(new Date());
    expect(await signalerConnexionsCoupees()).toBe(0);
    await pause(null);
    expect(await signalerConnexionsCoupees()).toBe(2);
    expect(await signalerConnexionsCoupees()).toBe(0);
    const open = async () =>
      (await avis())
        .filter((n) => !n.readAt && !/Cashpad/.test(n.title))
        .map((n) => n.title)
        .sort();
    await settleSolvedAlerts();
    expect(await open()).toEqual([
      "Club des restaurants : les groupes ne sont plus lus",
      "Publicité Meta : les dépenses ne sont plus lues",
    ]);
    await db.update(C).set({ consecutiveFailures: 0 }).where(mine("club_groupes"));
    await settleSolvedAlerts();
    expect(await open()).toEqual(["Publicité Meta : les dépenses ne sont plus lues"]);
    await signalerConnexionsCoupees();
    await db.update(C).set({ consecutiveFailures: 6 }).where(mine("club_groupes"));
    expect(await signalerConnexionsCoupees()).toBe(1);
  });

  it("C16-229 : Pennylane lu en partie, dit une fois après six lectures, réglé quand tout est relu", async () => {
    const R = schema.integrationSyncRuns,
      O = schema.organizations;
    await db.insert(C).values({
      organizationId: A.org.id,
      establishmentId: est,
      provider: "pennylane",
      status: "connected",
      secretEnc: "x",
      lastSyncAt: new Date(),
      publicConfig: { garde: "oui" },
    });
    let t = Date.now() - 86_400_000;
    const read = async (times: number, errors: Record<string, string>) => {
      for (let i = 0; i < times; i++) {
        const at = new Date((t += 60_000));
        const outcome = Object.keys(errors).length ? "partial" : "success";
        await db.insert(R).values({
          organizationId: A.org.id,
          establishmentId: est,
          provider: "pennylane",
          trigger: "auto",
          outcome,
          startedAt: at,
          finishedAt: at,
          errors,
        });
      }
    };
    const told = () => db.select().from(N).where(eq(N.kind, "lecture_incomplete"));
    // Banque jamais lue : droit non donné exprès, personne n'est dérangé.
    await read(7, { transaction: "Droit manquant" });
    expect(await signalerLecturesIncompletes()).toBe(0);
    await read(5, { transaction: "Droit manquant", supplier_invoice: "Droit manquant" });
    expect(await signalerLecturesIncompletes()).toBe(0);
    await read(1, { transaction: "Droit manquant", supplier_invoice: "Droit manquant" });
    // Module Finance fermé : la page qui répare n'existe pas pour ce restaurant.
    expect(await signalerLecturesIncompletes()).toBe(0);
    await db
      .update(O)
      .set({ modulePacks: ["finance"] })
      .where(eq(O.id, A.org.id));
    expect(await signalerLecturesIncompletes()).toBe(1);
    expect(await signalerLecturesIncompletes()).toBe(0);
    const [n] = await told();
    expect(n!.body).toContain("factures fournisseurs.");
    expect(n!.body).not.toContain("bancaires");
    await settleSolvedAlerts();
    expect((await told())[0]!.readAt).toBeNull();

    await read(1, { transaction: "Droit manquant" });
    expect(await signalerLecturesIncompletes()).toBe(0);
    await settleSolvedAlerts();
    expect((await told())[0]!.readAt).not.toBeNull();
    const [c] = await db.select().from(C).where(mine("pennylane"));
    expect(c!.publicConfig).toEqual({ garde: "oui" });
  });

  it("C16-235 : clôture Cashpad incomplète, dite une seule fois, réglée quand tout est rentré", async () => {
    const O = schema.organizations;
    const cl = (sequentialId: number, day: string | null, over: object = {}) => ({
      sequentialId,
      day,
      tickets: 3,
      totalTtc: "30.00",
      result: "imported",
      note: null,
      ...over,
    });
    const put = async (closures: object[]) => {
      const [c] = await db.select().from(C).where(mine("cashpad"));
      await db
        .update(C)
        .set({
          status: "connected",
          consecutiveFailures: 0,
          publicConfig: { ...(c!.publicConfig as object), garde: "oui", closures },
        })
        .where(eq(C.id, c!.id));
    };
    const told = () => db.select().from(N).where(eq(N.kind, "ventes_incompletes")).orderBy(N.createdAt);
    const today = "2026-12-27";
    const packs = (modulePacks: string[]) => db.update(O).set({ modulePacks }).where(eq(O.id, A.org.id));

    await packs(["finance"]);
    // Tout est rentré, ou trop ancien pour être relu : personne n'est dérangé.
    await put([cl(1, "2026-12-24"), cl(2, "2026-09-01", { result: "refused" })]);
    expect(await signalerVentesIncompletes(db, today)).toBe(0);
    // Un ticket manque dans une clôture enregistrée, une autre est refusée en entier.
    const lost = [cl(3, "2026-12-25", { missed: 1 }), cl(4, "2026-12-26", { result: "refused", missed: 3 })];
    await put([cl(1, "2026-12-24"), ...lost]);
    // Module Finance fermé : la page qui répare n'existe pas pour ce restaurant.
    await packs(["haccp"]);
    expect(await signalerVentesIncompletes(db, today)).toBe(0);
    await packs(["finance"]);
    const r = await Promise.all([signalerVentesIncompletes(db, today), signalerVentesIncompletes(db, today)]);
    expect(r[0] + r[1]).toBe(1);
    expect(await signalerVentesIncompletes(db, today)).toBe(0);
    const [n] = await told();
    expect(n).toMatchObject({ userId: A.userId, href: "/ventes/caisse", organizationId: A.org.id });
    expect(n!.title).toContain("2 clôtures incomplètes");
    expect(n!.body).toContain("Jours concernés : 25/12/2026, 26/12/2026.");
    await settleSolvedAlerts();
    expect((await told())[0]!.readAt).toBeNull();
    // Une nouvelle clôture incomplète : elle seule est dite.
    await put([...lost, cl(5, "2026-12-27", { missed: 2 })]);
    expect(await signalerVentesIncompletes(db, today)).toBe(1);
    expect((await told())[1]!.body).toContain("Jour concerné : 27/12/2026.");
    // Tout est rentré à la relecture du jour.
    await put([cl(3, "2026-12-25"), cl(4, "2026-12-26"), cl(5, "2026-12-27")]);
    expect(await signalerVentesIncompletes(db, today)).toBe(0);
    await settleSolvedAlerts();
    expect((await told()).every((x) => x.readAt)).toBe(true);
    const [c] = await db.select().from(C).where(mine("cashpad"));
    expect(c!.publicConfig).toMatchObject({ garde: "oui" });
  });

  it("C07-304 : clé refusée, dite au troisième refus avec la cause et le geste", async () => {
    await db
      .update(schema.organizations)
      .set({ modulePacks: ["finance"] })
      .where(eq(schema.organizations.id, A.org.id));
    await signalerConnexionsCoupees();
    const down = (provider: string, lastError: string, consecutiveFailures: number) =>
      db.update(C).set({ status: "error", lastError, consecutiveFailures }).where(mine(provider));
    await down("cashpad", ACCES_REFUSE, 2);
    await down("pennylane", "Pennylane ne répond pas : réessayez dans quelques minutes.", 3);
    expect(await signalerConnexionsCoupees()).toBe(0);
    await down("cashpad", ACCES_REFUSE, 3);
    await down("pennylane", CLE_REFUSEE, 3);
    const before = (await avis()).length;
    expect(await signalerConnexionsCoupees()).toBe(2);
    expect(await signalerConnexionsCoupees()).toBe(0);
    const bodies = (await avis()).slice(before).map((n) => n.body);
    expect(bodies.filter((b) => /Cashpad refuse l'accès/.test(b!))).toHaveLength(1);
    expect(bodies.filter((b) => /expirée ou supprimée/.test(b!))).toHaveLength(1);
    expect(bodies.some((b) => /Six essais/.test(b!))).toBe(false);
  });

  it("C07-305 : clé Pennylane bientôt finie, dite une fois, réglée quand elle est remplacée", async () => {
    const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    const key = (tokenSavedAt: string, over = {}) =>
      db
        .update(C)
        .set({
          status: "connected",
          consecutiveFailures: 0,
          lastError: null,
          publicConfig: { garde: "oui", tokenSavedAt, ...over },
        })
        .where(mine("pennylane"));
    const told = () => db.select().from(N).where(eq(N.kind, "cle_a_renouveler"));
    await key(day(100));
    expect(await signalerClesBientotFinies()).toBe(0);
    // Toujours acceptée après treize mois : elle dure plus longtemps, rien à dire.
    await key(day(420));
    expect(await signalerClesBientotFinies()).toBe(0);
    await key(day(345));
    const r = await Promise.all([signalerClesBientotFinies(), signalerClesBientotFinies()]);
    expect(r[0]! + r[1]!).toBe(1);
    expect((await told())[0]).toMatchObject({ userId: A.userId, readAt: null });
    const [c] = await db.select().from(C).where(mine("pennylane"));
    expect(c!.publicConfig).toMatchObject({ garde: "oui" });
    await settleSolvedAlerts();
    expect((await told())[0]!.readAt).toBeNull();
    await key(day(0), { finDeCleSignalee: day(345) });
    await settleSolvedAlerts();
    expect((await told())[0]!.readAt).not.toBeNull();
  });
});

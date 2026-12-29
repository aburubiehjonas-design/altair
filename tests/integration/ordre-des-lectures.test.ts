import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays } from "@/lib/finance";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import { populateDemoOrganization } from "@/lib/demo/build";
import { listCompanies } from "@/lib/services/account/structure";
import { contactDirectory } from "@/lib/services/administratif/administratif-annuaire";
import { sheetChoices } from "@/lib/services/administratif/administratif-postes";
import { invoiceBoard } from "@/lib/services/finance/invoice-board";
import { monthCloseView } from "@/lib/services/finance/month-close";
import { listTickets } from "@/lib/services/finance/sales-detail";
import { bookingAttribution } from "@/lib/services/marketing/attribution";
import { dashboardTiles } from "@/lib/services/steering/dashboard";
import { dayBoard } from "@/lib/services/team/clock-tableaux";
import { todayParis } from "@/lib/web/scope";
import { aLEnvers, sansOrdre } from "../aides/ordre-inverse";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * C12-346 : ces écrans changeaient d'ordre, ou de contenu quand la liste est coupée, selon l'ordre où la base rendait les
 * lignes. Chacun est lu deux fois sur un restaurant de démonstration complet, lignes à l'endroit puis à l'envers.
 */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, all: string[];
const TODAY = todayParis();

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Ordre");
  await db.update(schema.organizations).set({ isDemo: true }).where(eq(schema.organizations.id, A.org.id));
  await populateDemoOrganization(A.ctx, TODAY, () => {});
  const ests = await db
    .select({ id: schema.establishments.id })
    .from(schema.establishments)
    .where(eq(schema.establishments.organizationId, A.org.id))
    .orderBy(schema.establishments.createdAt, schema.establishments.name);
  all = ests.map((e) => e.id);
  est = all[0]!;
  // Coupure enregistrée le soir avant le midi : l'ordre de saisie n'est pas celui de la journée.
  const S = schema.shifts;
  const [one] = await db
    .select()
    .from(S)
    .where(and(eq(S.organizationId, A.org.id), eq(S.establishmentId, est)))
    .orderBy(S.date, S.id)
    .limit(1);
  await db.delete(S).where(and(eq(S.employeeId, one!.employeeId!), eq(S.date, TODAY)));
  for (const [startTime, endTime] of [
    ["18:30", "23:00"],
    ["10:00", "15:00"],
  ] as const)
    await db.insert(S).values({ ...one!, id: crypto.randomUUID(), date: TODAY, startTime, endTime, validatedAt: null });
}, 120_000);
afterAll(async () => {
  await pool.end();
});

const mois = { from: addDays(TODAY, -40), to: TODAY };
// Autre accès à la même base que `db` : les lectures gardées en mémoire sont contournées, le second passage relit vraiment.
const direct = drizzle(pool, { schema }) as DB;
const ecrans: Record<string, (dbx: DB) => Promise<unknown>> = {
  "sociétés du groupe": (dbx) => listCompanies(A.ctx, dbx),
  "annuaire et sociétés proposées": (dbx) => contactDirectory(A.ctx, est, dbx),
  "équipes d'une fiche de poste": (dbx) => sheetChoices(A.ctx, est, dbx),
  "contrôle des factures": (dbx) => invoiceBoard(A.ctx, all, mois, dbx),
  tickets: (dbx) => listTickets(A.ctx, all, mois, {}, dbx),
  "origine des réservations": (dbx) => bookingAttribution(A.ctx, est, mois.from, mois.to, dbx),
  "tuiles de l'accueil": (dbx) => dashboardTiles(A.ctx, all, "all", TODAY, dbx),
  "contrôles de fin de mois": async (dbx) => (await monthCloseView(A.ctx, est, TODAY.slice(0, 7), dbx)).checks,
};

describe("mêmes écrans quel que soit l'ordre rendu par la base (C12-346)", () => {
  for (const [nom, lire] of Object.entries(ecrans))
    it(nom, async () => {
      const endroit = await lire(direct);
      expect(JSON.stringify(await aLEnvers(() => lire(direct)))).toBe(JSON.stringify(endroit));
    });

  it("pointeuse : le service du midi avant celui du soir", async () => {
    const lignes = (await dayBoard(A.ctx, est, TODAY)).rows;
    const coupure = lignes.find((r) => r.shifts.length > 1)!;
    expect(coupure.shifts.map((s) => s.startTime.slice(0, 5))).toEqual(["10:00", "18:30"]);
  });

  it("l'outil ne retourne que les lectures sans ordre", async () => {
    expect(sansOrdre("select a from t")).toBe(true);
    expect(sansOrdre("select a from t -- d'avant\n order by a")).toBe(false);
    expect(sansOrdre("select (select b from u order by b limit 1) from t")).toBe(true);
    expect(sansOrdre("insert into t values (1) returning a")).toBe(false);
    const lire = () => pool.query("select g from generate_series(1, 3) g").then((r) => r.rows.map((x) => x.g));
    expect(await aLEnvers(lire)).toEqual([3, 2, 1]);
  });
});

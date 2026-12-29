/**
 * Effacement automatique de nuit pendant qu'une personne travaille sur la même fiche (tour 192, C12-375). La règle choisissait ses
 * fiches, puis les effaçait sans les relire : perte sans retour. Données fictives.
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import type { RetentionRuleKey } from "@/lib/privacy/retention";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { holdRecord, runRetentionRule } from "@/lib/services/compliance/retention";
import { setEmployeeArchived } from "@/lib/services/team/team-depart";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const JOUR = 86_400_000;
const NUIT = new Date();
const ANCIEN = new Date(NUIT.getTime() - 9 * 365 * JOUR);
let n = 0;

async function pendant(premier: (tx: DB) => Promise<unknown>, second: () => Promise<unknown>) {
  let suite: Promise<PromiseSettledResult<unknown>[]> | null = null;
  await db.transaction(async (tx) => {
    await premier(tx as unknown as DB);
    suite = Promise.allSettled([second()]);
    await new Promise((r) => setTimeout(r, 400));
  });
  const r = (await suite!)[0]!;
  return r.status === "rejected" ? String(r.reason?.message) : r.value;
}
/** Le préavis de 30 jours est passé : la règle efface cette nuit. */
async function preavisPasse(key: RetentionRuleKey) {
  const S = schema.retentionStates;
  const vu = { firstNoticeAt: new Date(NUIT.getTime() - 31 * JOUR), lastNoticeAt: new Date(NUIT.getTime() - JOUR) };
  await db
    .insert(S)
    .values({ organizationId: A.org.id, ruleKey: key, ...vu, lastNoticeCount: 1000 })
    .onConflictDoUpdate({ target: [S.organizationId, S.ruleKey], set: vu });
}
const nuit = (key: RetentionRuleKey, dbx?: DB) => runRetentionRule(A.org.id, key, NUIT, dbx);
async function client() {
  const [c] = await db
    .insert(schema.customers)
    .values({
      organizationId: A.org.id,
      firstName: "Inès",
      lastName: `Fictive ${++n}`,
      createdAt: ANCIEN,
      updatedAt: ANCIEN,
    })
    .returning();
  return c!.id;
}
const nomClient = async (id: string) =>
  (await db.select().from(schema.customers).where(eq(schema.customers.id, id)))[0]!.lastName;
async function salarie() {
  const r = await db.execute<{ id: string }>(sql`INSERT INTO employees
    (organization_id, establishment_id, team, registry_number, first_name, birth_name, last_name, archived_at)
    VALUES (${A.org.id}, ${est}, 'Cuisine', ${++n}, 'Inès', 'Fictive', 'Fictive', ${ANCIEN.toISOString()}) RETURNING id`);
  return r.rows[0]!.id;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Conservation", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Conservation SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot fictif" })).id;
  await preavisPasse("clients");
  await preavisPasse("salarie_identite");
});
afterAll(async () => {
  await pool.end();
});

it("témoin : sans personne en face, la nuit efface bien", async () => {
  const [c, s] = [await client(), await salarie()];
  await nuit("clients");
  await nuit("salarie_identite");
  expect(await nomClient(c)).toBe("Client anonymisé");
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, s));
  expect(e!.firstName).toBe("Ancien");
});

it("« Garder cette fiche » validé pendant l'effacement : la fiche est gardée", async () => {
  const c = await client();
  await pendant(
    (tx) => holdRecord(A.ctx, { ruleKey: "clients", entityId: c, reason: "Litige en cours" }, NUIT, tx),
    () => nuit("clients"),
  );
  expect(await nomClient(c)).toMatch(/^Fictive/);
});

it("« Garder cette fiche » demandé pendant l'effacement : refus clair, jamais « gardée » pour une fiche effacée", async () => {
  const c = await client();
  const r = await pendant(
    (tx) => nuit("clients", tx),
    () => holdRecord(A.ctx, { ruleKey: "clients", entityId: c, reason: "Litige en cours" }, NUIT),
  );
  expect(await nomClient(c)).toBe("Client anonymisé");
  expect(r).toMatch(/durée de conservation/);
});

it("salarié repris pendant l'effacement : sa fiche reste entière", async () => {
  const s = await salarie();
  await pendant(
    (tx) => setEmployeeArchived(A.ctx, s, false, tx),
    () => nuit("salarie_identite"),
  );
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, s));
  expect([e!.firstName, e!.archivedAt, e!.anonymizedAt]).toEqual(["Inès", null, null]);
});

it("client qui réserve pendant l'effacement : sa fiche reste entière", async () => {
  const c = await client();
  await pendant(
    (tx) =>
      tx.insert(schema.reservations).values({
        organizationId: A.org.id,
        establishmentId: est,
        customerId: c,
        name: "Inès Fictive",
        day: todayParis(),
        time: "20:00",
        endsAt: new Date(NUIT.getTime() + JOUR + 7_200_000),
        startsAt: new Date(NUIT.getTime() + JOUR),
        covers: 2,
        createdBy: A.userId,
      } as never),
    () => nuit("clients"),
  );
  expect(await nomClient(c)).toMatch(/^Fictive/);
});

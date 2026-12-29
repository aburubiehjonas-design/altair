/** C07-203 : la nuit, le planning envoyé à un salarié sans accès attend 7 h. Données fictives, aucun envoi réseau. */
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { teamMailConfig } from "@/lib/services/core/mail";
import { sendWeekNotice, sendWithdrawnNotice } from "@/lib/services/team/planning-notices";
import { createEmployee } from "@/lib/services/team/team";
import { connectPlatformMailbox, makeTenant, resetTestDatabase } from "./helpers";

const O = schema.emailOutbox;
let R: Awaited<ReturnType<typeof makeTenant>>;
let ana: typeof schema.employees.$inferSelect;
let cfg: Awaited<ReturnType<typeof teamMailConfig>>;

beforeAll(async () => {
  await resetTestDatabase();
  const P = await makeTenant("Exploitant");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, P.org.id));
  await connectPlatformMailbox(P.org.id);
  R = await makeTenant("Nuit");
  const co = await createCompany(R.ctx, { legalName: "Nuit SAS" });
  const est = await createEstablishment(R.ctx, { companyId: co.id, name: "Bistrot Nuit" });
  const { id } = await createEmployee(R.ctx, {
    establishmentId: est.id,
    team: "Salle",
    firstName: "Ana",
    birthName: "Fictif",
    lastName: "Fictif",
    email: "ana@test.local",
    contract: {
      kind: "cdi",
      startDate: "2026-01-01",
      position: "Serveur",
      weeklyHours: "35",
      hourlyRateGross: "12.50",
    },
  });
  [ana] = (await db.select().from(schema.employees).where(eq(schema.employees.id, id))) as [typeof ana];
  cfg = await teamMailConfig(R.org.id);
  expect(cfg).not.toBeNull();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
afterAll(async () => {
  await pool.end();
});

/** Heure prévue de l'e-mail mis en file à cet instant ; null : tout de suite. */
async function prevu(now: string, send: () => Promise<unknown>) {
  await db.delete(O).where(eq(O.organizationId, R.org.id));
  vi.stubEnv("ALTAIR_PUSH_NIGHT", "on");
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
  expect(await send()).toBe("parti");
  const [m] = await db
    .select()
    .from(O)
    .where(and(eq(O.organizationId, R.org.id), eq(O.kind, "planning")))
    .orderBy(desc(O.createdAt));
  expect(m!.toEmail).toBe("ana@test.local");
  return m!.nextAttemptAt?.toISOString() ?? null;
}
const semaine = (monday: string, changedDays: string[] = [], lines: { date: string; text: string }[] = []) =>
  sendWeekNotice(db, R.org.id, ana, {
    monday,
    lines,
    minutes: 600,
    changed: changedDays.length > 0,
    changedDays,
    cfg,
  });

it("semaine suivante publiée après le service : l'e-mail attend 7 h, aussi au changement d'heure", async () => {
  // Mercredi 24/02/2027 à 0 h 30, Paris (UTC+1).
  expect(await prevu("2027-02-23T23:30:00Z", () => semaine("2027-03-01"))).toBe("2027-02-24T06:00:00.000Z");
  // Nuit du passage à l'heure d'été : 23 h 30 le samedi, 7 h le dimanche vaut 5 h UTC.
  expect(await prevu("2027-03-27T22:30:00Z", () => semaine("2027-04-05"))).toBe("2027-03-28T05:00:00.000Z");
  // Nuit du passage à l'heure d'hiver.
  expect(await prevu("2027-10-30T21:30:00Z", () => semaine("2027-11-08"))).toBe("2027-10-31T06:00:00.000Z");
});

it("la journée, ou pour les horaires du lendemain : tout de suite", async () => {
  expect(await prevu("2027-02-23T14:00:00Z", () => semaine("2027-03-01"))).toBeNull();
  expect(await prevu("2027-02-23T22:30:00Z", () => semaine("2027-02-22", ["2027-02-24"]))).toBeNull();
  expect(await prevu("2027-02-23T22:30:00Z", () => semaine("2027-02-22", ["2027-02-27"]))).toBe(
    "2027-02-24T06:00:00.000Z",
  );
});

it("semaine en cours publiée la nuit : tout de suite pour qui travaille le lendemain, au matin pour les autres (tour 216)", async () => {
  const jour = (date: string, text = "10:00 – 15:00") => ({ date, text });
  const publie = (...lines: { date: string; text: string }[]) =>
    prevu("2027-02-23T22:30:00Z", () => semaine("2027-02-22", [], lines));
  expect(await publie(jour("2027-02-24"), jour("2027-02-26"))).toBeNull();
  expect(await publie(jour("2027-02-24", "Repos"), jour("2027-02-26"))).toBe("2027-02-24T06:00:00.000Z");
  expect(await publie(jour("2027-02-22"), jour("2027-02-26"))).toBe("2027-02-24T06:00:00.000Z");
});

it("planning retiré : même règle", async () => {
  const retire = (monday: string) => () => sendWithdrawnNotice(db, R.org.id, ana, { monday, cfg });
  expect(await prevu("2027-02-23T23:30:00Z", retire("2027-03-01"))).toBe("2027-02-24T06:00:00.000Z");
  expect(await prevu("2027-02-23T23:30:00Z", retire("2027-02-22"))).toBeNull();
});

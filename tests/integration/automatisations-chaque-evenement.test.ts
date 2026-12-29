import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createRule, runAutomations } from "@/lib/services/steering/automations";
import { createShift } from "@/lib/services/team/planning";
import { createEmployee } from "@/lib/services/team/team";
import { addDays } from "@/lib/reservations/rules";
import { connectPlatformMailbox, makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

/**
 * Tour 180 : les règles « événement » et « pointage » qu'aucun essai n'avait fait parler. Une erreur dans l'une d'elles est
 * avalée par la passe (les autres règles continuent) : sans essai, elle se serait tue pour toujours. Données fictives.
 */
type Tenant = Awaited<ReturnType<typeof makeTenant>> & { est: string };
let A: Tenant, B: Tenant;
const JOUR = "2026-12-15",
  HIER = addDays(JOUR, -1);
const NOW = new Date(`${JOUR}T17:00:00+01:00`);
const PACKS = ["haccp", "rh", "achats", "finance", "pilotage", "reservations", "clientele", "marketing"];

async function tenant(name: string): Promise<Tenant> {
  const t = await makeTenant(name, "owner", PACKS);
  const c = await createCompany(t.ctx, { legalName: `${name} SAS` });
  return { ...t, est: (await createEstablishment(t.ctx, { companyId: c.id, name })).id };
}
const own = (t: Tenant) => ({ organizationId: t.org.id, establishmentId: t.est, createdBy: t.userId });
const resa = (t: Tenant, name: string, v: Partial<typeof schema.reservations.$inferInsert>) =>
  db.insert(schema.reservations).values({
    ...own(t),
    name,
    day: JOUR,
    time: "19:30",
    startsAt: new Date(`${JOUR}T19:30:00+01:00`),
    endsAt: new Date(`${JOUR}T21:30:00+01:00`),
    covers: 2,
    createdAt: new Date(NOW.getTime() - 3_600_000),
    ...v,
  });
/** Une règle par e-mail, jouée deux fois : ce qui est dit dans la cloche, et le texte des e-mails. */
async function play(trigger: string, params: Record<string, unknown> = {}) {
  const rule = await createRule(A.ctx, {
    name: `Règle ${trigger}`,
    trigger,
    recipientIds: [A.userId],
    byEmail: true,
    params,
  } as never);
  await runAutomations(A.org.id, JOUR, 17, db, NOW);
  await runAutomations(A.org.id, JOUR, 17, db, NOW);
  const runs = await db
    .select()
    .from(schema.automationRuns)
    .where(eq(schema.automationRuns.ruleId, (rule as { id: string }).id));
  const mails = await db
    .select()
    .from(schema.emailOutbox)
    .where(and(eq(schema.emailOutbox.organizationId, A.org.id), eq(schema.emailOutbox.kind, "automatisation")));
  const mine = mails.filter((m) => m.subject.startsWith(`Règle ${trigger}`));
  return { said: runs.map((r) => r.title).sort(), mails: mine };
}

beforeAll(async () => {
  await resetTestDatabase();
  [A, B] = [await tenant("Alize"), await tenant("Bise")];
  await connectPlatformMailbox(A.org.id);
});
afterAll(async () => {
  await pool.end();
});

describe("événements", () => {
  it("annulation du jour ou du lendemain : dite une fois ; ni une ancienne, ni une lointaine, ni celle du voisin", async () => {
    const off = { status: "annulee", cancelledAt: new Date(NOW.getTime() - 1_800_000) } as const;
    await resa(A, "Léa Fictive", { ...off, covers: 4, cancelReason: "grippe" });
    await resa(A, "Paul Fictif", { ...off, day: addDays(JOUR, 1) });
    await resa(A, "Trop loin", { ...off, day: addDays(JOUR, 5) });
    await resa(A, "Ancienne", { ...off, cancelledAt: new Date(NOW.getTime() - 40 * 86_400_000) });
    await resa(B, "Voisin", off);
    const r = await play("resa_annulee");
    expect(r.said).toEqual([
      "Réservation annulée : Léa Fictive (4 couv.)",
      "Réservation annulée : Paul Fictif (2 couv.)",
    ]);
    expect(r.mails).toHaveLength(1);
  });
  it("groupe de huit : dit ; sept couverts ou annulé, non", async () => {
    await resa(A, "Groupe Exemple", { covers: 8, day: addDays(JOUR, 20) });
    await resa(A, "Sept", { covers: 7 });
    await resa(A, "Groupe annulé", { covers: 12, status: "annulee", cancelledAt: null });
    expect((await play("groupe")).said).toEqual(["Réservation de groupe : Groupe Exemple (8 couv.)"]);
  });
  it("devis accepté : dit une fois ; un refusé, non", async () => {
    const devis = (number: string, status: string) =>
      db.insert(schema.quotes).values({
        ...own(A),
        number,
        title: "Repas de fin d'année",
        clientName: "Association Exemple",
        status,
        issuedOn: HIER,
        validUntil: addDays(JOUR, 20),
        totalHt: "100",
        totalVat: "10",
        totalTtc: "110",
        ...(status === "accepte" && { acceptedAt: new Date(NOW.getTime() - 60_000), acceptedName: "Léa" }),
      } as never);
    await devis("D-1", "accepte");
    await devis("D-2", "refuse");
    expect((await play("devis_accepte")).said).toEqual(["Devis accepté : D-1 (Association Exemple)"]);
  });
  it("relance commerciale : celle d'aujourd'hui, pas celle de demain", async () => {
    const lead = (title: string, nextActionOn: string) =>
      db.insert(schema.leads).values({ ...own(A), title, contactName: "Léa", nextActionOn, nextAction: "Rappeler" });
    await lead("Mariage", JOUR);
    await lead("Séminaire", addDays(JOUR, 1));
    expect((await play("relance")).said).toEqual(["Relance : Mariage"]);
  });
});

describe("pointage", () => {
  it("départ non pointé et heures en plus la veille ; l'e-mail ne nomme personne", async () => {
    const person = async (firstName: string) =>
      (
        await createEmployee(A.ctx, {
          establishmentId: A.est,
          team: "Salle",
          firstName,
          birthName: "Exemple",
          contract: {
            kind: "cdi",
            startDate: "2020-01-06",
            position: "Serveur",
            weeklyHours: "35",
            hourlyRateGross: "13",
          },
        })
      ).id;
    const punch = (employeeId: string, kind: "in" | "out", at: string) =>
      db.insert(schema.clockEvents).values({
        ...own(A),
        employeeId,
        day: HIER,
        kind,
        at: new Date(`${HIER}T${at}:00+01:00`),
        source: "borne",
        status: "ok",
      });
    const [lina, tom] = [await person("Lina"), await person("Tom")];
    for (const employeeId of [lina, tom])
      await createShift(A.ctx, {
        establishmentId: A.est,
        employeeId,
        date: HIER,
        startTime: "10:00",
        endTime: "15:00",
      });
    await punch(lina, "in", "10:00");
    await punch(tom, "in", "10:00");
    await punch(tom, "out", "16:30");
    const out = await play("sortie_manquante", { minutes: 30 });
    expect(out.said).toEqual(["Lina Exemple : départ non pointé"]);
    const plus = await play("heures_sup", { minutes: 30 });
    expect(plus.said).toHaveLength(1);
    expect(plus.said[0]).toMatch(/^Tom Exemple : 1 ?h ?30 au-delà du planning$/);
    for (const m of [...out.mails, ...plus.mails]) {
      expect(m.subject + m.text).not.toMatch(/Lina|Tom /);
      expect(m.subject).toMatch(/1 pointage à vérifier$/);
    }
    expect([out.mails.length, plus.mails.length]).toEqual([1, 1]);
  });
});

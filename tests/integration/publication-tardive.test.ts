import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift, deleteShift, updateShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { weekAnnounced } from "@/lib/services/team/planning-collegue";
import { runPlanningNotices } from "@/lib/services/team/planning-notices";
import { sendForSignature } from "@/lib/services/team/planning-signatures";
import { myPendingSignatures, signMyPeriod } from "@/lib/services/team/planning-signatures-salarie";
import { loadAccessContext } from "@/lib/services/core/access";
import { myPlanningWeek } from "@/lib/services/team/employee-mon-planning";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. Appli Planning, tours 180 à 182 : publier, retirer, et changer au dernier moment.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const ids: Record<string, string> = {};
const users: Record<string, string> = {};
// Mercredi 10/06/2026, 14:00 à Paris.
const NOW = new Date("2026-06-10T12:00:00Z");
const MON = "2026-06-08";
const NEXT = "2026-06-15";
const at = (min: number) => new Date(NOW.getTime() + min * 60_000);

const alerts = async (who: string) =>
  db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.userId, users[who]!), eq(schema.notifications.kind, "planning")))
    .orderBy(desc(schema.notifications.createdAt));
const last = async (who: string) => (await alerts(who))[0];
const shift = (who: string, team: string, date: string, startTime = "10:00", endTime = "15:00") =>
  createShift(A.ctx, { establishmentId: est, employeeId: ids[who]!, date, startTime, endTime, team });
const move = (id: string, who: string, team: string, date: string, startTime: string, endTime: string) =>
  updateShift(A.ctx, id, { establishmentId: est, employeeId: ids[who]!, date, startTime, endTime, team });

beforeAll(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  await resetTestDatabase();
  A = await makeTenant("Tardif");
  const co = await createCompany(A.ctx, { legalName: "Tardif SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Tardif Paris" })).id;
  for (const [k, team] of [
    ["eva", "Salle"],
    ["leo", "Cuisine"],
  ] as const) {
    ids[k] = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team,
        firstName: k,
        birthName: "Exemple",
        email: `${k}.t@test.local`,
        contract: {
          kind: "cdi" as const,
          startDate: "2026-01-01",
          position: "Équipier",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
    await grantEmployeeAccess(A.ctx, ids[k]!, undefined, ["planning"], "soleil75-paris");
    const [e] = await db
      .select({ u: schema.employees.userId })
      .from(schema.employees)
      .where(eq(schema.employees.id, ids[k]!));
    users[k] = e!.u!;
    await db.update(schema.users).set({ passwordMustChange: false }).where(eq(schema.users.id, users[k]!));
  }
});
beforeEach(async () => {
  vi.setSystemTime(NOW);
  for (const t of [
    schema.notifications,
    schema.planningNotices,
    schema.planningWeeks,
    schema.planningSignatures,
    schema.planningSignatureRequests,
    schema.shifts,
  ])
    await db.delete(t).where(eq(t.organizationId, A.org.id));
});
afterAll(async () => {
  vi.useRealTimers();
  await pool.end();
});

describe("tour 180 : publier et retirer une équipe à la fois", () => {
  it("semaine retirée : l'équipe jamais publiée n'est pas dérangée, celle qui l'avait l'apprend", async () => {
    await shift("eva", "Salle", NEXT);
    await shift("leo", "Cuisine", NEXT);
    await setWeekPublished(A.ctx, est, NEXT, true, { team: "Salle" });
    await setWeekPublished(A.ctx, est, NEXT, false);
    expect((await last("eva"))!.title).toContain("Planning retiré");
    expect(await alerts("leo")).toHaveLength(0);
  });

  it("horaires retirés juste avant : le salarié apprend que ceux qu'il a reçus ne valent plus", async () => {
    const s = await shift("eva", "Salle", NEXT);
    await setWeekPublished(A.ctx, est, NEXT, true);
    await deleteShift(A.ctx, s.id);
    await setWeekPublished(A.ctx, est, NEXT, false);
    expect((await last("eva"))!.title).toContain("Planning retiré");
  });

  it("tout publier après une seule équipe : « publié » pour l'autre, pas « modifié »", async () => {
    await shift("eva", "Salle", NEXT);
    await shift("leo", "Cuisine", NEXT);
    await setWeekPublished(A.ctx, est, NEXT, true, { team: "Salle" });
    await setWeekPublished(A.ctx, est, NEXT, true);
    expect((await last("leo"))!.title).toContain("Planning publié");
    expect(await alerts("eva")).toHaveLength(1);
  });

  it("publier une équipe n'efface pas le changement pas encore dit à l'autre", async () => {
    const s = await shift("eva", "Salle", NEXT);
    await shift("leo", "Cuisine", NEXT);
    await setWeekPublished(A.ctx, est, NEXT, true, { team: "Salle" });
    await move(s.id, "eva", "Salle", NEXT, "11:00", "16:00");
    await setWeekPublished(A.ctx, est, NEXT, true, { team: "Cuisine" });
    expect(await runPlanningNotices(at(11))).toMatchObject({ notified: 1 });
    expect((await last("eva"))!.title).toContain("Planning modifié");
    expect(await alerts("leo")).toHaveLength(1);
  });

  it("rien à dire aux autres : la semaine redevient « publiée »", async () => {
    await shift("eva", "Salle", NEXT);
    const s = await shift("leo", "Cuisine", NEXT);
    await setWeekPublished(A.ctx, est, NEXT, true, { team: "Salle" });
    await move(s.id, "leo", "Cuisine", NEXT, "11:00", "16:00");
    await setWeekPublished(A.ctx, est, NEXT, true, { team: "Cuisine" });
    const [w] = await db.select().from(schema.planningWeeks).where(eq(schema.planningWeeks.establishmentId, est));
    expect(w!.changedAt).toBeNull();
  });
});

describe("tour 181 : un changement pour aujourd'hui se dit vite", () => {
  it("trois minutes après, une seule fois ; le salarié dont seul un autre jour change attend la passe habituelle", async () => {
    const a = await shift("eva", "Salle", "2026-06-10", "18:00", "23:00");
    const b = await shift("leo", "Cuisine", "2026-06-12");
    await setWeekPublished(A.ctx, est, MON, true);
    await move(a.id, "eva", "Salle", "2026-06-10", "17:00", "22:00");
    await move(b.id, "leo", "Cuisine", "2026-06-12", "11:00", "16:00");
    expect(await runPlanningNotices(at(2), db, { urgent: true })).toMatchObject({ notified: 0 });
    expect(await runPlanningNotices(at(4), db, { urgent: true })).toMatchObject({ notified: 1 });
    expect((await last("eva"))!.body).toContain("17:00 – 22:00");
    expect(await alerts("leo")).toHaveLength(1);
    expect(await runPlanningNotices(at(5), db, { urgent: true })).toMatchObject({ notified: 0 });
    expect(await runPlanningNotices(at(11))).toMatchObject({ notified: 1 });
    expect(await alerts("eva")).toHaveLength(2);
    expect((await last("leo"))!.title).toContain("Planning modifié");
  });

  it("les deux passes au même moment : une seule alerte", async () => {
    const a = await shift("eva", "Salle", "2026-06-10", "18:00", "23:00");
    await setWeekPublished(A.ctx, est, MON, true);
    await move(a.id, "eva", "Salle", "2026-06-10", "17:00", "22:00");
    const r = await Promise.all([runPlanningNotices(at(11), db, { urgent: true }), runPlanningNotices(at(11))]);
    expect(r[0].notified + r[1].notified).toBe(1);
  });

  it("dimanche soir : le service du lundi, semaine suivante, est dit aussi", async () => {
    const a = await shift("eva", "Salle", NEXT);
    await setWeekPublished(A.ctx, est, NEXT, true);
    vi.setSystemTime(new Date("2026-06-14T18:00:00Z"));
    await move(a.id, "eva", "Salle", NEXT, "09:00", "14:00");
    expect(await runPlanningNotices(new Date(Date.now() + 4 * 60_000), db, { urgent: true })).toMatchObject({
      notified: 1,
    });
  });
});

describe("tour 182 : semaine finie, corrigée ou signée", () => {
  it("horaires d'une semaine signée puis corrigés : dit une fois, avec la signature à refaire", async () => {
    const past = "2026-06-03";
    const s = await shift("eva", "Salle", past);
    await setWeekPublished(A.ctx, est, past, true);
    await sendForSignature(A.ctx, est, "semaine", past, [ids.eva!]);
    const me = (await loadAccessContext(users.eva!, A.org.id))!;
    await db
      .insert(schema.employeeSignatures)
      .values({ organizationId: A.org.id, employeeId: ids.eva!, png: Buffer.from("png"), userId: users.eva! });
    await signMyPeriod(me, "semaine", "2026-06-01", null);
    vi.setSystemTime(at(1));
    await move(s.id, "eva", "Salle", past, "10:00", "14:00");
    expect(await runPlanningNotices(at(12))).toMatchObject({ notified: 1 });
    const n = (await last("eva"))!;
    expect(n.title).toContain("Planning modifié");
    expect(n.body).toContain("signez à nouveau");
    expect((await myPendingSignatures(me))[0]!.upToDate).toBe(false);
    expect(await runPlanningNotices(at(30))).toMatchObject({ notified: 0 });
  });

  it("correction ancienne d'une semaine finie : plus rien ne part", async () => {
    const s = await shift("eva", "Salle", "2026-06-03");
    await setWeekPublished(A.ctx, est, "2026-06-03", true);
    await move(s.id, "eva", "Salle", "2026-06-03", "10:00", "14:00");
    expect(await runPlanningNotices(at(3 * 24 * 60))).toMatchObject({ notified: 0 });
  });
});

describe("tour 243 : ce qui a bougé, et si l'équipe le sait", () => {
  it("l'alerte et Mon planning disent l'ancien horaire, le dernier lu ; le responsable sait quand c'est parti", async () => {
    const a = await shift("eva", "Salle", "2026-06-12", "18:00", "23:00");
    await setWeekPublished(A.ctx, est, MON, true);
    expect(await weekAnnounced(A.ctx, est, MON)).toEqual({ state: "rien", at: null });
    await db
      .update(schema.notifications)
      .set({ readAt: new Date() })
      .where(eq(schema.notifications.userId, users.eva!));
    await move(a.id, "eva", "Salle", "2026-06-12", "17:00", "22:00");
    const me = (await loadAccessContext(users.eva!, A.org.id))!;
    // Pas encore annoncé : son écran le montre déjà, avec l'horaire qu'il avait reçu.
    expect((await myPlanningWeek(me, MON)).myChange!.avant).toEqual({ "2026-06-12": "18:00 – 23:00" });
    expect(await weekAnnounced(A.ctx, est, MON)).toMatchObject({ state: "attend" });
    vi.setSystemTime(at(11));
    await runPlanningNotices(at(11));
    expect((await last("eva"))!.body).toContain("(17:00 – 22:00, avant 18:00 – 23:00)");
    expect(await weekAnnounced(A.ctx, est, MON)).toEqual({ state: "dit", at: at(11) });
    // Changé encore avant qu'elle ait lu : l'« avant » reste l'horaire lu.
    await move(a.id, "eva", "Salle", "2026-06-12", "16:00", "21:00");
    await runPlanningNotices(at(25));
    expect((await last("eva"))!.body).toContain("(16:00 – 21:00, avant 18:00 – 23:00)");
    expect((await myPlanningWeek(me, MON)).myChange!.avant).toEqual({ "2026-06-12": "18:00 – 23:00" });
    await expect(weekAnnounced({ ...A.ctx, role: "staff" }, est, MON)).rejects.toThrow();
  });
});

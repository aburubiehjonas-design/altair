import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { saveDayNote, setWeekPublished } from "@/lib/services/team/planning-publication";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { publishedPlanningPdf } from "@/lib/services/team/planning-impression";
import { publishedWeek } from "@/lib/services/team/employee-mon-planning";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, cook: string, waiter: string;
const MON = "2026-12-07";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Equipes");
  B = await makeTenant("Ailleurs");
  const co = await createCompany(A.ctx, { legalName: "Equipes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Equipes Paris" })).id;
  const contract = {
    kind: "cdi",
    startDate: "2026-11-02",
    position: "Équipier",
    weeklyHours: "35",
    hourlyRateGross: "13",
  } as const;
  cook = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Lina",
      birthName: "Exemple",
      contract,
    })
  ).id;
  waiter = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Tom",
      birthName: "Fictif",
      contract,
    })
  ).id;
  await createShift(A.ctx, { establishmentId: est, employeeId: cook, date: MON, startTime: "07:00", endTime: "15:00" });
  await createShift(A.ctx, {
    establishmentId: est,
    employeeId: waiter,
    date: MON,
    startTime: "11:00",
    endTime: "15:00",
  });
});
afterAll(async () => {
  await pool.end();
});

const staffCtx = async (employeeId: string) => {
  const u = await db
    .insert(schema.users)
    .values({ email: `${employeeId}@t.local`, passwordHash: "x", displayName: "x" })
    .returning();
  await db.insert(schema.memberships).values({ userId: u[0]!.id, organizationId: A.ctx.organizationId, role: "staff" });
  await db.update(schema.employees).set({ userId: u[0]!.id }).where(eq(schema.employees.id, employeeId));
  return { ...A.ctx, userId: u[0]!.id, role: "staff" as const, permissions: null };
};

describe("publication par équipe", () => {
  it("publie la cuisine seule, puis la salle, dépublie une équipe", async () => {
    await setWeekPublished(A.ctx, est, MON, true, { team: "Cuisine" });
    let w = await getWeek(A.ctx, est, MON);
    expect(w.publishedTeams).toEqual(["Cuisine"]);
    const cookCtx = await staffCtx(cook),
      waiterCtx = await staffCtx(waiter);
    expect((await publishedWeek(cookCtx, MON)).published).toBe(true);
    expect((await publishedWeek(cookCtx, MON)).people.map((p) => p.team)).toEqual(["Cuisine"]);
    expect((await publishedWeek(waiterCtx, MON)).published).toBe(false);
    await setWeekPublished(A.ctx, est, MON, true, { team: "Salle" });
    expect((await getWeek(A.ctx, est, MON)).publishedTeams).toEqual(["Cuisine", "Salle"]);
    expect((await publishedWeek(waiterCtx, MON)).published).toBe(true);
    // Tout publier puis retirer la salle : la cuisine reste publiée.
    await setWeekPublished(A.ctx, est, MON, true);
    expect((await getWeek(A.ctx, est, MON)).publishedTeams).toBeNull();
    await setWeekPublished(A.ctx, est, MON, false, { team: "Salle" });
    w = await getWeek(A.ctx, est, MON);
    expect(w.publishedTeams).toEqual(["Cuisine"]);
    expect(w.status).not.toBe("brouillon");
    expect((await publishedWeek(waiterCtx, MON)).published).toBe(false);
    await setWeekPublished(A.ctx, est, MON, false, { team: "Cuisine" });
    expect((await getWeek(A.ctx, est, MON)).status).toBe("brouillon");
    await expect(setWeekPublished(B.ctx, est, MON, true, { team: "Salle" })).rejects.toThrow();
  });

  it("archive le PDF de la version publiée", async () => {
    expect(await publishedPlanningPdf(A.ctx, est, MON)).toBeNull();
    await setWeekPublished(A.ctx, est, MON, true);
    const pdf = await publishedPlanningPdf(A.ctx, est, MON);
    expect(Buffer.from(pdf!.bytes).subarray(0, 5).toString()).toBe("%PDF-");
    await expect(publishedPlanningPdf(B.ctx, est, MON)).rejects.toThrow();
  });
});

describe("notes du jour", () => {
  it("enregistre, modifie, efface ; visible des salariés une fois publiée", async () => {
    await saveDayNote(A.ctx, est, MON, "  Livraison   Metro 9h ");
    expect((await getWeek(A.ctx, est, MON)).notes).toEqual({ [MON]: "Livraison Metro 9h" });
    await saveDayNote(A.ctx, est, MON, "Privatisation le soir");
    // Note changée par un collègue depuis l'ouverture : prévenue, puis gardée au deuxième envoi (C02-141).
    await expect(saveDayNote(A.ctx, est, MON, "Fermé", undefined, "Livraison Metro 9h")).rejects.toThrow(
      /Privatisation le soir/,
    );
    const [u] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, `${cook}@t.local`));
    const cookCtx = { ...A.ctx, userId: u!.id, role: "staff" as const, permissions: null };
    expect((await publishedWeek(cookCtx, MON)).notes[MON]).toBe("Privatisation le soir");
    await expect(saveDayNote(cookCtx, est, MON, "x")).rejects.toThrow();
    await expect(saveDayNote(A.ctx, est, MON, "x".repeat(501))).rejects.toThrow(/500/);
    await saveDayNote(A.ctx, est, MON, "");
    expect((await getWeek(A.ctx, est, MON)).notes).toEqual({});
    expect(
      await db
        .select()
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.entityId, est), eq(schema.auditLog.action, "planning.note"))),
    ).toHaveLength(2);
  });
});

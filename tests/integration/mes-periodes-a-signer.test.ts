import { afterAll, beforeAll, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { loadAccessContext } from "@/lib/services/core/access";
import { myPendingSignatures } from "@/lib/services/team/planning-signatures-salarie";
import { periodBounds, weekContentHash } from "@/lib/services/team/planning-signatures-commun";
import type { AccessContext } from "@/lib/auth/permissions";
import { addDays } from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. Mon espace › Signer mes horaires (appli Planning, tour 62).
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, lina: string, userId: string, mine: AccessContext;
const FIRST = "2026-08-03"; // lundi
const shift = (date: string) =>
  createShift(A.ctx, { establishmentId: est, employeeId: lina, date, startTime: "11:00", endTime: "15:00" });
const base = () => ({ organizationId: A.org.id, employeeId: lina, establishmentId: est, userId });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Periodes");
  const co = await createCompany(A.ctx, { legalName: "Periodes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Periodes Paris" })).id;
  lina = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Lina",
      birthName: "Exemple",
      email: "lina.p@exemple.test",
      contract: {
        kind: "cdi",
        startDate: "2026-01-05",
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
  const g = await grantEmployeeAccess(A.ctx, lina);
  await acceptInvite(g.token!, "MotDePasse-Essai-1", { ip: "203.0.113.9", userAgent: "vitest" });
  userId = (await db.select().from(schema.employees)).find((e) => e.id === lina)!.userId!;
  mine = (await loadAccessContext(userId, A.org.id))!;
  for (let i = 0; i < 16; i++) {
    const start = addDays(FIRST, 7 * i);
    await db.insert(schema.planningSignatureRequests).values({
      organizationId: A.org.id,
      employeeId: lina,
      establishmentId: est,
      period: "semaine",
      periodStart: start,
      periodEnd: addDays(start, 6),
      sentBy: A.ctx.userId,
    });
  }
});
afterAll(async () => {
  await pool.end();
});

it("une semaine jamais signée reste à signer, même derrière douze plus récentes", async () => {
  const list = await myPendingSignatures(mine);
  expect(list).toHaveLength(16);
  expect(list.at(-1)!.start).toBe(FIRST);
});

it("semaine couverte par un mois signé tel quel : signée ; planning changé ensuite : à signer de nouveau", async () => {
  await shift("2026-08-11");
  const b = periodBounds("mois", "2026-08-01");
  await db.insert(schema.planningSignatures).values({
    ...base(),
    period: "mois",
    weekStart: b.start,
    periodEnd: b.end,
    contentHash: weekContentHash([{ date: "2026-08-11", startTime: "11:00", endTime: "15:00", breakMinutes: 0 }], []),
    signaturePng: Buffer.from("x"),
  });
  const state = async (start: string) => {
    const p = (await myPendingSignatures(mine)).find((x) => x.start === start)!;
    return p.upToDate && !!p.signedAt;
  };
  expect(await state("2026-08-10")).toBe(true);
  // À cheval sur septembre, pas signé : elle attend encore.
  expect(await state("2026-08-31")).toBe(false);
  await shift("2026-08-12");
  expect(await state("2026-08-10")).toBe(false);
});

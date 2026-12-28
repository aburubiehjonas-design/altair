/** Audit 360° (C02-288, C02-289) : la moyenne de 12 semaines du planning suit les heures vraiment faites. Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { autoPlanningProposal } from "@/lib/services/team/auto-planning";
import { suggestReplacements } from "@/lib/services/team/planning-remplacant";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { createEmployee } from "@/lib/services/team/team";
import { addDays } from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

const MONDAY = "2026-06-01";
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, companyId: string;

const hire = async (firstName: string, weeklyHours = "39") =>
  (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName,
      birthName: "Fictif",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveur",
        weeklyHours,
        hourlyRateGross: "13",
      },
    } as never)
  ).id;
type Extra = Partial<typeof schema.shifts.$inferInsert>;
const row = (employeeId: string | null, date: string, endTime: string, extra: Extra = {}) => ({
  organizationId: A.ctx.organizationId,
  establishmentId: est,
  employeeId,
  team: "Salle",
  date,
  startTime: "08:00",
  endTime,
  breakMinutes: 0,
  createdBy: A.ctx.userId,
  ...extra,
});
/** Cinq services par semaine, du lundi au vendredi, sur les 11 semaines d'avant. */
const history = (id: string, endTime: string, extra: Extra = {}) =>
  Array.from({ length: 55 }, (_, i) =>
    row(id, addDays(MONDAY, -7 * (1 + Math.floor(i / 5)) + (i % 5)), endTime, extra),
  );
const average = (alerts: { employeeId: string; message: string }[], id: string) =>
  alerts.filter((a) => a.employeeId === id && /en moyenne sur 12 semaines/.test(a.message)).map((a) => a.message);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Moyenne");
  companyId = (await createCompany(A.ctx, { legalName: "Société fictive" })).id;
  est = (await createEstablishment(A.ctx, { companyId, name: "Resto" })).id;
});
afterAll(async () => {
  await pool.end();
});

it("heures validées plus longues que prévu : la moyenne dépassée se voit ; un service « non venu » ne compte pas", async () => {
  const long = await hire("Ana"),
    away = await hire("Bob");
  const validatedAt = new Date("2026-06-01T06:00:00Z");
  await db.insert(schema.shifts).values([
    // Prévu 8 h, fait 10 h, moins 30 min de pause réelle : 47 h 30 par semaine.
    ...history(long, "16:00", {
      actualStart: "08:00",
      actualEnd: "18:00",
      actualBreakMinutes: 30,
      validatedAt,
    }),
    // Prévu 10 h, jamais venu.
    ...history(away, "18:00", { noShow: true, validatedAt }),
    ...[long, away].flatMap((id) => [0, 1, 2, 3, 4].map((i) => row(id, addDays(MONDAY, i), "16:00"))),
  ]);
  const w = await getWeek(A.ctx, est, MONDAY);
  // (11 × 47 h 30 + 40 h) ÷ 12 = 46 h 52 et demie.
  expect(average(w.alerts, long)).toEqual([expect.stringMatching(/^46h53 .*46 h maximum/)]);
  expect(average(w.alerts, away)).toEqual([]);
});

it("remplaçant : la moyenne qui serait dépassée est dite", async () => {
  const full = await hire("Cléo"),
    free = await hire("Dan");
  await db.insert(schema.shifts).values([
    // 46 h 15 par semaine, puis 40 h cette semaine : 45 h 44 en moyenne, et 46 h 24 avec 8 h de plus.
    ...history(full, "17:15"),
    ...[0, 1, 2, 3, 4].map((i) => row(full, addDays(MONDAY, i), "16:00")),
  ]);
  const [open] = await db
    .insert(schema.shifts)
    .values(row(null, addDays(MONDAY, 5), "16:00"))
    .returning();
  const { suggestions } = await suggestReplacements(A.ctx, open!.id);
  const about = (id: string) => suggestions.find((x) => x.id === id)!.added.map((a) => a.message);
  expect(about(full).filter((m) => /46h24 en moyenne/.test(m))).toHaveLength(1);
  expect(about(free).filter((m) => /en moyenne/.test(m))).toEqual([]);
});

it("planning proposé : personne n'est proposé au-delà de 46 h en moyenne, le service reste à pourvoir", async () => {
  // Deux restaurants, mêmes 36 h posées et même vendredi à couvrir ; seules les 11 semaines d'avant diffèrent.
  const proposed: (string | null)[][] = [];
  const ids: string[] = [];
  for (const [name, endTime] of [
    ["Eva", "17:15"],
    ["Flo", "17:00"],
  ] as const) {
    est = (await createEstablishment(A.ctx, { companyId, name: `Resto ${name}` })).id;
    const id = await hire(name, "46");
    ids.push(id);
    await db
      .insert(schema.shifts)
      .values([...history(id, endTime), ...[0, 1, 2, 3].map((i) => row(id, addDays(MONDAY, i), "17:00"))]);
    const p = await autoPlanningProposal(A.ctx, est, MONDAY, undefined, MONDAY);
    proposed.push(p.shifts.filter((s) => s.date === addDays(MONDAY, 4)).map((s) => s.employeeId));
  }
  // 46 h 15 par semaine puis 45 h 15 : 46 h 10 en moyenne ; 45 h par semaine : jamais au-dessus.
  expect(proposed).toEqual([[null], [ids[1]]]);
});

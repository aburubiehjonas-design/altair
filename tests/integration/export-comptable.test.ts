import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { addContract } from "@/lib/services/team/team-contrats";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { createDeduction } from "@/lib/services/team/payroll-deductions";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Appli Planning, tours 174 à 176 : les fichiers remis au comptable, relus comme il les reçoit. Données fictives. */
const session = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("@/lib/auth/session", () => ({ routeSession: async () => session }));
const { GET: csv } = await import("@/app/(app)/pointeuse/paie/export/route");
const { GET: xlsx } = await import("@/app/(app)/rh/fin-de-mois/variables/route");

let A: Awaited<ReturnType<typeof makeTenant>>, est: string, zoe: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Comptable");
  session.ctx = A.ctx;
  const co = await createCompany(A.ctx, { legalName: "Comptable SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Comptable" })).id;
  zoe = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Zoé",
      birthName: "Exemple",
      contract: { kind: "cdi", startDate: "2026-01-01", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
    })
  ).id;
  // Le 11 novembre 2026, jusqu'à 1 h ; deux jours de congé ensuite.
  await createShift(A.ctx, {
    establishmentId: est,
    employeeId: zoe,
    date: "2026-11-11",
    startTime: "18:00",
    endTime: "01:00",
    breakMinutes: 0,
  });
  await setAbsence(A.ctx, { employeeId: zoe, date: "2026-11-12", until: "2026-11-13", kind: "conge_paye" });
  await createDeduction(A.ctx, {
    establishmentId: est,
    employeeId: zoe,
    kind: "acompte",
    monthFrom: "2026-11",
    amount: "1250",
  });
});
afterAll(() => pool.end());

it("CSV du cabinet : nuits, fériés travaillés et dates d'absence, en dernières colonnes (tour 174)", async () => {
  const r = await csv(new Request(`http://localhost/x?e=${est}&m=2026-11`));
  expect(r.status).toBe(200);
  const [head, line] = (await r.text()).split("\r\n").map((l) => l.split(";"));
  expect(line!.length).toBe(head!.length);
  expect(head!.slice(-3)).toEqual(["Heures de nuit (22 h - 7 h)", "Jours fériés travaillés", "Absences (dates)"]);
  const [night, holiday, away] = line!.slice(-3);
  expect(night).toBe("3,00");
  expect(holiday).toContain("11/11");
  expect(holiday).toContain("7,00 (dont 1,00 après minuit)");
  expect(away).toContain("du 12/11 au 13/11");
});

it("Excel de Fin de mois : l'acompte est un montant qui s'additionne, pas un texte (tour 175)", async () => {
  const r = await xlsx(new Request(`http://localhost/x?e=${est}&mois=2026-11`));
  expect(r.status).toBe(200);
  const files = unzipSync(new Uint8Array(await r.arrayBuffer()));
  const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]!);
  expect(sheet).toMatch(/s="2"><v>1250\.00<\/v>/);
  expect(sheet).toContain("<v>7.00</v>");
  // C07-287 : le restaurant dans le nom du fichier et en bas de la feuille imprimée.
  expect(r.headers.get("content-disposition")).toMatch(
    /filename="altair-variables-paie-[a-z0-9-]*[a-z][a-z0-9-]*-2026-11\.xlsx"/,
  );
  expect(sheet).toContain("Variables de paie 11/2026 · ");
  const names = await db.select().from(schema.fileDownloads);
  expect(names.map((x) => x.fileName).sort()).toEqual([
    expect.stringMatching(/^altair-paie-[a-z0-9-]*[a-z][a-z0-9-]*-2026-11\.csv$/),
    "altair-variables-paie-2026-11.xlsx",
  ]);
});

it("avenant en cours de mois : la durée d'avant est écrite à côté de la date (tour 248)", async () => {
  const [first] = await db.select().from(schema.employeeContracts);
  const amend = (weeklyHours: string, startDate: string, amendsId: string) =>
    addContract(A.ctx, zoe, {
      kind: "cdi",
      position: "Chef de rang",
      hourlyRateGross: "13",
      partTimeSchedule: "Du mardi au samedi, 11 h à 15 h 48",
      weeklyHours,
      startDate,
      amendsId,
      retroReason: "Durée changée (test)",
    });
  const second = await amend("24", "2026-11-12", first!.id);
  await amend("24", "2026-11-23", second.id);
  const r = await xlsx(new Request(`http://localhost/x?e=${est}&mois=2026-11`));
  const files = unzipSync(new Uint8Array(await r.arrayBuffer()));
  const text = Object.entries(files)
    .filter(([k]) => k.endsWith(".xml"))
    .map(([, v]) => strFromU8(v))
    .join("");
  // Le second ne change ni la durée ni le type : sa date suffit.
  expect(text).toContain("Avenant au 12/11 (avant : CDI 35 h) · Avenant au 23/11");
  expect(text).not.toContain("Avenant au 23/11 (");
});

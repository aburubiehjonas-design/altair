import { readFileSync } from "node:fs";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { D, Money } from "@/lib/finance";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { validateShift } from "@/lib/services/team/planning-validation";
import { importSalesFile } from "@/lib/services/finance/sales";
import { getServerProductivity, ServerLinkError, setServerLink } from "@/lib/services/team/server-productivity";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement (fixture partagée avec sales-v2.test.ts).
const FIXTURE = readFileSync(path.join(import.meta.dirname, "../fixtures/ventes-v2.csv"), "utf8");
const nov = { from: "2026-11-01", to: "2026-11-30" };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, julie: string, marc1: string, other: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const audit = (action: string) =>
  db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, action)));
const contract = {
  kind: "cdi" as const,
  startDate: "2026-01-01",
  position: "Serveur",
  weeklyHours: "35",
  hourlyRateGross: "12",
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Serveurs");
  B = await makeTenant("ServeursVoisin");
  const co = await createCompany(A.ctx, { legalName: "Serveurs SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  julie = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Julie",
      birthName: "Martin",
      contract,
    })
  ).id;
  marc1 = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Marc",
      birthName: "Durand",
      contract,
    })
  ).id;
  await createEmployee(A.ctx, { establishmentId: est, team: "Bar", firstName: "Marc", birthName: "Petit", contract });
  other = (
    await createEmployee(A.ctx, {
      establishmentId: est2,
      team: "Salle",
      firstName: "Zoé",
      birthName: "Ailleurs",
      contract,
    })
  ).id;
  // Julie : 7 h validées le 2 novembre (semaine publiée).
  const s = await createShift(A.ctx, {
    establishmentId: est,
    employeeId: julie,
    date: "2026-11-02",
    startTime: "10:00",
    endTime: "17:00",
  });
  await validateShift(A.ctx, s.id, {});
  await createShift(A.ctx, {
    establishmentId: est,
    employeeId: marc1,
    date: "2026-11-02",
    startTime: "18:00",
    endTime: "23:00",
  });
  await setWeekPublished(A.ctx, est, "2026-11-02", true);
  const r = await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "ventes-v2.csv",
    content: FIXTURE,
    today: "2026-11-29",
  });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
});
afterAll(async () => {
  await pool.end();
});

describe("Serveurs de caisse reliés aux salariés (FIN-SALES-010)", () => {
  it("association automatique par prénom unique, ambiguïté signalée, CA par heure travaillée exact", async () => {
    const d = await getServerProductivity(A.ctx, [est], nov);
    const j = d.rows.find((r) => r.serverKey === "julie")!;
    expect(j).toMatchObject({ employeeId: julie, source: "auto", employeeName: "Julie Martin", rank: 1 });
    expect(j.minutes.value).toBe("420");
    expect(j.htPerHour.value).toBe(Money.of(new D(j.ht.value!).times(60).div(420)).round().toFixed());
    const m = d.rows.find((r) => r.serverKey === "marc")!;
    expect(m.source).toBe("ambiguous");
    expect(m.candidates).toHaveLength(2);
    expect(m.htPerHour.value).toBeNull();
  });

  it("la direction choisit le bon Marc (audité), puis « pas un salarié », puis retour à l'automatique", async () => {
    await setServerLink(A.ctx, { establishmentId: est, serverLabel: "Marc", employeeId: marc1 });
    let m = (await getServerProductivity(A.ctx, [est], nov)).rows.find((r) => r.serverKey === "marc")!;
    expect(m).toMatchObject({ employeeId: marc1, source: "manual" });
    expect(m.minutes.value).toBe("300");
    expect(m.minutes.warnings.join(" ")).toContain("planning publié");
    await setServerLink(A.ctx, { establishmentId: est, serverLabel: "MARC", employeeId: null });
    m = (await getServerProductivity(A.ctx, [est], nov)).rows.find((r) => r.serverKey === "marc")!;
    expect(m).toMatchObject({ employeeId: null, source: "manual" });
    await setServerLink(A.ctx, { establishmentId: est, serverLabel: "Marc", employeeId: "auto" });
    m = (await getServerProductivity(A.ctx, [est], nov)).rows.find((r) => r.serverKey === "marc")!;
    expect(m.source).toBe("ambiguous");
    expect((await audit("sales.server_link")).length).toBe(2);
    expect((await audit("sales.server_unlink")).length).toBe(1);
  });

  it("refus : salarié d'un autre établissement, nom vide, droits, autre organisation", async () => {
    await expect(
      setServerLink(A.ctx, { establishmentId: est, serverLabel: "Julie", employeeId: other }),
    ).rejects.toThrow(ServerLinkError);
    await expect(setServerLink(A.ctx, { establishmentId: est, serverLabel: "  ", employeeId: null })).rejects.toThrow(
      ServerLinkError,
    );
    await expect(
      setServerLink(as("chef"), { establishmentId: est, serverLabel: "Julie", employeeId: julie }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(getServerProductivity(as("viewer"), [est], nov)).rejects.toThrow(PermissionDeniedError);
    await expect(getServerProductivity(B.ctx, [est], nov)).rejects.toThrow();
    await expect(
      setServerLink(B.ctx, { establishmentId: est, serverLabel: "Julie", employeeId: null }),
    ).rejects.toThrow();
  });

  it("C02-109 : une personne prêtée est reliée à ses ventes, puis peut être choisie à la main", async () => {
    const s = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: other,
      date: "2026-11-03",
      startTime: "10:00",
      endTime: "15:00",
    });
    await validateShift(A.ctx, s.id, {});
    const d = await getServerProductivity(A.ctx, [est], nov);
    expect(d.employees.find((e) => e.id === other)).toMatchObject({ establishmentId: est, firstName: "Zoé" });
    await setServerLink(A.ctx, { establishmentId: est, serverLabel: "Marc", employeeId: other });
    const m = (await getServerProductivity(A.ctx, [est], nov)).rows.find((r) => r.serverKey === "marc")!;
    expect(m).toMatchObject({ employeeId: other, employeeName: "Zoé Ailleurs" });
    expect(m.minutes.value).toBe("300");
  });
});

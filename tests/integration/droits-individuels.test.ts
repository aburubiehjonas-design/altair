import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, ROLE_PERMISSIONS, type AccessContext, type Role } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createUser, login } from "@/lib/services/core/auth";
import { importSalesFile } from "@/lib/services/finance/sales";
import { connectManagers } from "@/lib/services/marketing/google-connection";
import { getPayrollParameters } from "@/lib/services/team/payroll-cost";
import { getPayrollTracking } from "@/lib/services/team/payroll-tracking";
import { createEmployee, getEmployee, listEmployees, personnelRegister } from "@/lib/services/team/team";
import { reviewerCandidates } from "@/lib/services/team/team-development";
import { seesCivilStatus } from "@/lib/services/team/team";
import { registerCsv } from "@/lib/team/register-csv";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement (chantier 13 : C13-001, C13-002, C13-003, C13-006).
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string;
const as = (role: Role, change: { add?: string[]; remove?: string[] } = {}): AccessContext => ({
  ...A.ctx,
  role,
  ...(change.add || change.remove
    ? {
        permissions: new Set(
          [...ROLE_PERMISSIONS[role], ...((change.add ?? []) as never[])].filter((p) => !change.remove?.includes(p)),
        ),
      }
    : {}),
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Droits");
  const co = await createCompany(A.ctx, { legalName: "Droits SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Droits" })).id;
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Zoé",
      birthName: "Fictive",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
  await db
    .update(schema.employees)
    .set({
      gender: "X",
      birthDate: "1990-02-03",
      birthPlace: "VilleFictive",
      nationality: "NationFictive",
      addressLine: "1 rue Fictive",
      accountHolder: "Titulaire Fictif",
    })
    .where(eq(schema.employees.id, emp));
  const csv =
    "date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement\n2026-11-02;T1;Cuisine;440,00;10;;10;CB";
  await importSalesFile(A.ctx, { establishmentId: est, fileName: "s.csv", content: csv, today: "2026-11-04" });
});
afterAll(async () => {
  await pool.end();
});

describe("un accès retiré ou ajouté à une personne compte partout", () => {
  it("ventes retirées : absentes du suivi de la masse salariale", async () => {
    const week = { from: "2026-11-02", to: "2026-11-08" };
    const full = await getPayrollTracking(as("manager"), est, week, "2026-11-04");
    const less = await getPayrollTracking(as("manager", { remove: ["sales.view"] }), est, week, "2026-11-04");
    expect(JSON.stringify(full)).toContain("400.00");
    expect(JSON.stringify(less)).not.toContain("400.00");
  });

  it("personnes prévenues et évaluateurs : le droit de la personne, pas celui de son rôle", async () => {
    const add = async (email: string, role: Role, plus: string[], minus: string[]) => {
      const userId = await createUser({ email, displayName: email, password: "MotDePasseTest-123" });
      await db.insert(schema.memberships).values({
        userId,
        organizationId: A.org.id,
        role,
        permissionsAdded: plus,
        permissionsRemoved: minus,
      });
      return userId;
    };
    const plus = await add("plus@test.local", "viewer", ["connect.manage", "team.manage"], []);
    const moins = await add("moins@test.local", "admin", [], ["connect.manage", "team.manage"]);
    const managers = await connectManagers(db, A.org.id);
    expect(managers).toContain(plus);
    expect(managers).not.toContain(moins);
    const reviewers = (await reviewerCandidates(A.ctx)).map((r) => r.id);
    expect(reviewers).toContain(plus);
    expect(reviewers).not.toContain(moins);
  });
});

describe("état civil, adresse et banque d'un salarié", () => {
  const marks = /1990-02-03|03\/02\/1990|VilleFictive|NationFictive|1 rue Fictive|Titulaire Fictif/;
  it.each(["chef", "controller"] as Role[])("%s : voit l'équipe, pas les données personnelles", async (role) => {
    const ctx = as(role);
    expect(JSON.stringify(await listEmployees(ctx, [est]))).not.toMatch(marks);
    const e = await getEmployee(ctx, emp);
    expect(JSON.stringify(e)).not.toMatch(marks);
    expect(JSON.stringify(e)).toContain("Fictive");
    const rows = await personnelRegister(ctx, [est]);
    expect(JSON.stringify(rows)).not.toMatch(marks);
    const csv = registerCsv(rows, true, !seesCivilStatus(ctx));
    expect(csv).not.toMatch(marks);
    expect(csv).toContain("Non communiqué (droit restreint)");
  });
  it.each(["owner", "manager", "rh"] as Role[])("%s : gère les dossiers, voit tout l'état civil", async (role) => {
    const ctx = as(role);
    expect(JSON.stringify(await getEmployee(ctx, emp))).toMatch(/VilleFictive/);
    expect(registerCsv(await personnelRegister(ctx, [est]), false, !seesCivilStatus(ctx))).toMatch(/NationFictive/);
  });
});

describe("RH › Masse salariale", () => {
  it("le rôle RH lit les paramètres ; un serveur reste refusé", async () => {
    await expect(getPayrollParameters(as("rh"), est)).resolves.toEqual([]);
    await expect(getPayrollParameters(as("staff"), est)).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});

describe("connexion : essais envoyés au même instant", () => {
  const counts = async (ip: string) =>
    (await db.select().from(schema.authThrottle).where(eq(schema.authThrottle.kind, "login_account"))).filter((r) =>
      r.ip.endsWith(`|${ip}`),
    ).length;
  it("30 mauvais essais ensemble : 5 au plus sont examinés, puis le bon mot de passe est refusé", async () => {
    await createUser({ email: "rafale@test.local", displayName: "Rafale", password: "MotDePasseTest-123" });
    const meta = { ip: "10.13.0.1", userAgent: "vitest" };
    const r = await Promise.all(Array.from({ length: 30 }, (_, i) => login("rafale@test.local", `faux-${i}`, meta)));
    expect(r.every((x) => x.ok === false)).toBe(true);
    expect(await counts("10.13.0.1")).toBeLessThanOrEqual(5);
  });
  it("une connexion réussie ne laisse aucun essai compté", async () => {
    const id = await createUser({ email: "bonne@test.local", displayName: "Bonne", password: "MotDePasseTest-123" });
    const r = await login("bonne@test.local", "MotDePasseTest-123", { ip: "10.13.0.2", userAgent: "vitest" });
    expect(r.ok).toBe(true);
    expect(await counts("10.13.0.2")).toBe(0);
    const left = await db
      .select()
      .from(schema.authThrottle)
      .where(and(eq(schema.authThrottle.kind, "login_global"), eq(schema.authThrottle.ip, `acct-all:user:${id}`)));
    expect(left).toEqual([]);
  });
});

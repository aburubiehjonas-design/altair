import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import {
  employeeAccess,
  grantEmployeeAccess,
  grantEmployeeAccessBulk,
  setEmployeeAccessParts,
} from "@/lib/services/team/employee-space";
import {
  getPinPolicy,
  myPinStatus,
  setOwnPin,
  setPin,
  setPinPolicy,
  verifyEmployeePin,
} from "@/lib/services/team/clock";
import { loadAccessContext } from "@/lib/services/core/access";
import { PermissionDeniedError, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const ids: Record<string, string> = {};
const contract = {
  kind: "cdi" as const,
  startDate: "2026-01-01",
  position: "Commis",
  weeklyHours: "35",
  hourlyRateGross: "12",
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Acces");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Accès SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Accès Paris" })).id;
  for (const [k, first, email] of [
    ["ana", "Ana", "ana@test.local"],
    ["ben", "Ben", "ben@test.local"],
    ["cyd", "Cyd", "cyd@test.local"],
    ["dan", "Dan", null],
  ] as const) {
    ids[k] = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Cuisine",
        firstName: first,
        birthName: "Exemple",
        email: email ?? undefined,
        contract,
      })
    ).id;
  }
});
afterAll(async () => {
  await pool.end();
});

async function ctxOf(employeeId: string): Promise<AccessContext> {
  const [e] = await db
    .select({ userId: schema.employees.userId })
    .from(schema.employees)
    .where(eq(schema.employees.id, employeeId));
  return (await loadAccessContext(e!.userId!, A.org.id))!;
}

describe("Accès salarié : plusieurs accès à la fois, plusieurs salariés d'un coup", () => {
  it("RH et planning + HACCP pour une même personne, puis changement des cases", async () => {
    await grantEmployeeAccess(A.ctx, ids.ana!, undefined, ["rh", "haccp"]);
    const c = await ctxOf(ids.ana!);
    expect(c.role).toBe("rh");
    for (const p of ["team.manage", "haccp.record", "haccp.view", "self.view"] as const)
      expect(hasPermission(c, p)).toBe(true);
    expect(hasPermission(c, "finance.view")).toBe(false);
    expect(
      (await employeeAccess(A.ctx, ids.ana!)).linked &&
        ((await employeeAccess(A.ctx, ids.ana!)) as { parts: string[] }).parts,
    ).toEqual(["haccp", "rh"]);

    expect(await setEmployeeAccessParts(A.ctx, ids.ana!, ["espace", "haccp", "rh"])).toEqual(["espace", "haccp", "rh"]);
    expect(hasPermission(await ctxOf(ids.ana!), "cash.count")).toBe(true);
    // Espace salarié seul : plus d'HACCP.
    await setEmployeeAccessParts(A.ctx, ids.ana!, ["espace"]);
    const c2 = await ctxOf(ids.ana!);
    expect(c2.role).toBe("staff");
    expect(hasPermission(c2, "haccp.record")).toBe(false);
    expect(hasPermission(c2, "self.view")).toBe(true);
    await expect(setEmployeeAccessParts(A.ctx, ids.ana!, [])).rejects.toThrow(/au moins/);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "employee.access_kind")));
    expect(audit.length).toBeGreaterThanOrEqual(2);
  });

  it("un responsable sans données sensibles n'ouvre pas d'accès RH, ni ne le retire", async () => {
    const manager: AccessContext = { ...A.ctx, role: "manager" };
    await expect(grantEmployeeAccess(manager, ids.ben!, undefined, ["haccp", "rh"])).rejects.toThrow(
      /que vous n'avez pas/,
    );
    await grantEmployeeAccess(A.ctx, ids.ben!, undefined, ["rh"]);
    await expect(setEmployeeAccessParts(manager, ids.ben!, ["haccp"])).rejects.toThrow(/que vous n'avez pas/);
    await expect(grantEmployeeAccessBulk(B.ctx, [ids.cyd!], ["haccp"])).resolves.toMatchObject({
      results: [{ ok: false }],
    });
  });

  it("ouverture en groupe : chacun traité, refus expliqué sans bloquer les autres", async () => {
    const r = await grantEmployeeAccessBulk(A.ctx, [ids.cyd!, ids.dan!, "pas-un-id"], ["espace", "haccp"]);
    expect(r.label).toBe("Espace salarié + HACCP");
    expect(r.results).toHaveLength(2);
    const cyd = r.results.find((x) => x.employeeId === ids.cyd)!,
      dan = r.results.find((x) => x.employeeId === ids.dan)!;
    expect(cyd).toMatchObject({ ok: true, name: "Cyd Exemple" });
    expect(cyd.token).toBeTruthy();
    expect(dan).toMatchObject({ ok: false });
    expect(dan.error).toMatch(/e-mail/);
    expect((await ctxOf(ids.cyd!)).role).toBe("staff");
    await expect(grantEmployeeAccessBulk(A.ctx, [], ["haccp"])).rejects.toThrow(/au moins un salarié/);
    await expect(grantEmployeeAccessBulk({ ...A.ctx, role: "staff" }, [ids.cyd!], ["haccp"])).rejects.toThrow(
      PermissionDeniedError,
    );
  });
});

describe("Code à 4 chiffres : fixé par le responsable ou choisi par le salarié", () => {
  it("par défaut le responsable fixe ; option « le salarié choisit » ; jamais le code d'un autre", async () => {
    const cyd = await ctxOf(ids.cyd!);
    expect((await getPinPolicy(A.ctx, est)).byEmployee).toBe(false);
    expect(await myPinStatus(cyd)).toEqual([
      { employeeId: ids.cyd, establishment: "Accès Paris", hasPin: false, canChoose: false },
    ]);
    await expect(setOwnPin(cyd, ids.cyd!, "4827")).rejects.toThrow(/responsable fixe/);
    await expect(setPinPolicy(cyd, est, true)).rejects.toThrow(PermissionDeniedError);
    await expect(setPinPolicy(B.ctx, est, true)).rejects.toThrow(PermissionDeniedError);

    await setPinPolicy(A.ctx, est, true);
    expect((await getPinPolicy(A.ctx, est)).byEmployee).toBe(true);
    await expect(setOwnPin(cyd, ids.cyd!, "1234")).rejects.toThrow(/trop simple/);
    await expect(setOwnPin(cyd, ids.ana!, "4827")).rejects.toThrow(/introuvable/);
    await setOwnPin(cyd, ids.cyd!, "4827");
    expect((await myPinStatus(cyd))[0]).toMatchObject({ hasPin: true, canChoose: true });
    await expect(verifyEmployeePin(A.ctx, ids.cyd!, "4827", new Date(), db)).resolves.toBeUndefined();
    await expect(verifyEmployeePin(A.ctx, ids.cyd!, "9999", new Date(), db)).rejects.toThrow();
    // Le responsable garde la main.
    await setPin(A.ctx, ids.cyd!, "5931");
    await expect(verifyEmployeePin(A.ctx, ids.cyd!, "5931", new Date(), db)).resolves.toBeUndefined();
    const [a] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "clock.pin_self_set")));
    // On ne contrôle que les champs porteurs de contenu : les identifiants et les
    // empreintes de chaîne sont aléatoires et peuvent contenir « 4827 » par hasard.
    expect(a).toBeDefined();
    expect(JSON.stringify({ before: a!.before, after: a!.after, reason: a!.reason, source: a!.source })).not.toContain(
      "4827",
    );
  });

  it("accès HACCP seul (sans espace salarié) : peut aussi choisir son code", async () => {
    await setEmployeeAccessParts(A.ctx, ids.ben!, ["haccp"]);
    const ben = await ctxOf(ids.ben!);
    expect(hasPermission(ben, "self.view")).toBe(false);
    await setOwnPin(ben, ids.ben!, "7351");
    expect((await myPinStatus(ben))[0]!.hasPin).toBe(true);
  });
});

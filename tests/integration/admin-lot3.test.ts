import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";

// Assistance simulée : la requête est marquée comme le fait la session (request-meta.ts).
const meta = vi.hoisted(() => ({ assistance: false }));
vi.mock("@/lib/web/request-meta", () => ({
  currentRequestMeta: () => ({ inRequest: meta.assistance, ip: null, userAgent: null, assistance: meta.assistance }),
  markAssistanceRequest: () => {},
}));

import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee, updateEmployee } from "@/lib/services/team/team";
import { getEmployee } from "@/lib/services/team/team-lecture";
import { suspendOrganization } from "@/lib/services/platform/platform";
import { inviteMember } from "@/lib/services/account/members-invitations";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let R: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("ALTAIR");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, A.org.id));
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
  R = await makeTenant("Bistrot");
  const co = await createCompany(R.ctx, { legalName: "Bistrot SAS" });
  est = (await createEstablishment(R.ctx, { companyId: co.id, name: "Bistrot Paris" })).id;
  emp = (
    await createEmployee(R.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Inès",
      birthName: "Exemple",
      socialSecurity: "295037512345683",
      medicalVisitDate: "2026-11-02",
    })
  ).id;
}, 120_000);

afterAll(async () => {
  meta.assistance = false;
  await pool.end();
});

describe("audit admin lot 3 (v0.603)", () => {
  it("AA-05 : en assistance, NIR, visites et titre de séjour masqués ; « Afficher » est inscrit au journal", async () => {
    const own = await getEmployee(R.ctx, emp);
    expect(own?.canSeeSensitive).toBe(true);
    expect(own?.employee.medicalVisitDate).toBe("2026-11-02");
    meta.assistance = true;
    const assisted = await getEmployee(R.ctx, emp);
    expect(assisted?.assistanceMasked).toBe(true);
    expect(assisted?.canSeeSensitive).toBe(false);
    expect(assisted?.employee.medicalVisitDate).toBeNull();
    expect(assisted?.socialSecurity).toMatch(/^•+5683$/);
    const shown = await getEmployee(R.ctx, emp, { reveal: true });
    expect(shown?.socialSecurity).toBe("295037512345683");
    const [audit] = await db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, emp), eq(schema.auditLog.action, "employee.reveal_sensitive")));
    expect(audit).toBeTruthy();
    // Le formulaire enregistré en assistance ne réécrit pas les données sensibles.
    await updateEmployee(R.ctx, emp, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Inès",
      birthName: "Exemple",
      socialSecurity: "",
    });
    meta.assistance = false;
    const after = await getEmployee(R.ctx, emp, { reveal: true });
    expect(after?.socialSecurity).toBe("295037512345683");
    expect(after?.employee.medicalVisitDate).toBe("2026-11-02");
    expect(after?.employee.team).toBe("Cuisine");
  });

  it("AA-04 : inviter un membre est refusé pendant une assistance", async () => {
    meta.assistance = true;
    await expect(
      inviteMember(R.ctx, { email: "nouveau@exemple.test", displayName: "Nouveau", role: "manager" } as never),
    ).rejects.toThrow(/restaurant lui-même/);
    meta.assistance = false;
  });

  it("AA-12 : motif de suspension au journal du client", async () => {
    await suspendOrganization(A.userId, R.org.id, { ip: null, reason: "  Impayé   hébergement ", notify: true });
    const [row] = await db
      .select({ reason: schema.auditLog.reason, after: schema.auditLog.after })
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, R.org.id), eq(schema.auditLog.action, "platform.organization_suspend")),
      );
    expect(row?.reason).toBe("Impayé hébergement");
  });
});

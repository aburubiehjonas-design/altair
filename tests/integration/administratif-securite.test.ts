/** Audit 360°, chantier 06 : rappels de sécurité (accueil et cloche). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { depositPiece } from "@/lib/services/administratif/administratif-documents";
import { adminBoard } from "@/lib/services/administratif/administratif-board";
import { runSafetyReminders, safetyTodos } from "@/lib/services/administratif/administratif-securite";
import { loadDuerpTemplate, getDuerp, saveDuerpRisk } from "@/lib/services/compliance/compliance-duerp";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { makeTenant, resetTestDatabase } from "./helpers";

const now = new Date("2026-12-23T10:00:00Z");
const T = "2026-12-23";
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: { id: string; name: string }, estB: { id: string; name: string };
const o = { rh: true, multi: false, today: T };
const deposit = (piece: string, issuedOn: string, expiresOn?: string) =>
  depositPiece(
    A.ctx,
    { establishmentId: est.id, piece, issuedOn, expiresOn },
    { fileName: `${piece}.pdf`, bytes: new TextEncoder().encode(`%PDF-1.4\n% ${piece} ${issuedOn}\n`) },
  );
const sent = () =>
  db
    .select()
    .from(schema.notificationDeliveries)
    .where(
      and(
        eq(schema.notificationDeliveries.organizationId, A.ctx.organizationId),
        eq(schema.notificationDeliveries.category, "securite_restaurant"),
      ),
    );

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Securite");
  B = await makeTenant("SecuriteVoisin");
  const make = async (t: typeof A, name: string) => {
    const co = await createCompany(t.ctx, { legalName: `${name} SAS` });
    return { id: (await createEstablishment(t.ctx, { companyId: co.id, name })).id, name };
  };
  est = await make(A, "Bistrot Fictif");
  estB = await make(B, "Voisin");
});
afterAll(async () => {
  await pool.end();
});

describe("rappels de sécurité", () => {
  it("rien de déposé : aucun rappel, aucune notification", async () => {
    expect(await safetyTodos(A.ctx, est, o)).toEqual([]);
    expect(await runSafetyReminders(now, 11)).toBe(0);
  });

  it("ancien rapport et action dépassée : deux tâches, l'action en urgent, et le dossier n'est plus complet à tort", async () => {
    await deposit("ext", "2019-03-10");
    await deposit("elec", "2019-03-10", "2028-01-01");
    await loadDuerpTemplate(A.ctx, est.id);
    const r = (await getDuerp(A.ctx, est.id)).units[0]!.risks[0]!;
    await saveDuerpRisk(A.ctx, {
      id: r.id,
      unitId: r.unitId,
      hazard: r.hazard,
      situation: r.situation,
      plannedAction: "Poser un tapis antidérapant",
      actionDue: "2026-12-01",
    });
    const list = await safetyTodos(A.ctx, est, o);
    expect(list.map((t) => [t.module, t.level, t.date])).toEqual([
      ["administratif", "semaine", null],
      ["administratif", "urgent", "2026-12-01"],
    ]);
    expect(list[0]!.href).toBe(`/administratif/documents?e=${est.id}&piece=ext#deposer`);
    expect(list[1]!.detail).toContain("tapis antidérapant");
    const b = await adminBoard(A.ctx, est.id, { only: ["ext", "elec"] });
    expect(b.pieces.find((p) => p.code === "ext")!.state).toBe("verifier");
    expect(b.pieces.find((p) => p.code === "elec")!.state).toBe("pret");
    const home = await homeTodo(A.ctx, ["rh"], now);
    expect(home.tasks.some((t) => t.key === `securite-controle-ext-${est.id}`)).toBe(true);
  });

  it("droits et isolation : un autre compte est refusé, sans le module RH le DUERP n'est pas rappelé", async () => {
    await expect(safetyTodos(B.ctx, est, o)).rejects.toThrow(PermissionDeniedError);
    await expect(safetyTodos({ ...A.ctx, role: "staff" }, est, o)).rejects.toThrow(PermissionDeniedError);
    expect(await safetyTodos(A.ctx, est, { ...o, rh: false })).toHaveLength(1);
    expect(await safetyTodos(B.ctx, estB, o)).toEqual([]);
  });

  it("cloche : une seule notification par semaine, jamais la nuit", async () => {
    expect(await runSafetyReminders(now, 3)).toBe(0);
    expect(await runSafetyReminders(now, 11)).toBe(1);
    const first = await sent();
    expect(first.length).toBeGreaterThan(0);
    expect(first[0]!.title).toBe("Bistrot Fictif : sécurité à mettre à jour");
    const [bell] = await db
      .select()
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.organizationId, A.ctx.organizationId),
          eq(schema.notifications.kind, "securite_a_jour"),
        ),
      );
    expect(bell!.body).toContain("tapis antidérapant");
    expect(bell!.href).toBe(`/administratif/controles/securite?e=${est.id}`);
    expect(await runSafetyReminders(now, 12)).toBe(0);
    expect(await sent()).toHaveLength(first.length);
  });
});

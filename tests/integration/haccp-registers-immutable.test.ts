import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { closeCorrectiveAction, reportCorrectiveAction } from "@/lib/services/haccp/haccp-corrective";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. Les gardes sont en base : même un accès direct ne peut pas réécrire ces registres.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Registres");
  est = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "Registres SAS" })).id,
      name: "Registres Paris",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Registres HACCP et pointages : non-altérabilité garantie par la base", () => {
  it("action corrective : seule la clôture est permise, une fois ; jamais supprimée", async () => {
    const id = await reportCorrectiveAction(A.ctx, {
      establishmentId: est,
      title: "Produit suspect en chambre froide",
    });
    const CA = schema.haccpCorrectiveActions;
    await expect(db.update(CA).set({ title: "Autre titre" }).where(eq(CA.id, id))).rejects.toThrow();
    await closeCorrectiveAction(A.ctx, id, "Produits jetés, chambre froide nettoyée");
    await expect(db.update(CA).set({ actionTaken: "Texte réécrit" }).where(eq(CA.id, id))).rejects.toThrow();
    await expect(db.delete(CA).where(eq(CA.id, id))).rejects.toThrow();
    expect((await db.select().from(CA).where(eq(CA.id, id)))[0]!.actionTaken).toBe(
      "Produits jetés, chambre froide nettoyée",
    );
  });

  it("passage nuisibles signé : contenu figé, annulation seule ; jamais supprimé", async () => {
    const V = schema.pestControlVisits;
    const [v] = await db
      .insert(V)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        visitOn: "2026-11-20",
        technicianName: "Technicien",
        activity: "aucune",
        findings: "RAS",
        signedAt: new Date(),
        signerName: "Technicien",
        signature: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
        recordedBy: A.ctx.userId,
      })
      .returning();
    await expect(db.update(V).set({ findings: "Constat réécrit" }).where(eq(V.id, v!.id))).rejects.toThrow();
    await expect(db.delete(V).where(eq(V.id, v!.id))).rejects.toThrow();
    await db
      .update(V)
      .set({ cancelledAt: new Date(), cancelledBy: A.ctx.userId, cancelReason: "Saisi en double" })
      .where(eq(V.id, v!.id));
    await expect(db.update(V).set({ cancelReason: "Autre motif" }).where(eq(V.id, v!.id))).rejects.toThrow();
  });

  it("pointage : heure figée, validation ou annulation motivée seulement ; jamais supprimé", async () => {
    const e = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Pointage",
      birthName: "Fictif",
    });
    const C = schema.clockEvents;
    const [c] = await db
      .insert(C)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        employeeId: e.id,
        kind: "in",
        at: new Date("2026-11-20T09:00:00Z"),
        day: "2026-11-20",
        source: "manuel",
        status: "a_valider",
        createdBy: A.ctx.userId,
      })
      .returning();
    await expect(
      db
        .update(C)
        .set({ at: new Date("2026-11-20T08:00:00Z") })
        .where(eq(C.id, c!.id)),
    ).rejects.toThrow();
    await expect(db.delete(C).where(eq(C.id, c!.id))).rejects.toThrow();
    await expect(db.update(C).set({ status: "annule" }).where(eq(C.id, c!.id))).rejects.toThrow();
    await db
      .update(C)
      .set({ status: "annule", cancelReason: "Erreur de saisie", reviewedBy: A.ctx.userId, reviewedAt: new Date() })
      .where(eq(C.id, c!.id));
    await expect(db.update(C).set({ status: "ok" }).where(eq(C.id, c!.id))).rejects.toThrow();
  });
});

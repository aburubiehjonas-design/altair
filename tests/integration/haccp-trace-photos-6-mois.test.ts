import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { purgeOldTracePhotos, recordTrace, tracePhotoCutoff } from "@/lib/services/haccp/haccp-trace";
import { makeTenant, resetTestDatabase } from "./helpers";

// Photos d'étiquettes gardées 6 mois puis effacées (Jonas, 13/12/2026) ; le texte de traçabilité reste.
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Photos 6 mois");
  const co = await createCompany(A.ctx, { legalName: "Photos SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("photos d'étiquettes : 6 mois puis effacées", () => {
  it("efface les photos de plus de 6 mois, garde les récentes et le texte de l'étiquette", async () => {
    const old = await recordTrace(
      A.ctx,
      { establishmentId: est, productLabel: "Crème ancienne", usage: "ouverture", lotNumber: "L-OLD" },
      null,
    );
    const recent = await recordTrace(
      A.ctx,
      { establishmentId: est, productLabel: "Crème récente", usage: "ouverture" },
      jpeg,
    );
    const P = schema.traceLabelPhotos;
    await db.insert(P).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      traceLabelId: old.id,
      data: Buffer.from(jpeg),
      mime: "image/jpeg",
      size: jpeg.length,
      addedBy: A.ctx.userId,
      createdAt: new Date(Date.now() - 200 * 86_400_000),
    });
    expect(await purgeOldTracePhotos()).toBe(1);
    expect(await db.select({ id: P.id }).from(P).where(eq(P.traceLabelId, old.id))).toHaveLength(0);
    expect(await db.select({ id: P.id }).from(P).where(eq(P.traceLabelId, recent.id))).toHaveLength(1);
    const [label] = await db.select().from(schema.traceLabels).where(eq(schema.traceLabels.id, old.id));
    expect(label?.lotNumber).toBe("L-OLD");
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "haccp.trace_photos_expired"));
    expect(audit).toHaveLength(1);
    expect(await purgeOldTracePhotos()).toBe(0);
  });
  it("une photo récente ne peut toujours pas être effacée en base", async () => {
    await expect(db.delete(schema.traceLabelPhotos)).rejects.toThrow();
  });
  it("C01-090 : garde l'heure de la photo et l'heure de réception", async () => {
    const takenAt = new Date(Date.now() - 50 * 60_000);
    const r = await recordTrace(
      A.ctx,
      { establishmentId: est, productLabel: "À identifier", usage: "reception" },
      jpeg,
      undefined,
      takenAt,
    );
    const [l] = await db.select().from(schema.traceLabels).where(eq(schema.traceLabels.id, r.id));
    expect(l!.takenAt).toEqual(takenAt);
    expect(l!.createdAt.getTime() - takenAt.getTime()).toBeGreaterThan(49 * 60_000);
  });
  it("la date limite est 6 mois et 1 jour avant", () => {
    expect(tracePhotoCutoff(new Date("2026-12-13T10:00:00Z")).toISOString().slice(0, 10)).toBe("2026-06-12");
  });
});

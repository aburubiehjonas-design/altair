import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { completeTrace, recordTrace, UNIDENTIFIED_TRACE_LABEL } from "@/lib/services/haccp/haccp-trace";
import { purgeOldTracePhotos, tracePhotoCutoff } from "@/lib/services/haccp/haccp-trace-lecture";
import { searchLot, unidentifiedPhotos } from "@/lib/services/haccp/haccp-lot-search";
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
  it("C01-306 : fin août, le 30 février n'existe pas ; la limite reste avant les 6 mois de la base", async () => {
    for (const [now, cut] of [
      ["2027-08-29", "2027-02-27"],
      ["2027-08-30", "2027-02-27"],
      ["2027-08-31", "2027-02-27"],
      ["2027-12-31", "2027-06-29"],
      ["2028-08-31", "2028-02-28"],
    ] as const) {
      const c = tracePhotoCutoff(new Date(`${now}T10:00:00Z`));
      expect(c.toISOString().slice(0, 10)).toBe(cut);
      const { rows } = await pool.query("select $1::timestamptz < $2::timestamptz - interval '6 months' as ok", [
        c.toISOString(),
        `${now}T10:00:00Z`,
      ]);
      expect(rows[0].ok).toBe(true);
    }
  });
  it("C01-303 et 304 : la recherche par lot propose la photo, et dit combien de photos restent sans lot écrit", async () => {
    const voisin = await makeTenant("Voisin photos");
    await recordTrace(
      A.ctx,
      { establishmentId: est, productLabel: "Beurre", usage: "reception", lotNumber: "PH-303" },
      jpeg,
    );
    await recordTrace(
      A.ctx,
      { establishmentId: est, productLabel: "Farine", usage: "reception", lotNumber: "PH-3031" },
      null,
    );
    const r = await searchLot(A.ctx, [est], "PH-303");
    expect(r.labels.map((l) => [l.productLabel, l.hasPhoto]).sort()).toEqual([
      ["Beurre", true],
      ["Farine", false],
    ]);
    expect(await unidentifiedPhotos(A.ctx, [est])).toEqual([]);
    const rafale = await recordTrace(
      A.ctx,
      { establishmentId: est, productLabel: UNIDENTIFIED_TRACE_LABEL, usage: "reception" },
      jpeg,
    );
    expect((await unidentifiedPhotos(A.ctx, [est])).map((x) => [x.establishmentName, x.n])).toEqual([["Brasserie", 1]]);
    await expect(unidentifiedPhotos(voisin.ctx, [est])).rejects.toThrow();
    await completeTrace(A.ctx, rafale.id, { productLabel: "Lardons", usage: "reception", lotNumber: "PH-9" });
    expect(await unidentifiedPhotos(A.ctx, [est])).toEqual([]);
  });
});

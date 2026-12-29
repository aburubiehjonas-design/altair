import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import {
  addCreditPhoto,
  listCreditPhotos,
  readCreditPhoto,
  removeCreditPhoto,
} from "@/lib/services/finance/credit-requests-photos";
import { closeCreditRequest, createCreditRequest } from "@/lib/services/finance/credit-requests";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const PDF = new TextEncoder().encode("%PDF-1.4 faux");
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let id: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("PhotoAvoir");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Photo SAS" });
  const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Photo Paris" })).id;
  const sup = (await createSupplier(A.ctx, { name: "Primeur Dupont" })).id;
  id = (
    await createCreditRequest(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      requestDate: "2026-11-22",
      lines: [{ label: "Tomates", unit: "kg", reason: "abime", quantity: "2", unitPriceHt: "3,20" }],
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Photos d'une demande d'avoir", () => {
  it("ajoute, liste, lit et retire une photo ; trace dans le journal", async () => {
    const p = await addCreditPhoto(A.ctx, id, JPEG);
    expect((await listCreditPhotos(A.ctx, id)).map((x) => [x.id, x.mime, x.size])).toEqual([
      [p.id, "image/jpeg", JPEG.length],
    ]);
    const f = await readCreditPhoto(A.ctx, p.id);
    expect([f.mime, f.data.length]).toEqual(["image/jpeg", JPEG.length]);
    const audit = await db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.entityId, id)));
    expect(audit.map((a) => a.action)).toContain("credit_request.photo_add");
    await removeCreditPhoto(A.ctx, p.id);
    expect(await listCreditPhotos(A.ctx, id)).toEqual([]);
  });

  it("refuse un fichier qui n'est pas une image, trop de photos, et une autre organisation", async () => {
    await expect(addCreditPhoto(A.ctx, id, PDF)).rejects.toThrow(/JPEG, PNG ou WebP/);
    await expect(addCreditPhoto(A.ctx, id, new Uint8Array())).rejects.toThrow(/Choisissez/);
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    await expect(addCreditPhoto(viewer, id, JPEG)).rejects.toThrow(PermissionDeniedError);
    const ids = [];
    for (let i = 0; i < 4; i++) ids.push((await addCreditPhoto(A.ctx, id, JPEG)).id);
    await expect(addCreditPhoto(A.ctx, id, JPEG)).rejects.toThrow(/4 photos au maximum/);
    await expect(readCreditPhoto(B.ctx, ids[0]!)).rejects.toThrow(/introuvable/);
    await expect(removeCreditPhoto(B.ctx, ids[0]!)).rejects.toThrow(/introuvable/);
    expect(await listCreditPhotos(B.ctx, id)).toEqual([]);
    expect((await readCreditPhoto(viewer, ids[0]!)).mime).toBe("image/jpeg");
  });

  it("demande soldée : plus d'ajout ni de retrait, les photos restent consultables", async () => {
    const [first] = await listCreditPhotos(A.ctx, id);
    await closeCreditRequest(A.ctx, id, "refused", "Refus du fournisseur");
    await expect(removeCreditPhoto(A.ctx, first!.id)).rejects.toThrow(/Action impossible/);
    await db.delete(schema.creditRequestPhotos).where(eq(schema.creditRequestPhotos.id, first!.id));
    await expect(addCreditPhoto(A.ctx, id, JPEG)).rejects.toThrow(/Action impossible/);
    expect((await listCreditPhotos(A.ctx, id)).length).toBe(3);
  });
});

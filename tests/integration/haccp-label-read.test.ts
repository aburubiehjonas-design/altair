import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { readTraceLabel, traceItemByBarcode } from "@/lib/services/haccp/haccp-trace-lecture";
import { db, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const shot = (text: string) => new Uint8Array([...PNG, ...Buffer.from(`ALTAIR-OCR:${text}`, "utf8")]);
let A: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Etiquette");
});
afterAll(async () => {
  await pool.end();
});

describe("Lecture du lot et de la DLC sur la photo (H-11)", () => {
  it("lit le lot et la DLC, sans rien enregistrer", async () => {
    expect(
      await readTraceLabel(
        A.ctx,
        { photos: [shot("Crème 35 %\nA consommer jusqu'au 28/12/2026\nLOT 2634A12")] },
        "2026-12-14",
      ),
    ).toEqual({ lot: "2634A12", dlc: "2026-12-28", dateKind: "dlc" });
  });
  it("photo illisible ou pas une image : champs vides ; sans droit d'enregistrer : refusé", async () => {
    expect(await readTraceLabel(A.ctx, { photos: [shot("")] }, "2026-12-14")).toEqual({
      lot: null,
      dlc: null,
      dateKind: null,
    });
    expect(await readTraceLabel(A.ctx, { photos: [new TextEncoder().encode("%PDF-1.4 x")] }, "2026-12-14")).toEqual({
      lot: null,
      dlc: null,
      dateKind: null,
    });
    await expect(
      readTraceLabel({ ...A.ctx, role: "viewer" }, { photos: [shot("LOT 1234")] }, "2026-12-14"),
    ).rejects.toThrow(PermissionDeniedError);
  });
});

describe("Produit retrouvé par son code-barres (H-16)", () => {
  it("code connu de l'organisation : nom du produit ; inconnu ou faux : rien", async () => {
    const B = await makeTenant("Autre");
    await db.insert(schema.purchaseItems).values({
      organizationId: A.ctx.organizationId,
      name: "Crème 35 % 1 L",
      unit: "L",
      category: "cremerie",
      barcode: "3017620422003",
    });
    expect(await traceItemByBarcode(A.ctx, "3017620422003")).toEqual({
      code: "3017620422003",
      name: "Crème 35 % 1 L",
      error: null,
    });
    // Tour 147 : le code du carton retrouve le produit dont la fiche porte le code de l'unité.
    expect((await traceItemByBarcode(A.ctx, "13017620422000")).name).toBe("Crème 35 % 1 L");
    expect((await traceItemByBarcode(B.ctx, "3017620422003")).name).toBeNull();
    expect((await traceItemByBarcode(A.ctx, "3017620422004")).error).not.toBeNull();
  });
});

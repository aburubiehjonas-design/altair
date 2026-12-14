import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { readTraceLabel } from "@/lib/services/haccp-trace";
import { makeTenant, resetTestDatabase } from "./helpers";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const shot = (text: string) => new Uint8Array([...PNG, ...Buffer.from(`ALTAIR-OCR:${text}`, "utf8")]);
let A: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => { await resetTestDatabase(); A = await makeTenant("Etiquette"); });
afterAll(async () => { await pool.end(); });

describe("Lecture du lot et de la DLC sur la photo (H-11)", () => {
  it("lit le lot et la DLC, sans rien enregistrer", async () => {
    expect(await readTraceLabel(A.ctx, { photos: [shot("Crème 35 %\nA consommer jusqu'au 28/12/2026\nLOT 2634A12")] }, "2026-12-14")).toEqual({ lot: "2634A12", dlc: "2026-12-28", dateKind: "dlc" });
  });
  it("photo illisible ou pas une image : champs vides ; sans droit d'enregistrer : refusé", async () => {
    expect(await readTraceLabel(A.ctx, { photos: [shot("")] }, "2026-12-14")).toEqual({ lot: null, dlc: null, dateKind: null });
    expect(await readTraceLabel(A.ctx, { photos: [new TextEncoder().encode("%PDF-1.4 x")] }, "2026-12-14")).toEqual({ lot: null, dlc: null, dateKind: null });
    await expect(readTraceLabel({ ...A.ctx, role: "viewer" }, { photos: [shot("LOT 1234")] }, "2026-12-14")).rejects.toThrow(PermissionDeniedError);
  });
});

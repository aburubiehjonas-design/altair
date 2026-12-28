import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Audit du 23/12, tour 22 : une tablette partagée garde une saisie faite sans réseau, puis un autre compte s'y connecte. */
const session = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({
  currentSession: async () => ({ ctx: session.ctx }),
  requirePage: async () => ({ ctx: session.ctx }),
}));
import { syncOfflineHaccpAction, syncOfflineReadingsAction } from "@/app/(app)/haccp/actions";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, frigo: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tablette");
  B = await makeTenant("AutreRestaurant");
  const co = await createCompany(A.ctx, { legalName: "Tablette SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cuisine" })).id;
  const e = await saveEquipment(A.ctx, null, {
    establishmentId: est,
    name: "Frigo 1",
    kind: "refrigerateur",
    tempMin: "0",
    tempMax: "4",
  });
  frigo = e.id;
});
afterAll(async () => {
  await pool.end();
});

describe("saisie gardée sans réseau par un autre compte", () => {
  const ref = randomUUID();
  const batch = () => ({
    establishmentId: est,
    readAt: new Date(Date.now() - 60_000).toISOString(),
    entries: [{ equipmentId: frigo, temperature: "3", correctiveAction: "", comment: "", clientRef: ref }],
  });
  const cleaning = () => ({
    id: randomUUID(),
    establishmentId: est,
    at: new Date().toISOString(),
    label: "Nettoyage",
    payload: { kind: "nettoyage" as const, taskIds: [randomUUID()], comment: "" },
  });
  it("autre restaurant ou compte sans droit d'enregistrer : gardée, ni refusée ni envoyée", async () => {
    const readOnly = { ...(A.ctx as AccessContext), role: "viewer" as const, permissions: null };
    for (const ctx of [B.ctx, readOnly]) {
      session.ctx = ctx;
      expect(await syncOfflineReadingsAction(batch())).toMatchObject({ ok: false, retry: false, other: true });
      expect(await syncOfflineHaccpAction(cleaning())).toMatchObject({ ok: false, retry: false, other: true });
    }
  });
  it("retour du compte d'origine : envoyée une fois ; une vraie erreur reste un refus", async () => {
    session.ctx = A.ctx;
    expect(await syncOfflineReadingsAction(batch())).toMatchObject({ ok: true });
    expect(await syncOfflineReadingsAction(batch())).toMatchObject({ ok: true });
    const rows = await db
      .select()
      .from(schema.temperatureReadings)
      .where(eq(schema.temperatureReadings.clientRef, ref));
    expect(rows).toHaveLength(1);
    const refused = await syncOfflineReadingsAction({ ...batch(), establishmentId: "abîmé" });
    expect(refused).toMatchObject({ ok: false, retry: false });
    expect(refused.other).toBeUndefined();
  });
  it("mesure hors plage prise sans réseau : l'envoi le dit, même si la première réponse s'est perdue (tour 153)", async () => {
    session.ctx = A.ctx;
    const b = batch();
    const chaud = { ...b, entries: [{ ...b.entries[0]!, temperature: "9", clientRef: randomUUID() }] };
    expect(await syncOfflineReadingsAction(chaud)).toMatchObject({ ok: true, nonConform: 1 });
    expect(await syncOfflineReadingsAction(chaud)).toMatchObject({ ok: true, nonConform: 1 });
    const rows = await db
      .select()
      .from(schema.temperatureReadings)
      .where(eq(schema.temperatureReadings.clientRef, chaud.entries[0]!.clientRef));
    expect(rows).toHaveLength(1);
  });
});

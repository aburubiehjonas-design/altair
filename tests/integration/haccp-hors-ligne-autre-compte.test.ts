import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { saveChecklistTemplate } from "@/lib/services/haccp/haccp-listes-controle";
import { saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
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
  it("photos prises sans réseau : enregistrées avec la saisie, une seule fois ; une photo abîmée ne la bloque pas (tour 251)", async () => {
    session.ctx = A.ctx;
    const jpeg = () => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2])], "photo.jpg", { type: "image/jpeg" });
    const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Plonge" });
    const evier = await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: "Évier", frequency: "jour" });
    const sol = await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: "Sol", frequency: "jour" });
    const fait = { ...cleaning(), payload: { ...cleaning().payload, taskIds: [evier.id, sol.id] } };
    const jointes = new FormData();
    jointes.append(`p:${evier.id}`, jpeg());
    jointes.append(`p:${sol.id}`, new File(["illisible"], "photo.jpg", { type: "image/jpeg" }));
    for (let i = 0; i < 2; i++)
      expect(await syncOfflineHaccpAction(fait, undefined, jointes)).toMatchObject({ ok: true });
    const actes = await db.select().from(schema.cleaningRecords).where(eq(schema.cleaningRecords.clientRef, fait.id));
    expect(actes).toHaveLength(2);
    const preuves = await db.select().from(schema.cleaningRecordPhotos);
    expect(preuves.map((p) => p.recordId)).toEqual([actes.find((r) => r.taskId === evier.id)!.id]);

    const liste = await saveChecklistTemplate(A.ctx, null, {
      establishmentId: est,
      name: "Fermeture",
      items: ["Gaz coupé", "Plans désinfectés"],
      photoItems: [1],
    });
    const remplie = {
      ...cleaning(),
      label: "Fermeture",
      payload: {
        kind: "liste" as const,
        templateId: liste.id,
        answers: [
          { answer: "oui" as const, comment: "" },
          { answer: "oui" as const, comment: "" },
        ],
        comment: "",
      },
    };
    const preuve = new FormData();
    preuve.append("p:1", jpeg());
    for (let i = 0; i < 2; i++)
      expect(await syncOfflineHaccpAction(remplie, undefined, preuve)).toMatchObject({ ok: true });
    const photos = await db.select().from(schema.checklistRunPhotos);
    expect(photos.map((p) => p.itemIndex)).toEqual([1]);
  });
});

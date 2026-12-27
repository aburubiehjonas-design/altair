import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  addTracePhotos,
  completeTrace,
  recordTrace,
  removeTracePhoto,
  UNIDENTIFIED_TRACE_LABEL,
} from "@/lib/services/haccp/haccp-trace";
import { retireThermometer } from "@/lib/services/haccp/haccp-thermometers";
import { makeTenant, resetTestDatabase } from "./helpers";

// Appli HACCP, tour 142 : deux personnes touchent la même étiquette (ou le même thermomètre) au même moment.
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const P = schema.traceLabelPhotos;
const visibles = (id: string) =>
  db
    .select({ id: P.id })
    .from(P)
    .where(and(eq(P.traceLabelId, id), isNull(P.removedAt)));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Etiquette a deux");
  const co = await createCompany(A.ctx, { legalName: "Deux SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
});
afterAll(async () => {
  await pool.end();
});

const rafale = () =>
  recordTrace(A.ctx, { establishmentId: est, productLabel: UNIDENTIFIED_TRACE_LABEL, usage: "ouverture" }, jpeg);

/** Un collègue complète l'étiquette ; `geste` part avant qu'il ait fini et doit attendre son verrou. */
async function pendantQueCompletee(id: string, geste: () => Promise<unknown>) {
  let suite: Promise<unknown> = Promise.resolve();
  const neuve = await db.transaction(async (tx) => {
    const row = await completeTrace(A.ctx, id, { productLabel: "Crème", usage: "ouverture" }, tx as unknown as DB);
    suite = geste().then(
      () => "enregistré",
      (e: Error) => e.message,
    );
    await new Promise((r) => setTimeout(r, 400));
    return row;
  });
  return { neuve, reponse: await suite };
}

describe("même étiquette, deux personnes", () => {
  it("une photo ajoutée pendant qu'un collègue complète ne se perd pas en silence", async () => {
    const old = await rafale();
    const { neuve, reponse } = await pendantQueCompletee(old.id, () => addTracePhotos(A.ctx, old.id, [jpeg]));
    expect(reponse).toMatch(/collègue vient de compléter/);
    expect(await visibles(old.id)).toHaveLength(1);
    expect(await visibles(neuve.id)).toHaveLength(1);
  });

  it("une photo retirée au même moment : la personne est prévenue, la photo reste visible", async () => {
    const old = await rafale();
    const [photo] = await visibles(old.id);
    const { neuve, reponse } = await pendantQueCompletee(old.id, () => removeTracePhoto(A.ctx, photo!.id));
    expect(reponse).toMatch(/collègue vient de compléter/);
    expect(await visibles(neuve.id)).toHaveLength(1);
  });

  it("un thermomètre déjà retiré garde sa date de retrait", async () => {
    const H = schema.haccpThermometers;
    const [t] = await db
      .insert(H)
      .values({ organizationId: A.ctx.organizationId, establishmentId: est, name: "Sonde 1", kind: "sonde" })
      .returning();
    const retireLe = new Date("2026-12-01T10:00:00Z");
    let suite: Promise<unknown> = Promise.resolve();
    await db.transaction(async (tx) => {
      await tx.update(H).set({ archivedAt: retireLe }).where(eq(H.id, t!.id));
      suite = retireThermometer(A.ctx, t!.id);
      await new Promise((r) => setTimeout(r, 400));
    });
    await suite;
    const [apres] = await db.select().from(H).where(eq(H.id, t!.id));
    expect(apres!.archivedAt?.toISOString()).toBe(retireLe.toISOString());
  });
});

/**
 * Suppression d'un établissement : les archives HACCP gardent aussi les PDF importés tels quels (C01-204), et une période
 * trop remplie pour un seul dossier est découpée au lieu de bloquer la suppression (C01-205).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { deleteEstablishment } from "@/lib/services/account/establishment-deletion";
import { recordTemperatures, saveEquipment } from "@/lib/services/haccp/haccp";
import { archiveHaccpBeforePurge, haccpArchivePdf, listHaccpArchives } from "@/lib/services/haccp/haccp-archive";
import { cancelHaccpImport, commitHaccpImport, listHaccpImports } from "@/lib/services/haccp/haccp-import";
import { makeTenant, markArchivesTaken, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let companyId: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Archives complètes");
  companyId = (await createCompany(A.ctx, { legalName: "Archives SAS" })).id;
});
afterAll(async () => {
  await pool.end();
});

/** PDF sans tableau lisible : ALTAIR le garde tel quel. */
async function scan(title: string) {
  const d = await PDFDocument.create();
  d.addPage().drawText(title);
  return d.save();
}
const site = async (name: string) => (await createEstablishment(A.ctx, { companyId, name })).id;
const archives = async (name: string) =>
  (await listHaccpArchives(A.ctx)).filter((a) => a.establishmentName.startsWith(name));

describe("archives HACCP d'un établissement supprimé", () => {
  it("un PDF importé et gardé tel quel n'est pas perdu, à l'octet près ; un import annulé n'y est pas", async () => {
    const id = await site("Ancienne salle");
    const bytes = await scan("Nettoyage du 03/10/2026 au 28/10/2026");
    for (const [fileName, b] of [
      ["nettoyage octobre.pdf", bytes],
      ["nettoyage erreur.pdf", await scan("Mauvais fichier")],
    ] as const)
      await commitHaccpImport(A.ctx, { establishmentId: id, fileName, bytes: b, kind: "nettoyage" });
    const wrong = (await listHaccpImports(A.ctx, id)).find((i) => i.fileName === "nettoyage erreur.pdf")!;
    expect(wrong.recordCount).toBe(0);
    await cancelHaccpImport(A.ctx, wrong.id, "Mauvais fichier");
    await markArchivesTaken();
    await deleteEstablishment(A.ctx, { establishmentId: id, confirmName: "Ancienne salle" });
    const kept = await archives("Ancienne salle");
    expect(kept.map((k) => [k.establishmentName, k.periodFrom, k.periodTo])).toEqual([
      ["Ancienne salle · fichier importé « nettoyage octobre.pdf »", "2026-10-03", "2026-10-28"],
    ]);
    expect(Buffer.from((await haccpArchivePdf(A.ctx, kept[0]!.id)).pdf).equals(Buffer.from(bytes))).toBe(true);
  });

  it("trop d'enregistrements pour un dossier : la période est découpée, sans trou ni refus", async () => {
    const id = await site("Grand site");
    const frigo = (
      await saveEquipment(A.ctx, null, {
        establishmentId: id,
        name: "Frigo",
        kind: "refrigerateur",
        tempMin: "0",
        tempMax: "4",
      })
    ).id;
    await recordTemperatures(A.ctx, { establishmentId: id, entries: [{ equipmentId: frigo, temperature: "3" }] });
    const [one] = await db
      .select()
      .from(schema.temperatureReadings)
      .where(eq(schema.temperatureReadings.establishmentId, id));
    const ago = (n: number) => new Date(Date.now() - n * 86_400_000);
    await db
      .update(schema.establishments)
      .set({ createdAt: ago(100) })
      .where(eq(schema.establishments.id, id));
    await db
      .insert(schema.temperatureReadings)
      .values([10, 30, 50, 70, 90].map((n) => ({ ...one!, id: crypto.randomUUID(), clientRef: null, readAt: ago(n) })));
    const n = await db.transaction((tx) => archiveHaccpBeforePurge(tx as unknown as DB, A.ctx, [id], new Date(), 2));
    const kept = (await archives("Grand site")).sort((a, b) => a.periodFrom.localeCompare(b.periodFrom));
    expect(kept).toHaveLength(n);
    expect(n).toBeGreaterThan(2);
    for (const [i, k] of kept.entries())
      if (i) expect(Date.parse(k.periodFrom) - Date.parse(kept[i - 1]!.periodTo), "aucun jour oublié").toBe(86_400_000);
  });
});

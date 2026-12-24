import { createCanvas } from "@napi-rs/canvas";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  MarketingFileError,
  addMarketingFile,
  archiveMarketingFile,
  listArchivedMarketingFiles,
  listMarketingFiles,
  readMarketingFile,
  restoreMarketingFile,
  updateMarketingFile,
} from "@/lib/services/marketing/marketing-files";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { matchesSearch } from "@/lib/fichiers/rules";
import { makeTenant, resetTestDatabase } from "./helpers";

// Mes fichiers (v0.523) : données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const PDF = new TextEncoder().encode("%PDF-1.4\n%%EOF\n");
const PNG = new Uint8Array(createCanvas(40, 30).toBuffer("image/png"));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fichiers");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Fichiers SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot Test" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Brasserie Test" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Mes fichiers", () => {
  it("range un PDF et une image, les liste par établissement, les rend tels quels, audite", async () => {
    const id = await addMarketingFile(A.ctx, {
      establishmentId: est,
      kind: "menu",
      fileName: "carte_ete-2026.pdf",
      fileDate: "2026-06-01",
      bytes: PDF,
    });
    const img = await addMarketingFile(A.ctx, {
      establishmentId: est,
      kind: "affiche",
      title: "Soirée match",
      fileName: "match.png",
      bytes: PNG,
    });
    await addMarketingFile(A.ctx, { establishmentId: est2, kind: "autre", fileName: "autre.pdf", bytes: PDF });
    const rows = await listMarketingFiles(as("viewer"), est);
    expect(rows.map((r) => [r.title, r.kind, r.mime, r.fileDate])).toEqual([
      ["Soirée match", "affiche", "image/png", null],
      ["carte ete 2026", "menu", "application/pdf", "2026-06-01"],
    ]);
    const f = await readMarketingFile(as("viewer"), id);
    expect(f).toMatchObject({ mime: "application/pdf", fileName: "carte_ete-2026.pdf" });
    expect(Buffer.from(f.data).equals(Buffer.from(PDF))).toBe(true);
    expect((await readMarketingFile(A.ctx, img)).mime).toBe("image/png");
    const audit = await db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityId, id));
    expect(audit.map((a) => a.action)).toContain("marketing_file.add");
  });

  it("refuse une image dont la copie a été interrompue", async () => {
    const bytes = PNG.subarray(0, PNG.length - 20);
    await expect(
      addMarketingFile(A.ctx, { establishmentId: est, kind: "affiche", fileName: "coupee.png", bytes }),
    ).rejects.toThrow(/incomplète/);
  });

  it("dépôt renvoyé après une coupure : un seul fichier ; retiré puis redéposé : de nouveau rangé ; date impossible refusée", async () => {
    const input = { establishmentId: est, kind: "menu", fileName: "brunch.pdf", bytes: PDF };
    const id = await addMarketingFile(A.ctx, input);
    expect(await addMarketingFile(A.ctx, input)).toBe(id);
    await expect(
      updateMarketingFile(A.ctx, id, { title: "Brunch", kind: "menu", fileDate: "2026-02-31" }),
    ).rejects.toThrow(/Date incomplète/);
    await archiveMarketingFile(A.ctx, id);
    const again = await addMarketingFile(A.ctx, input);
    expect(again).not.toBe(id);
    await archiveMarketingFile(A.ctx, again);
  });

  it("refuse les formats inconnus, les fichiers vides et les types inventés", async () => {
    await expect(
      addMarketingFile(A.ctx, {
        establishmentId: est,
        kind: "menu",
        fileName: "x.txt",
        bytes: new TextEncoder().encode("bonjour"),
      }),
    ).rejects.toThrow(MarketingFileError);
    await expect(
      addMarketingFile(A.ctx, { establishmentId: est, kind: "menu", fileName: "x.pdf", bytes: new Uint8Array() }),
    ).rejects.toThrow(/vide/);
    await expect(
      addMarketingFile(A.ctx, { establishmentId: est, kind: "video", fileName: "x.pdf", bytes: PDF }),
    ).rejects.toThrow();
  });

  it("renomme, change le rangement et la date, retire ; le fichier retiré disparaît de la liste", async () => {
    const id = await addMarketingFile(A.ctx, {
      establishmentId: est,
      kind: "autre",
      fileName: "brunch.pdf",
      bytes: PDF,
    });
    await updateMarketingFile(A.ctx, id, { title: "Brunch du dimanche", kind: "evenement", fileDate: "2026-12-20" });
    expect((await listMarketingFiles(A.ctx, est)).find((r) => r.id === id)).toMatchObject({
      title: "Brunch du dimanche",
      kind: "evenement",
      fileDate: "2026-12-20",
    });
    await expect(updateMarketingFile(A.ctx, id, { title: "", kind: "menu" })).rejects.toThrow();
    await archiveMarketingFile(A.ctx, id);
    expect((await listMarketingFiles(A.ctx, est)).some((r) => r.id === id)).toBe(false);
    await expect(readMarketingFile(A.ctx, id)).rejects.toThrow(MarketingFileError);
  });

  it("droits et cloisonnement : lecture seule pour un lecteur, rien d'une autre organisation", async () => {
    const id = await addMarketingFile(A.ctx, { establishmentId: est, kind: "menu", fileName: "menu.pdf", bytes: PDF });
    await expect(
      addMarketingFile(as("viewer"), { establishmentId: est, kind: "menu", fileName: "menu.pdf", bytes: PDF }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(archiveMarketingFile(as("viewer"), id)).rejects.toThrow(PermissionDeniedError);
    await expect(listMarketingFiles(B.ctx, est)).rejects.toThrow(PermissionDeniedError);
    await expect(readMarketingFile(B.ctx, id)).rejects.toThrow(MarketingFileError);
    await expect(readMarketingFile(A.ctx, "pas-un-id")).rejects.toThrow(MarketingFileError);
  });

  it("fichier retiré par erreur : listé, remis une seule fois, droits et cloisonnement (tour 21)", async () => {
    const id = await addMarketingFile(A.ctx, { establishmentId: est, kind: "menu", fileName: "remis.pdf", bytes: PDF });
    await archiveMarketingFile(A.ctx, id);
    expect((await listArchivedMarketingFiles(A.ctx, est))[0]).toMatchObject({ id, title: "remis" });
    await expect(restoreMarketingFile(as("viewer"), id)).rejects.toThrow(PermissionDeniedError);
    await expect(listArchivedMarketingFiles(as("viewer"), est)).rejects.toThrow(PermissionDeniedError);
    await expect(restoreMarketingFile(B.ctx, id)).rejects.toThrow(MarketingFileError);
    await expect(restoreMarketingFile(A.ctx, "pas-un-id")).rejects.toThrow(MarketingFileError);
    await restoreMarketingFile(A.ctx, id);
    await restoreMarketingFile(A.ctx, id);
    expect((await listMarketingFiles(A.ctx, est)).some((r) => r.id === id)).toBe(true);
    expect((await listArchivedMarketingFiles(A.ctx, est)).some((r) => r.id === id)).toBe(false);
  });

  it("recherche : tous les mots, dans n'importe quel ordre, sans accents", () => {
    expect(matchesSearch("Menu de Noël 2026", "noel menu")).toBe(true);
    expect(matchesSearch("Menu de Noël 2026", "menu été")).toBe(false);
    expect(matchesSearch("Menu de Noël 2026", "  ")).toBe(true);
  });
});

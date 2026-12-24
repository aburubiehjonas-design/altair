import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  cancelHaccpImport,
  commitHaccpImport,
  haccpImportFile,
  listHaccpImports,
  previewHaccpImport,
  searchImportedLot,
} from "@/lib/services/haccp/haccp-import";
import { haccpHistory, haccpHistoryPage } from "@/lib/services/haccp/haccp-history";
import { haccpDailyGrid } from "@/lib/services/haccp/haccp-daily";
import { haccpPeriodSummary } from "@/lib/services/haccp/haccp-period-summary";
import { haccpDossier } from "@/lib/services/haccp/haccp-dossier";
import { readPdfSandboxed } from "@/lib/files/pdf-sandbox";
import { makeTenant, resetTestDatabase } from "./helpers";
import {
  CLEAN_HEAD,
  CLEAN_ROWS,
  csv,
  pdfTable,
  TEMP_HEAD,
  TEMP_ROWS,
  TRACE_HEAD,
  TRACE_ROWS,
} from "../fixtures/haccp-export";

const NOW = new Date("2026-12-22T13:00:00Z");
const NOV = { from: "2026-11-01", to: "2026-11-30" };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, cook: AccessContext;
const temps = () => ({
  establishmentId: est,
  fileName: "temperatures-novembre.csv",
  bytes: csv([TEMP_HEAD, ...TEMP_ROWS]),
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Import");
  B = await makeTenant("ImportVoisin");
  const co = await createCompany(A.ctx, { legalName: "Import SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Import" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Import" })).id;
  cook = { ...A.ctx, role: "staff" };
});
afterAll(async () => {
  await pool.end();
});

describe("import de l'historique HACCP", () => {
  it("montre avant d'enregistrer, puis enregistre une seule fois", async () => {
    const p = await previewHaccpImport(A.ctx, temps(), NOW);
    expect(p).toMatchObject({
      kind: "temperatures",
      mode: "lignes",
      fresh: 3,
      duplicates: 0,
      nonConform: 1,
      period: { from: "2026-11-07", to: "2026-11-08" },
    });
    expect(await listHaccpImports(A.ctx, est)).toHaveLength(0);
    expect(await commitHaccpImport(A.ctx, temps(), NOW)).toMatchObject({ added: 3, already: false });
    expect(await commitHaccpImport(A.ctx, temps(), NOW)).toMatchObject({ added: 0, already: true });
    // Export suivant qui chevauche : seules les lignes nouvelles entrent.
    const next = {
      ...temps(),
      fileName: "suite.csv",
      bytes: csv([
        TEMP_HEAD,
        ...TEMP_ROWS,
        ["09/11/2026 08:40", "Frigo bar", "Froid positif", "3.1", "Conforme", "Camille", ""],
      ]),
    };
    expect(await previewHaccpImport(A.ctx, next, NOW)).toMatchObject({ fresh: 1, duplicates: 3 });
    expect((await commitHaccpImport(A.ctx, next, NOW)).added).toBe(1);
  });

  it("le même mois en PDF est gardé comme justificatif, sans ligne en double", async () => {
    // Texte coupé différemment dans le PDF : c'est l'instant et le registre qui font foi.
    const rows = TEMP_ROWS.map((r) => r.map((c, i) => (i === 1 ? `${c} (cuisine)` : c)));
    const pdf = {
      establishmentId: est,
      fileName: "temperatures-novembre.pdf",
      bytes: await pdfTable("Températures", TEMP_HEAD, rows),
    };
    expect(await previewHaccpImport(A.ctx, pdf, NOW)).toMatchObject({ mode: "document", kind: "temperatures" });
    expect(await commitHaccpImport(A.ctx, pdf, NOW)).toMatchObject({ added: 0, already: false });
    expect((await haccpHistory(A.ctx, [est], "temperatures", NOV)).length).toBe(4);
  });

  it("deux envois en même temps ne doublent rien", async () => {
    const f = { establishmentId: est, fileName: "nettoyage.csv", bytes: csv([CLEAN_HEAD, ...CLEAN_ROWS]) };
    const r = await Promise.all([commitHaccpImport(A.ctx, f, NOW), commitHaccpImport(A.ctx, f, NOW)]);
    expect(r.map((x) => x.added).sort()).toEqual([0, 2]);
  });

  it("deux lignes identiques d'un fichier sont deux enregistrements ; un fichier vide le dit", async () => {
    const row = ["10/11/2026 22:00", "Lou", "Fermeture", "2", "0", "0"];
    const head = ["Date et Heure", "Nom d'utilisateur", "Nom de la Checklist", "Oui", "Non", "Non évalué"];
    const f = { establishmentId: est2, fileName: "listes.csv", bytes: csv([head, row, row]) };
    expect((await commitHaccpImport(A.ctx, f, NOW)).added).toBe(2);
    expect(await previewHaccpImport(A.ctx, { ...f, bytes: csv([head, row, row, row]) }, NOW)).toMatchObject({
      fresh: 1,
      duplicates: 2,
    });
    await expect(previewHaccpImport(A.ctx, { ...f, bytes: csv([head]) }, NOW)).rejects.toThrow(/aucun enregistrement/);
  });

  it("demande le registre quand il n'est pas reconnaissable", async () => {
    const f = {
      establishmentId: est,
      fileName: "export.csv",
      bytes: csv([
        ["Date", "Nom", "Commentaire"],
        ["07/11/2026", "Hotte", "RAS"],
      ]),
    };
    expect((await previewHaccpImport(A.ctx, f, NOW)).kind).toBeNull();
    await expect(commitHaccpImport(A.ctx, f, NOW)).rejects.toThrow(/Choisissez/);
    expect(await previewHaccpImport(A.ctx, { ...f, kind: "nettoyage" }, NOW)).toMatchObject({
      kind: "nettoyage",
      fresh: 1,
    });
  });

  it("marqué « importé » dans l'historique, le résumé et le dossier, compté dans aucun registre d'ALTAIR", async () => {
    const h = await haccpHistory(A.ctx, [est], "temperatures", NOV);
    expect(h.every((r) => r.imported)).toBe(true);
    expect(h[0]).toMatchObject({ by: "Camille", item: "Frigo bar" });
    expect(await haccpHistory(A.ctx, [est], "temperatures", NOV, "congelateur")).toHaveLength(1);
    expect(await haccpHistory(A.ctx, [est2], "temperatures", NOV)).toHaveLength(0);
    const p2 = await haccpHistoryPage(A.ctx, [est], "temperatures", NOV, { page: "2", size: 3 });
    expect(p2).toMatchObject({ page: 2, pages: 2, active: 4, imported: 4 });
    expect(p2.shown.map((r) => r.id)).toEqual([h.at(-1)!.id]);

    const s = await haccpPeriodSummary(A.ctx.organizationId, est, NOV);
    const by = Object.fromEntries(s.counts.map((c) => [c.label, c.total]));
    expect(by["Importés d'un autre logiciel"]).toBe(6);
    expect(Object.entries(by).filter(([l, n]) => !l.startsWith("Importés") && n > 0)).toEqual([]);

    const grid = await haccpDailyGrid(A.ctx, est, { days: 1 });
    expect(grid.rows.length).toBeGreaterThan(0);
    const [n] = (await db.execute(sql`SELECT count(*)::int AS n FROM temperature_readings`)).rows as { n: number }[];
    expect(n!.n).toBe(0);

    const { bytes } = await haccpDossier(A.ctx, est, NOV, NOW);
    const text = (await readPdfSandboxed(bytes, { items: true, maxPages: 50 }))
      .items!.flat()
      .map((i) => i.str)
      .join(" ")
      .replace(/\s+/g, " ");
    expect(text).toContain("Enregistrements importés d'un autre logiciel");
    expect(text).toContain("n'ont pas été saisis dans ALTAIR");
    expect(text).toContain("temperatures-novembre.csv");
  });

  it("un lot d'avant ALTAIR se retrouve par la recherche", async () => {
    await commitHaccpImport(
      A.ctx,
      { establishmentId: est, fileName: "tracabilite.csv", bytes: csv([TRACE_HEAD, ...TRACE_ROWS]) },
      NOW,
    );
    expect(await searchImportedLot(A.ctx, [est], "4471")).toMatchObject([{ item: "Crème entière" }]);
    expect(await searchImportedLot(A.ctx, [est], "%%")).toHaveLength(0);
  });

  it("rend le fichier d'origine à l'identique, à l'établissement seulement", async () => {
    const list = await listHaccpImports(A.ctx, est);
    const b = list.find((x) => x.fileName === "temperatures-novembre.csv")!;
    expect(new Uint8Array((await haccpImportFile(cook, b.id)).file)).toEqual(temps().bytes);
    await expect(haccpImportFile(B.ctx, b.id)).rejects.toThrow(/introuvable/);
    await expect(cancelHaccpImport(B.ctx, b.id, "essai")).rejects.toThrow(/introuvable/);
    await expect(previewHaccpImport(B.ctx, temps(), NOW)).rejects.toThrow();
    await expect(listHaccpImports(B.ctx, est)).rejects.toThrow();
  });

  it("réservé aux responsables HACCP ; ni modification ni suppression en base", async () => {
    await expect(previewHaccpImport(cook, temps(), NOW)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(commitHaccpImport(cook, temps(), NOW)).rejects.toBeInstanceOf(PermissionDeniedError);
    const [b] = await listHaccpImports(A.ctx, est);
    await expect(cancelHaccpImport(cook, b!.id, "essai")).rejects.toBeInstanceOf(PermissionDeniedError);
    for (const q of [
      sql`UPDATE haccp_imported_records SET value = '2 °C'`,
      sql`DELETE FROM haccp_imported_records`,
      sql`UPDATE haccp_import_batches SET file_name = 'x'`,
      sql`DELETE FROM haccp_import_batches`,
    ])
      await expect(db.execute(q)).rejects.toThrow();
  });

  it("un import annulé sort de l'historique, reste dans la liste et peut être refait", async () => {
    const b = (await listHaccpImports(A.ctx, est)).find((x) => x.fileName === "temperatures-novembre.csv")!;
    await expect(cancelHaccpImport(A.ctx, b.id, " ")).rejects.toThrow(/motif/);
    await cancelHaccpImport(A.ctx, b.id, "mauvais établissement");
    await expect(cancelHaccpImport(A.ctx, b.id, "encore")).rejects.toThrow(/déjà annulé/);
    expect(await haccpHistory(A.ctx, [est], "temperatures", NOV)).toHaveLength(1);
    expect((await listHaccpImports(A.ctx, est)).find((x) => x.id === b.id)!.cancelReason).toBe("mauvais établissement");
    expect((await commitHaccpImport(A.ctx, temps(), NOW)).added).toBe(3);
    const audit = await db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityId, b.id));
    expect(audit.map((a) => a.action).sort()).toEqual(["haccp.import", "haccp.import_cancel"]);
  });
});

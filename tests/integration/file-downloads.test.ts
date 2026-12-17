import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { logGeneratedDownload, recentGeneratedDownloads } from "@/lib/services/core/file-downloads";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// K-135 (v0.99, ADR-110) : fichiers générés confidentiels inscrits au journal des téléchargements. Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
const rows = (org: string) =>
  db.select().from(schema.fileDownloads).where(eq(schema.fileDownloads.organizationId, org));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Journal");
  B = await makeTenant("Voisin");
});
afterAll(async () => {
  await pool.end();
});

describe("journal des fichiers générés (ADR-110)", () => {
  it("inscrit la source, la sensibilité, le mode et l'empreinte SHA-256 des octets remis, dans l'organisation de la personne", async () => {
    const pdf = new Uint8Array([37, 80, 68, 70, 45, 49]);
    const r = await logGeneratedDownload(A.ctx, {
      permission: "dashboard.view",
      source: "generated_report",
      fileName: "altair-rapport-2026-11-01-2026-11-30.pdf",
      disposition: "inline",
      bytes: pdf,
      ip: "203.0.113.7",
    });
    expect(r.sha256).toBe(createHash("sha256").update(pdf).digest("hex"));
    const csv = "﻿Nom;Prénom\r\nDupont;Lina";
    await logGeneratedDownload(A.ctx, {
      permission: "customers.manage",
      source: "data_export",
      fileName: "altair-clients-2026-11-30.csv",
      disposition: "attachment",
      bytes: csv,
    });
    const list = await rows(A.ctx.organizationId);
    expect(list.map((x) => [x.source, x.sensitivity, x.disposition, x.userId, x.entityId]).sort()).toEqual([
      ["data_export", "confidentiel", "attachment", A.ctx.userId, null],
      ["generated_report", "confidentiel", "inline", A.ctx.userId, null],
    ]);
    expect(list.find((x) => x.source === "data_export")!.sha256).toBe(
      createHash("sha256").update(Buffer.from(csv, "utf8")).digest("hex"),
    );
    expect(list.find((x) => x.source === "generated_report")!.ip).toBe("203.0.113.7");
    // Confidentiel : pas d'audit (seul « restreint » en écrit un, comme les documents).
    expect(
      await db
        .select()
        .from(schema.auditLog)
        .where(
          and(
            eq(schema.auditLog.organizationId, A.ctx.organizationId),
            eq(schema.auditLog.action, "file.generated_download"),
          ),
        ),
    ).toHaveLength(0);
  });

  it("document RH : rattaché au salarié ; « restreint » : audit en plus", async () => {
    const employee = "00000000-0000-4000-8000-000000000001";
    await logGeneratedDownload(A.ctx, {
      permission: "team.manage",
      source: "generated_hr_document",
      entityId: employee,
      fileName: "contrat.pdf",
      disposition: "attachment",
      bytes: new Uint8Array([1]),
      sensitivity: "restreint",
    });
    const [row] = (await rows(A.ctx.organizationId)).filter((x) => x.source === "generated_hr_document");
    expect([row!.entityId, row!.sensitivity]).toEqual([employee, "restreint"]);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "file.generated_download"),
        ),
      );
    expect(audit).toHaveLength(1);
    expect(audit[0]!.after).toMatchObject({ fileName: "contrat.pdf", disposition: "attachment" });
  });

  it("garde-fous : permission revérifiée, source inconnue refusée (service et contrainte CHECK)", async () => {
    await expect(
      logGeneratedDownload(
        { ...A.ctx, role: "staff" },
        {
          permission: "dashboard.view",
          source: "generated_report",
          fileName: "x.pdf",
          disposition: "inline",
          bytes: "x",
        },
      ),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      logGeneratedDownload(A.ctx, {
        permission: "dashboard.view",
        source: "autre" as never,
        fileName: "x.pdf",
        disposition: "inline",
        bytes: "x",
      }),
    ).rejects.toThrow(/inconnue/);
    await expect(
      db
        .insert(schema.fileDownloads)
        .values({ organizationId: A.ctx.organizationId, source: "autre", fileName: "x", disposition: "inline" }),
    ).rejects.toThrow();
    expect(await rows(A.ctx.organizationId)).toHaveLength(3);
  });

  it("isolation : une autre organisation ne voit rien ; lecture réservée à « audit.view »", async () => {
    expect(await recentGeneratedDownloads(B.ctx)).toHaveLength(0);
    expect((await recentGeneratedDownloads(A.ctx)).map((x) => x.d.fileName).sort()).toEqual([
      "altair-clients-2026-11-30.csv",
      "altair-rapport-2026-11-01-2026-11-30.pdf",
      "contrat.pdf",
    ]);
    await expect(recentGeneratedDownloads({ ...A.ctx, role: "manager" })).rejects.toThrow(PermissionDeniedError);
  });
});

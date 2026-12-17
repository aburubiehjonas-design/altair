import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  autoImportSales,
  deleteImportProfile,
  importWithMapping,
  listImportProfiles,
} from "@/lib/services/finance/sales-import-profiles";
import { getSalesDetail } from "@/lib/services/finance/sales-detail";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Exports de caisse fictifs.
const day1 =
  "Date;Ticket;Article;Qté;Total TTC;TVA;Serveur\n02/11/2026;C-1;Plat;2;29,00;10;Julie\n02/11/2026;C-1;Vin;1;5,00;20;Julie\n";
const day2 = "Date;Ticket;Article;Qté;Total TTC;TVA;Serveur\n03/11/2026;C-2;Plat;1;14,50;10;Marc\n";
const TODAY = "2026-11-29";
const nov = { from: "2026-11-01", to: "2026-11-30" };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Profils");
  B = await makeTenant("Voisin");
  est = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "Profils SAS" })).id,
      name: "Profils Paris",
    })
  ).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id,
      name: "Voisin",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Import automatique des fichiers de caisse (v0.102)", () => {
  let profileId: string;
  it("format inconnu : demande l'association une seule fois, avec une suggestion", async () => {
    const r = await autoImportSales(A.ctx, { establishmentId: est, fileName: "j1.csv", content: day1, today: TODAY });
    expect("needsMapping" in r && r.needsMapping).toBe(true);
    if (!("needsMapping" in r)) return;
    expect(r.suggestion.columns).toMatchObject({
      date: "Date",
      reference: "Ticket",
      produit: "Article",
      quantite: "Qté",
      montant_ttc: "Total TTC",
      taux_tva: "TVA",
      serveur: "Serveur",
    });
    expect(
      await db.select().from(schema.salesEntries).where(eq(schema.salesEntries.establishmentId, est)),
    ).toHaveLength(0);
  });

  it("association validée et mémorisée : import v2 complet, profil et audit", async () => {
    const r = await importWithMapping(A.ctx, {
      establishmentId: est,
      fileName: "j1.csv",
      content: day1,
      today: TODAY,
      remember: { name: "Ma caisse" },
      mapping: {
        columns: {
          date: "Date",
          reference: "Ticket",
          produit: "Article",
          quantite: "Qté",
          montant_ttc: "Total TTC",
          taux_tva: "TVA",
          serveur: "Serveur",
        },
        amountMode: "line_total",
        fixedVatRate: null,
      },
    });
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    expect(r).toMatchObject({ rows: 2, format: "v2", profile: { name: "Ma caisse" } });
    const [p] = await listImportProfiles(A.ctx);
    expect(p).toMatchObject({ name: "Ma caisse", useCount: 1 });
    profileId = p!.id;
    const audits = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "sales.profile_save")),
      );
    expect(audits).toHaveLength(1);
  });

  it("fichier suivant du même logiciel : importé automatiquement, sans aucune saisie", async () => {
    const r = await autoImportSales(A.ctx, { establishmentId: est, fileName: "j2.csv", content: day2, today: TODAY });
    expect(r).toMatchObject({ ok: true, rows: 1, profile: { name: "Ma caisse" } });
    const [p] = await listImportProfiles(A.ctx);
    expect(p!.useCount).toBe(2);
    const d = await getSalesDetail(A.ctx, [est], nov);
    expect(d.kpis.tickets.value).toBe("2");
    expect(d.servers!.rows.map((x) => x.label).sort()).toEqual(["Julie", "Marc"]);
  });

  it("même fichier réimporté : refusé par le contrôle des doublons", async () => {
    const r = await autoImportSales(A.ctx, {
      establishmentId: est,
      fileName: "j2-bis.csv",
      content: day2,
      today: TODAY,
    });
    expect(r.ok).toBe(false);
  });

  it("un fichier au format ALTAIR passe directement", async () => {
    const r = await autoImportSales(A.ctx, {
      establishmentId: est,
      fileName: "v1.csv",
      content: "date;reference;montant_ttc;taux_tva\n2026-11-04;Z-1;11,00;10\n",
      today: TODAY,
    });
    expect(r).toMatchObject({ ok: true, format: "v1", profile: null });
  });

  it("un profil conserve deux articles identiques, sans permettre le réimport du fichier ni du ticket", async () => {
    const cafe = "05/11/2026;C-5;Café;1;2,20;10;Marc";
    const content = [day1.split("\n")[0], cafe, cafe, ""].join("\n");
    const input = { establishmentId: est, fileName: "cafes.csv", content, today: TODAY };
    const imported = await autoImportSales(A.ctx, input);
    expect(imported).toMatchObject({
      ok: true,
      rows: 2,
      totals: { ttc: "4.40" },
      profile: { name: "Ma caisse" },
      warnings: [expect.objectContaining({ line: 3 })],
    });

    const retry = await autoImportSales(A.ctx, { ...input, fileName: "cafes-bis.csv" });
    expect(retry).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ message: expect.stringMatching(/Ce fichier a déjà été importé/) })],
    });

    const sameTicket = await autoImportSales(A.ctx, { ...input, content: content.replaceAll("2,20", "3,30") });
    expect(sameTicket).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ message: expect.stringMatching(/ticket C-5.*déjà importé/) })],
    });

    const rows = await db
      .select()
      .from(schema.salesEntries)
      .where(and(eq(schema.salesEntries.establishmentId, est), eq(schema.salesEntries.ticketRef, "C-5")));
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.lineRef === null)).toBe(true);
  });

  it("deux imports simultanés ne peuvent pas ajouter des articles distincts pour le même ticket", async () => {
    const header = day1.split("\n")[0];
    const [first, second] = await Promise.all([
      autoImportSales(A.ctx, {
        establishmentId: est,
        fileName: "premier-export.csv",
        content: `${header}\n06/11/2026;C-6;Café;1;2,20;10;Marc\n`,
        today: TODAY,
      }),
      autoImportSales(A.ctx, {
        establishmentId: est,
        fileName: "autre-export.csv",
        content: `${header}\n06/11/2026;C-6;Thé;1;3,30;10;Marc\n`,
        today: TODAY,
      }),
    ]);
    expect([first, second].filter((r) => r.ok)).toHaveLength(1);
    expect([first, second].find((r) => !r.ok)).toMatchObject({
      errors: [expect.objectContaining({ message: expect.stringMatching(/ticket C-6.*déjà importé/) })],
    });
    expect(
      await db
        .select()
        .from(schema.salesEntries)
        .where(and(eq(schema.salesEntries.establishmentId, est), eq(schema.salesEntries.ticketRef, "C-6"))),
    ).toHaveLength(1);
  });

  it("isolation et droits : profil propre à l'organisation, lecture seule refusée", async () => {
    const r = await autoImportSales(B.ctx, { establishmentId: estB, fileName: "j2.csv", content: day2, today: TODAY });
    expect("needsMapping" in r).toBe(true);
    await expect(
      autoImportSales(A.ctx, { establishmentId: estB, fileName: "x.csv", content: day2, today: TODAY }),
    ).rejects.toThrow();
    await expect(
      autoImportSales(
        { ...A.ctx, role: "viewer" },
        { establishmentId: est, fileName: "x.csv", content: day2, today: TODAY },
      ),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(deleteImportProfile(B.ctx, profileId)).rejects.toThrow(/introuvable/);
  });

  it("suppression du profil : le format redevient inconnu", async () => {
    await deleteImportProfile(A.ctx, profileId);
    expect(await listImportProfiles(A.ctx)).toHaveLength(0);
    const r = await autoImportSales(A.ctx, {
      establishmentId: est,
      fileName: "j3.csv",
      content: day2.replace("C-2", "C-3"),
      today: TODAY,
    });
    expect("needsMapping" in r).toBe(true);
  });
});

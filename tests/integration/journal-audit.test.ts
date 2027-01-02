import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { desc, eq, sql } from "drizzle-orm";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { db, pool, schema } from "@/lib/db/pool";
import { writeAudit } from "@/lib/services/core/audit";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  AUDIT_EXPORT_LOT,
  AUDIT_PAGE_SIZE,
  exportAuditLogCsv,
  listAuditLog,
  parseAuditFilters,
  auditFilterOptions,
  auditEntryDetail,
} from "@/lib/services/compliance/audit-journal";
import { saveClosure } from "@/lib/services/haccp/haccp-now";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// TRA-003 : contexte de chaque événement (établissement, motif, canal, navigateur) et consultation filtrée du journal.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est1: string, est2: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Journal");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Journal SAS" });
  est1 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Un" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Deux" })).id;
});
afterAll(async () => {
  await pool.end();
});

const inNextRequest = <T>(headers: Record<string, string>, fn: () => Promise<T>) =>
  (workUnitAsyncStorage as unknown as { run: (s: object, f: () => Promise<T>) => Promise<T> }).run(
    { type: "request", phase: "action", headers: new Headers(headers) },
    fn,
  );
const last = async (action: string) =>
  (
    await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, action))
      .orderBy(sql`${schema.auditLog.chainSeq} DESC`)
      .limit(1)
  )[0]!;

describe("contexte écrit avec chaque événement", () => {
  it("établissement et motif déduits des données, canal « systeme » hors requête", async () => {
    await writeAudit(db, {
      organizationId: A.org.id,
      userId: A.userId,
      action: "test.cancel",
      entityType: "stock_transfer",
      entityId: "x1",
      before: { establishmentId: est1 },
      after: { cancelReason: "  erreur de saisie  " },
    });
    const r = await last("test.cancel");
    expect(r.establishmentId).toBe(est1);
    expect(r.reason).toBe("erreur de saisie");
    expect(r.source).toBe("systeme");
    expect(r.userAgent).toBeNull();
  });

  it("dans une requête : canal « web », adresse IP et navigateur lus dans les en-têtes", async () => {
    // Sécurité v0.536 : on garde le DERNIER élément de x-forwarded-for (celui posé par Nginx), jamais une valeur
    // ajoutée devant par le client.
    await inNextRequest({ "x-forwarded-for": "10.0.0.1, 203.0.113.7", "user-agent": "Navigateur-Test/1.0" }, () =>
      writeAudit(db, {
        organizationId: A.org.id,
        userId: A.userId,
        action: "test.web",
        entityType: "establishment",
        entityId: est2,
        after: { name: "Bistrot Deux" },
      }),
    );
    const r = await last("test.web");
    expect(r).toMatchObject({
      source: "web",
      ip: "203.0.113.7",
      userAgent: "Navigateur-Test/1.0",
      establishmentId: est2,
    });
  });

  it("un établissement donné explicitement prime ; une valeur qui n'est pas un identifiant est ignorée", async () => {
    await writeAudit(db, {
      organizationId: A.org.id,
      userId: A.userId,
      action: "test.explicit",
      entityType: "test",
      establishmentId: est2,
      after: { establishmentId: est1, reason: 42 },
    });
    expect(await last("test.explicit")).toMatchObject({ establishmentId: est2, reason: null });
    await writeAudit(db, {
      organizationId: A.org.id,
      userId: A.userId,
      action: "test.bad",
      entityType: "test",
      after: { establishmentId: "pas-un-uuid" },
    });
    expect((await last("test.bad")).establishmentId).toBeNull();
  });

  it("empreinte : une ligne sans contexte garde la formule d'origine ; le contexte entre dans l'empreinte ; chaîne intègre", async () => {
    // Formule d'avant la migration 0132, recalculée ici avec les colonnes de chaînage de la ligne.
    const OLD = `encode(sha256(convert_to(concat_ws('|', a.prev_hash, a.chain_key, a.chain_seq::text, a.id::text, COALESCE(a.organization_id::text, ''), COALESCE(a.user_id::text, ''),
        a.action, a.entity_type, COALESCE(a.entity_id, ''), COALESCE(a.before::text, ''), COALESCE(a.after::text, ''), COALESCE(a.ip, ''),
        to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')), 'UTF8')), 'hex')`;
    // Ligne écrite sans contexte, comme toutes les lignes antérieures à la migration.
    await pool.query(
      "INSERT INTO audit_log (organization_id, action, entity_type, after) VALUES ($1, 'test.ancien', 'test', '{\"i\": 1}')",
      [A.org.id],
    );
    const same = await pool.query<{ ok: boolean }>(
      `SELECT a.row_hash = ${OLD} AS ok FROM audit_log a WHERE a.action = 'test.ancien'`,
    );
    expect(same.rows[0]!.ok).toBe(true);
    const differs = await pool.query<{ ok: boolean }>(
      `SELECT a.row_hash <> ${OLD} AS ok FROM audit_log a WHERE a.action = 'test.cancel'`,
    );
    expect(differs.rows[0]!.ok).toBe(true);
    expect((await pool.query("SELECT * FROM altair_audit_verify($1)", [A.org.id])).rows).toEqual([]);
  });
});

describe("consultation du journal", () => {
  it("filtres : période, établissement, auteur, objet, début d'action", async () => {
    const all = await listAuditLog(A.ctx, {});
    expect(all.rows.every((r) => r.action)).toBe(true);
    expect((await listAuditLog(A.ctx, { establishmentId: est1 })).rows.map((r) => r.action)).toContain("test.cancel");
    expect((await listAuditLog(A.ctx, { establishmentId: est1 })).rows.every((r) => r.establishmentId === est1)).toBe(
      true,
    );
    expect((await listAuditLog(A.ctx, { action: "test" })).rows.every((r) => r.action.startsWith("test."))).toBe(true);
    expect((await listAuditLog(A.ctx, { action: "tes" })).total).toBe(0);
    expect((await listAuditLog(A.ctx, { entityType: "stock_transfer" })).rows.map((r) => r.action)).toEqual([
      "test.cancel",
    ]);
    expect((await listAuditLog(A.ctx, { userId: B.userId })).total).toBe(0);
    expect((await listAuditLog(A.ctx, { from: "2000-01-01", to: "2000-01-02" })).total).toBe(0);
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
    expect((await listAuditLog(A.ctx, { from: today, to: today })).total).toBe(all.total);
    const web = (await listAuditLog(A.ctx, { action: "test.web" })).rows[0]!;
    expect(web.establishmentName).toBe("Bistrot Deux");
    const opts = await auditFilterOptions(A.ctx);
    expect(opts.authors.map((a) => a.id)).toContain(A.userId);
    expect(opts.entityTypes).toContain("stock_transfer");
  });

  it("pagination par 50, page bornée", async () => {
    await db.transaction(async (tx) => {
      for (let i = 0; i < AUDIT_PAGE_SIZE + 5; i++)
        await writeAudit(tx, {
          organizationId: A.org.id,
          userId: A.userId,
          action: "test.page",
          entityType: "test",
          entityId: String(i),
        });
    });
    const p1 = await listAuditLog(A.ctx, { action: "test.page" }, 1);
    const p2 = await listAuditLog(A.ctx, { action: "test.page" }, 2);
    expect(p1).toMatchObject({ total: AUDIT_PAGE_SIZE + 5, pages: 2, page: 1 });
    expect(p1.rows).toHaveLength(AUDIT_PAGE_SIZE);
    expect(p2.rows).toHaveLength(5);
    expect((await listAuditLog(A.ctx, { action: "test.page" }, 99)).page).toBe(2);
  });

  it("cloisonnement : autre organisation invisible ; directeur limité = ses établissements seulement ; sans droit = refus", async () => {
    expect((await listAuditLog(B.ctx, {})).rows.some((r) => r.action.startsWith("test."))).toBe(false);
    const director: AccessContext = { ...A.ctx, role: "director", establishmentIds: [est1] };
    const seen = await listAuditLog(director, {});
    expect(seen.total).toBeGreaterThan(0);
    expect(seen.rows.every((r) => r.establishmentId === est1)).toBe(true);
    expect((await listAuditLog(director, { establishmentId: est2 })).total).toBe(0);
    const none: AccessContext = { ...A.ctx, role: "director", establishmentIds: [] };
    expect((await listAuditLog(none, {})).total).toBe(0);
    const staff: AccessContext = { ...A.ctx, role: "staff", establishmentIds: null };
    await expect(listAuditLog(staff, {})).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(exportAuditLogCsv(staff, {})).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("export CSV : en-tête, filtres appliqués, cellules protégées contre les formules", async () => {
    await writeAudit(db, {
      organizationId: A.org.id,
      userId: A.userId,
      action: "test.formula",
      entityType: "test",
      reason: '=HYPERLINK("x")',
    });
    const out = await exportAuditLogCsv(A.ctx, { action: "test.formula" });
    const lines = out.body.replace(/^﻿/, "").split("\r\n");
    expect(lines[0]).toMatch(
      /^Date \(Paris\);N° dans la chaîne;Auteur;Module;Ce qui s'est passé;Action \(code\);Objet;Nom de l'objet/,
    );
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("'=HYPERLINK");
    expect(out).toMatchObject({ rows: 1, truncated: false });
    expect(out.fileName).toMatch(/^journal-audit-\d{4}-\d{2}-\d{2}\.csv$/);
  });

  it("export de plusieurs lots : toutes les lignes, une seule fois, de la plus récente à la plus ancienne (C10-115)", async () => {
    const total = AUDIT_EXPORT_LOT + 7;
    // Même instant pour toutes : seul le numéro dans la chaîne les départage.
    await db.transaction(async (tx) => {
      for (let i = 0; i < total; i++)
        await writeAudit(tx, {
          organizationId: A.org.id,
          userId: A.userId,
          action: "test.lots",
          entityType: "test",
          reason: `ligne ${i}`,
        });
    });
    const lectures: number[] = [];
    const espion = new Proxy(db, {
      get(t, k, r) {
        if (k === "select") lectures.push(1);
        return Reflect.get(t, k, r);
      },
    });
    const out = await exportAuditLogCsv(A.ctx, { action: "test.lots" }, espion);
    const attendu = await db
      .select({ n: schema.auditLog.chainSeq })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "test.lots"))
      .orderBy(desc(schema.auditLog.createdAt), desc(schema.auditLog.chainSeq));
    const numeros = out.body
      .split("\r\n")
      .slice(1)
      .map((l) => Number(l.split(";")[1]));
    expect(out).toMatchObject({ rows: total, truncated: false });
    expect(numeros).toEqual(attendu.map((r) => r.n));
    // L'ordre des lignes (2 lectures imbriquées), puis un lot de 500 et le reste : jamais tout d'un coup.
    expect(lectures).toHaveLength(4);
    // Une autre organisation n'en voit aucune.
    expect((await exportAuditLogCsv(B.ctx, { action: "test.lots" })).rows).toBe(0);
  });

  it("filtres d'adresse : valeurs invalides ignorées", () => {
    expect(
      parseAuditFilters({
        du: "2026-12-01",
        au: "hier",
        etablissement: "x",
        auteur: est1,
        objet: "a b",
        action: "purchase.",
        ligne: "pas-un-uuid",
        page: "-3",
      }),
    ).toEqual({
      from: "2026-12-01",
      to: null,
      establishmentId: null,
      userId: est1,
      entityType: null,
      action: "purchase.",
      entityId: null,
      module: null,
      page: 1,
    });
  });
});

describe("détail technique lu à l'ouverture (PERF-22, v0.642)", () => {
  it("rend code, avant / après ; rien pour une autre organisation ni hors des établissements du membre", async () => {
    await writeAudit(db, {
      organizationId: A.org.id,
      userId: A.userId,
      action: "test.detail",
      entityType: "supplier",
      establishmentId: est2,
      before: { name: "Avant" },
      after: { name: "Après" },
    });
    const [row] = await db
      .select({ id: schema.auditLog.id })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "test.detail"));
    const d = await auditEntryDetail(A.ctx, row!.id);
    expect(d).toMatchObject({
      action: "test.detail",
      entityType: "supplier",
      before: { name: "Avant" },
      after: { name: "Après" },
    });
    expect(await auditEntryDetail(B.ctx, row!.id)).toBeNull();
    expect(await auditEntryDetail({ ...A.ctx, establishmentIds: [est1] }, row!.id)).toBeNull();
    expect(await auditEntryDetail(A.ctx, "pas-un-id")).toBeNull();
  });
});

describe("réglages tenus par restaurant (C07-309)", () => {
  const limite = (): AccessContext => ({ ...A.ctx, role: "director", establishmentIds: [est1] });
  const actions = async (ctx: AccessContext, etablissement?: string) =>
    (await listAuditLog(ctx, parseAuditFilters(etablissement ? { etablissement } : {}))).rows.map((r) => [
      r.action,
      r.establishmentName,
    ]);

  it("une fermeture porte le nom de son restaurant et se retrouve par le filtre, aussi pour le responsable du site", async () => {
    await saveClosure(A.ctx, est1, { from: "2027-08-02", to: "2027-08-15", label: "Congés" });
    const ligne = ["haccp_day_settings.closure_add", "Bistrot Un"];
    expect((await last("haccp_day_settings.closure_add")).establishmentId).toBe(est1);
    expect(await actions(A.ctx, est1)).toContainEqual(ligne);
    expect(await actions(limite())).toContainEqual(ligne);
    expect(await actions(A.ctx, est2)).not.toContainEqual(ligne);
  });

  it("ligne ancienne, écrite sans restaurant : retrouvée par sa fiche, sans rien ouvrir d'un autre site", async () => {
    await db.insert(schema.auditLog).values([
      {
        organizationId: A.org.id,
        userId: A.userId,
        action: "social.meta_disconnect",
        entityType: "integration",
        entityId: est1,
      },
      {
        organizationId: A.org.id,
        userId: A.userId,
        action: "haccp.pms_families",
        entityType: "haccp_pms_profile",
        entityId: est2,
      },
    ]);
    expect(await actions(A.ctx, est1)).toContainEqual(["social.meta_disconnect", "Bistrot Un"]);
    const vues = await actions(limite());
    expect(vues).toContainEqual(["social.meta_disconnect", "Bistrot Un"]);
    expect(vues.map((x) => x[0])).not.toContain("haccp.pms_families");
  });
});

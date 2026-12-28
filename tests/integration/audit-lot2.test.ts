import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { listAuditLog, rowHistory } from "@/lib/services/compliance/audit-journal";
import { checkOneChain, lastChainCheck, runAuditChainChecks } from "@/lib/services/core/audit-chain";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { writeAudit } from "@/lib/services/core/audit";
import { endContract } from "@/lib/services/team/team-contrats";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Lot 2 Base de données (v0.462, ADR-289) : historique d'une fiche et contrôle de la chaîne chaque nuit. Données fictives. */
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Alpha");
  B = await makeTenant("Beta");
});
afterAll(async () => {
  await pool.end();
});

describe("historique d'une fiche", () => {
  it("créé par, dernière modification et lien vers le journal filtré sur cette fiche", async () => {
    const sup = await createSupplier(A.ctx, { name: "Fournisseur fictif" });
    const h = await rowHistory(A.ctx, "supplier", sup.id);
    expect(h).toMatchObject({ events: 1, first: { who: "Alpha", action: "supplier.create" } });
    expect(h!.href).toBe(`/administration/journal?objet=supplier&ligne=${sup.id}`);
    const page = await listAuditLog(A.ctx, { entityType: "supplier", entityId: sup.id });
    expect(page.rows.map((r) => r.entityId)).toEqual([sup.id]);
    // Autre restaurant : rien (pas d'erreur qui révélerait la fiche) ; sans le droit audit.view : rien non plus.
    expect(await rowHistory(B.ctx, "supplier", sup.id)).toMatchObject({ events: 0, first: null });
    expect(await rowHistory({ ...A.ctx, role: "staff" }, "supplier", sup.id)).toBeNull();
    expect(await rowHistory(A.ctx, "supplier", "pas-un-uuid")).toBeNull();
  });

  it("salarié : ses contrats sont dans son historique ; télécharger n'est pas modifier (C02-297)", async () => {
    const co = await createCompany(A.ctx, { legalName: "Société fictive" });
    const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Resto" })).id;
    const add = (firstName: string) =>
      createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: "2026-01-05",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      });
    const [iris, noe] = [(await add("Iris")).id, (await add("Noé")).id];
    const log = (action: string) =>
      db.transaction((tx) =>
        writeAudit(tx, {
          organizationId: A.org.id,
          userId: A.userId,
          action,
          entityType: "employee",
          entityId: iris,
          establishmentId: est,
        }),
      );
    await log("file.download");
    const vu = (await rowHistory(A.ctx, "employee", iris))!;
    expect(vu.last!.action).not.toBe("file.download");
    const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, iris));
    await endContract(A.ctx, c!.id, { endDate: "2026-11-30", endReason: "demission" });
    const actions = async (id: string) =>
      (await listAuditLog(A.ctx, { entityType: "employee", entityId: id })).rows.map((r) => r.action);
    expect(await actions(iris)).toContain("contract.end");
    expect(await actions(noe)).not.toContain("contract.end");
    await log("file.download");
    expect((await rowHistory(A.ctx, "employee", iris))!).toMatchObject({
      events: (await actions(iris)).length,
      last: { action: "contract.end" },
    });
    // Contrat supprimé : sa trace reste dans l'historique de la personne.
    await db.transaction((tx) =>
      writeAudit(tx, {
        organizationId: A.org.id,
        userId: A.userId,
        action: "contract.delete",
        entityType: "employee_contract",
        entityId: crypto.randomUUID(),
        establishmentId: est,
        before: { employeeId: noe },
      }),
    );
    expect(await actions(noe)).toContain("contract.delete");
    expect(await actions(iris)).not.toContain("contract.delete");
  });
});

describe("contrôle de la chaîne chaque nuit", () => {
  // Audit 360° C12-005 : à 1 000 restaurants, ce contrôle prenait 17 minutes et retardait les autres tâches de la passe.
  it("temps du passage épuisé : le reste attend le passage suivant, rien n'est perdu", async () => {
    const now = new Date("2026-12-14T02:30:00Z");
    const none = await runAuditChainChecks(now, { hour: 3, budgetMs: 0 });
    expect(none.checked).toBe(0);
    expect(none.left).toBeGreaterThanOrEqual(2);
    const next = await runAuditChainChecks(now, { hour: 3 });
    expect(none.platformOk).toBeNull();
    expect(next).toMatchObject({ checked: none.left, left: 0, failed: 0, platformOk: true, platform: "intact" });
  });

  it("les lignes non chaînées se cherchent par leur index, sans relire tout le journal", async () => {
    const plan = await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL enable_seqscan = off`);
      return tx.execute(sql`EXPLAIN SELECT a.id FROM audit_log a WHERE COALESCE(a.organization_id::text, 'plateforme') = 'x'
        AND (a.chain_key IS NULL OR a.chain_seq IS NULL OR a.prev_hash IS NULL OR a.row_hash IS NULL) LIMIT 1`);
    });
    expect(JSON.stringify(plan.rows)).toContain("audit_log_unchained_idx");
  });

  it("chaîne intacte : une ligne par organisation, une seule fois par nuit, rien avant 3 h", async () => {
    const now = new Date("2026-12-16T02:30:00Z");
    expect(await runAuditChainChecks(now, { hour: 2 })).toEqual({
      checked: 0,
      broken: 0,
      left: 0,
      failed: 0,
      platformOk: null,
      platform: null,
    });
    const r = await runAuditChainChecks(now, { hour: 3 });
    expect(r.broken).toBe(0);
    expect(r.checked).toBeGreaterThanOrEqual(2);
    expect(r.left).toBe(0);
    const again = await runAuditChainChecks(new Date(now.getTime() + 3600_000), { hour: 4 });
    expect(again.checked).toBe(0);
    const last = await lastChainCheck(A.ctx);
    expect(last).toMatchObject({ ok: true, reason: null });
    expect(last!.lines).toBeGreaterThan(0);
  });

  it("fin de chaîne disparue depuis le contrôle précédent : échec signalé et notification aux membres audit.view", async () => {
    const C = schema.auditChainChecks;
    const [prev] = await db.select().from(C).where(eq(C.organizationId, A.ctx.organizationId));
    // Le contrôle précédent avait vu une ligne plus loin que la fin actuelle (lignes supprimées à la fin).
    await db.insert(C).values({
      organizationId: A.ctx.organizationId,
      checkedAt: new Date("2026-12-16T03:00:00Z"),
      ok: true,
      lines: prev!.lines + 3,
      lastSeq: (prev!.lastSeq ?? 0) + 3,
      lastHash: "x".repeat(64),
    });
    // C16-239 : l'alerte échoue, le contrôle n'est pas noté comme fait et repart au passage suivant.
    await db.execute(
      sql`alter table notifications add constraint panne_test check (kind <> 'journal_altere') not valid`,
    );
    try {
      expect((await runAuditChainChecks(new Date("2026-12-17T02:15:00Z"), { hour: 3 })).failed).toBe(1);
    } finally {
      await db.execute(sql`alter table notifications drop constraint panne_test`);
    }
    const r = await runAuditChainChecks(new Date("2026-12-17T02:30:00Z"), { hour: 3 });
    expect(r.broken).toBe(1);
    const last = await lastChainCheck(A.ctx);
    expect(last).toMatchObject({ ok: false, reason: "dernières lignes supprimées depuis le contrôle précédent" });
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, A.userId), eq(schema.notifications.kind, "journal_altere")));
    expect(notes).toHaveLength(1);
    expect((await lastChainCheck(B.ctx))!.ok).toBe(true);
  });

  it("dernière ligne vue réécrite : échec", async () => {
    const C = schema.auditChainChecks;
    await createSupplier(B.ctx, { name: "Fournisseur Beta" });
    const [max] = (
      await db.execute<{ s: string }>(
        sql`SELECT max(chain_seq)::text AS s FROM audit_log WHERE chain_key = ${B.ctx.organizationId}`,
      )
    ).rows;
    await db.insert(C).values({
      organizationId: B.ctx.organizationId,
      checkedAt: new Date("2026-12-18T01:00:00Z"),
      ok: true,
      lines: 1,
      lastSeq: Number(max!.s),
      lastHash: "y".repeat(64),
    });
    const r = await checkOneChain(B.ctx.organizationId, new Date("2026-12-18T02:00:00Z"));
    expect(r).toMatchObject({ ok: false, reason: "fin de la chaîne réécrite depuis le contrôle précédent" });
  });

  it("journal de la plateforme (lignes sans restaurant) contrôlé aussi : une ligne manquante est signalée (C12-008)", async () => {
    const erreurs = vi.spyOn(console, "error").mockImplementation(() => {});
    // Données fictives : on pose directement une ligne dont le numéro saute, comme si la précédente avait été effacée.
    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      await tx.execute(sql`INSERT INTO audit_log (action, entity_type, chain_key, chain_seq, prev_hash, row_hash)
        VALUES ('essai.fictif', 'essai', 'plateforme', 900000, 'x', 'y')`);
    });
    try {
      const r = await runAuditChainChecks(new Date("2026-12-20T02:30:00Z"), { hour: 3 });
      expect(r.platformOk).toBe(false);
      expect(erreurs.mock.calls.flat().join(" ")).toContain("journal de la plateforme altéré");
    } finally {
      erreurs.mockRestore();
    }
  });
});

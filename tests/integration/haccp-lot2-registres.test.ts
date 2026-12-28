/**
 * Lot 2 HACCP (v0.612) : registres qu'on ne peut pas contester (HX-02, HX-05, HX-08, HX-15, HX-22, HX-23, HX-24).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { equipmentThresholdHistory, saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { recordTemperatures } from "@/lib/services/haccp/haccp-temperatures";
import { lateEntryText } from "@/lib/haccp/offline-time";
import { haccpDossier } from "@/lib/services/haccp/haccp-dossier";
import { listPmsVersions, pmsVersionPdf, validatePms } from "@/lib/services/haccp/haccp-pms";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { listItems } from "@/lib/services/purchasing/stock";
import { addExpiryLot } from "@/lib/services/haccp/stock-expiry";
import { deleteEstablishment } from "@/lib/services/account/establishment-deletion";
import { haccpArchivePdf, listHaccpArchives } from "@/lib/services/haccp/haccp-archive";
import { registryGuardProblems } from "@/lib/services/platform/db-guard";
import { withTenant } from "@/lib/db/tenant";
import { PgDialect } from "drizzle-orm/pg-core";
import { createUser } from "@/lib/services/core/auth";
import { makeTenant, markArchivesTaken, resetTestDatabase } from "./helpers";

// HX-05 : un plan complet demande beaucoup de réglages (adresse, contrats, fournisseurs…) ; pour tester l'historique des
// versions, le plan peut être rendu « complet » (sections manquantes passées « à valider ») le temps d'un test.
const pmsState = vi.hoisted(() => ({ complete: false }));
vi.mock("@/lib/haccp/pms", async (orig) => {
  const m = await orig<typeof import("@/lib/haccp/pms")>();
  return {
    ...m,
    buildPms: (input: Parameters<typeof m.buildPms>[0]) => {
      const r = m.buildPms(input);
      if (!pmsState.complete) return r;
      const sections = r.sections.map((s) => ({
        ...s,
        status: s.status === "manquant" ? ("a_valider" as const) : s.status,
        blocks: s.blocks.filter((b) => b.kind !== "missing"),
      }));
      return {
        sections,
        todo: [],
        counts: {
          renseigne: sections.filter((s) => s.status === "renseigne").length,
          a_valider: sections.filter((s) => s.status === "a_valider").length,
          manquant: 0,
        },
      };
    },
  };
});

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, frigo: string, staff: AccessContext, company: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Registres");
  const staffUser = await createUser({
    email: "serveur-lot2@test.local",
    displayName: "Serveur",
    password: "MotDePasseTest-123",
  });
  await db
    .insert(schema.memberships)
    .values({ userId: staffUser, organizationId: A.ctx.organizationId, role: "staff" });
  staff = { userId: staffUser, organizationId: A.ctx.organizationId, role: "staff", establishmentIds: null };
  company = (await createCompany(A.ctx, { legalName: "Registres SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: company, name: "Bistrot" })).id;
  frigo = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Frigo 1",
      kind: "refrigerateur",
      tempMin: "0",
      tempMax: "4",
      readingsPerDay: 1,
    })
  ).id;
});
beforeEach(markArchivesTaken);
afterAll(async () => {
  await pool.end();
});

describe("HX-02 antidatage", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const send = (ctx: AccessContext, hoursAgo: number) =>
    recordTemperatures(
      ctx,
      {
        establishmentId: est,
        entries: [{ equipmentId: frigo, temperature: "3", clientRef: randomUUID() }],
        offline: { readAt: new Date(now.getTime() - hoursAgo * 3600_000).toISOString() },
      },
      db,
      now,
    );

  it("un salarié ne peut plus antidater de 40 h ; 3 h passe mais reste marqué « en retard »", async () => {
    await expect(send(staff, 40)).rejects.toThrow(/trop ancien/);
    await expect(send(staff, 13)).rejects.toThrow(/responsable HACCP/);
    expect((await send(staff, 3)).count).toBe(1);
    const [r] = await db
      .select()
      .from(schema.temperatureReadings)
      .where(eq(schema.temperatureReadings.organizationId, A.ctx.organizationId))
      .orderBy(sql`${schema.temperatureReadings.createdAt} desc`)
      .limit(1);
    // Heure de réception (serveur) gardée à côté de l'heure déclarée.
    expect(r!.createdAt.toISOString()).toBe(now.toISOString());
    expect(r!.readAt.toISOString()).toBe("2026-12-10T09:00:00.000Z");
    expect(lateEntryText(r!.readAt, r!.createdAt)).toMatch(/saisi en retard : reçu le .* \(3 h 00 après/);
    // Les responsables HACCP sont prévenus (écart de plus d'1 h).
    const notes = await db.execute(
      sql`SELECT href FROM notifications WHERE organization_id = ${A.ctx.organizationId} AND kind = 'releve_saisi_en_retard'`,
    );
    // Le lien ouvre le jour du relevé : sans lui, la page montre le mois en cours, vide pour une alerte du mois dernier (C16-303).
    expect(notes.rows).toEqual([{ href: `/haccp/temperatures?e=${est}&from=2026-12-10&to=2026-12-10` }]);
  });

  it("relevé hors plage reçu des heures après : l'heure est dite, un seul message, et le retour dans la plage aussi (C16-325)", async () => {
    const N = schema.notifications;
    const bad = async (hoursAgo: number) => {
      await db.delete(N);
      await recordTemperatures(
        staff,
        {
          establishmentId: est,
          entries: [
            { equipmentId: frigo, temperature: "11", clientRef: randomUUID(), correctiveAction: "Porte refermée" },
          ],
          offline: { readAt: new Date(now.getTime() - hoursAgo * 3600_000).toISOString() },
        },
        db,
        now,
      );
      return db.select({ kind: N.kind, body: N.body }).from(N).where(eq(N.organizationId, A.ctx.organizationId));
    };
    // Un relevé conforme de 9 h UTC est déjà au registre (essai précédent).
    const [early, ...more] = await bad(5);
    expect(more).toEqual([]);
    expect(early!.kind).toBe("temperature_hors_plage");
    expect(early!.body).toMatch(
      /Mesuré le 10\/12\/2026 08:00, reçu le 10\/12\/2026 13:00\. Revenu dans la plage depuis\. Action indiquée/,
    );
    const [last] = await bad(2);
    expect(last!.body).toContain("Mesuré le 10/12/2026 11:00");
    expect(last!.body).not.toContain("Revenu");
    const [fresh] = await bad(0);
    expect(fresh!.body).not.toContain("Mesuré");
  });

  it("un responsable HACCP peut envoyer jusqu'à 72 h, jamais au-delà ; le renvoi n'est jamais compté deux fois", async () => {
    expect((await send(A.ctx, 40)).count).toBe(1);
    await expect(send(A.ctx, 80)).rejects.toThrow(/trop ancien/);
    const ref = randomUUID();
    const batch = {
      establishmentId: est,
      entries: [{ equipmentId: frigo, temperature: "2", clientRef: ref }],
      offline: { readAt: new Date(now.getTime() - 3600_000).toISOString() },
    };
    expect((await recordTemperatures(staff, batch, db, now)).count).toBe(1);
    expect(await recordTemperatures(staff, batch, db, now)).toMatchObject({ count: 0, duplicates: 1 });
  });

  it("à l'heure (moins de 15 min d'écart) : aucune mention", () => {
    expect(lateEntryText(new Date("2026-12-10T10:00:00Z"), new Date("2026-12-10T10:10:00Z"))).toBeNull();
  });
});

describe("HX-08 dossier : attendus / faits / jours incomplets", () => {
  it("une semaine avec 2 jours oubliés affiche « 2 jours incomplets » et les deux dates ; jour fermé exclu", async () => {
    const co = (await createCompany(A.ctx, { legalName: "Semaine SAS" })).id;
    const e2 = (await createEstablishment(A.ctx, { companyId: co, name: "Semaine" })).id;
    const f = (
      await saveEquipment(A.ctx, null, {
        establishmentId: e2,
        name: "Frigo semaine",
        kind: "refrigerateur",
        tempMin: "0",
        tempMax: "4",
        readingsPerDay: 1,
      })
    ).id;
    await db
      .update(schema.equipment)
      .set({ createdAt: new Date("2026-11-01T10:00:00Z") })
      .where(eq(schema.equipment.id, f));
    // Fermé le dimanche (6 = dimanche).
    await db.insert(schema.haccpDaySettings).values({
      establishmentId: e2,
      organizationId: A.ctx.organizationId,
      closedWeekdays: [6],
      updatedBy: A.ctx.userId,
    });
    // Lundi 30/11 → samedi 05/12, sauf mardi 01/12 et jeudi 03/12.
    for (const d of ["2026-11-30", "2026-12-02", "2026-12-04", "2026-12-05"])
      await db.insert(schema.temperatureReadings).values({
        organizationId: A.ctx.organizationId,
        establishmentId: e2,
        equipmentId: f,
        readAt: new Date(`${d}T08:00:00Z`),
        createdAt: new Date(`${d}T08:00:00Z`),
        temperature: "3.0",
        tempMin: "0.0",
        tempMax: "4.0",
        conform: true,
        recordedBy: A.ctx.userId,
      });
    const d = await haccpDossier(A.ctx, e2, { from: "2026-11-30", to: "2026-12-06" }, new Date("2026-12-10T12:00:00Z"));
    expect(d.completeness.incompleteDays.map((x) => x.day)).toEqual(["2026-12-01", "2026-12-03"]);
    expect(d.completeness.closedDays).toEqual(["2026-12-06"]);
    expect(d.completeness.temperatures).toMatchObject({ expected: 6, done: 4, missing: 2 });
    const { pdfText } = await import("@/lib/business-docs/date-detect");
    const text = pdfText(d.bytes);
    expect(text).toContain("2 jours incomplets : 01/12/2026, 03/12/2026");
  });
});

describe("HX-05 plan de maîtrise sanitaire", () => {
  it("validation refusée tant qu'une section est « Donnée manquante »", async () => {
    pmsState.complete = false;
    await expect(validatePms(A.ctx, est, "Chef")).rejects.toThrow(/Plan incomplet : \d+ section/);
    expect(await listPmsVersions(A.ctx, est)).toHaveLength(0);
  });

  it("3 validations successives = 3 versions consultables et téléchargeables, jamais écrasées", async () => {
    pmsState.complete = true;
    try {
      for (let i = 1; i <= 3; i++) expect((await validatePms(A.ctx, est, `Chef ${i}`)).version).toBe(i);
    } finally {
      pmsState.complete = false;
    }
    const v = await listPmsVersions(A.ctx, est);
    expect(v.map((x) => x.version)).toEqual([3, 2, 1]);
    const pdf = await pmsVersionPdf(A.ctx, v[2]!.id);
    expect(Buffer.from(pdf.bytes).subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.version).toBe(1);
    await expect(
      db.execute(sql`UPDATE haccp_pms_versions SET fingerprint = 'x' WHERE id = ${v[0]!.id}`),
    ).rejects.toThrow();
    await expect(db.execute(sql`DELETE FROM haccp_pms_versions WHERE id = ${v[0]!.id}`)).rejects.toThrow();
  });
});

describe("HX-15 lots à date limite", () => {
  it("UPDATE de expires_on refusé ; suppression d'un produit avec lots refusée ; la clôture reste permise", async () => {
    const sup = (await createSupplier(A.ctx, { name: "Crémerie" })).id;
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "F1",
      invoiceDate: "2026-11-28",
      lines: [
        {
          label: "Crème",
          category: "food",
          quantity: "10",
          unit: "kg",
          unitPriceHt: "4.00",
          vatRate: "5,5",
          trackPrice: true,
        },
      ],
    });
    const item = (await listItems(A.ctx)).find((i) => i.name === "Crème")!.id;
    const lot = await addExpiryLot(A.ctx, {
      establishmentId: est,
      itemId: item,
      kind: "dlc",
      expiresOn: "2026-12-20",
      receivedOn: "2026-12-01",
      quantity: "2",
    });
    expect(
      await dbError(db.execute(sql`UPDATE stock_expiry_lots SET expires_on = '2027-01-31' WHERE id = ${lot.id}`)),
    ).toMatch(/non modifiable/);
    await expect(db.execute(sql`DELETE FROM stock_expiry_lots WHERE id = ${lot.id}`)).rejects.toThrow();
    await expect(db.execute(sql`DELETE FROM purchase_items WHERE id = ${item}`)).rejects.toThrow();
    await db.execute(
      sql`UPDATE stock_expiry_lots SET closed_reason = 'ecoule', closed_at = now(), closed_by = ${A.ctx.userId} WHERE id = ${lot.id}`,
    );
    expect(
      await dbError(
        db.execute(
          sql`UPDATE stock_expiry_lots SET closed_reason = NULL, closed_at = NULL, closed_by = NULL WHERE id = ${lot.id}`,
        ),
      ),
    ).toMatch(/déjà clos/);
  });
});

describe("HX-24 plages d'équipement", () => {
  it("changement de plage sans motif refusé ; avec motif, historique visible", async () => {
    const base = {
      establishmentId: est,
      name: "Frigo 1",
      kind: "refrigerateur" as const,
      tempMin: "0",
      tempMax: "4",
      readingsPerDay: 1,
    };
    await expect(saveEquipment(A.ctx, frigo, { ...base, tempMax: "2" })).rejects.toThrow(/motif/);
    // Sans changement de plage, aucun motif demandé.
    await saveEquipment(A.ctx, frigo, { ...base, location: "Cuisine", foodCategory: "viande_hachee" });
    await saveEquipment(A.ctx, frigo, {
      ...base,
      tempMax: "2",
      foodCategory: "viande_hachee",
      thresholdReason: "Frigo réservé aux viandes hachées",
    });
    const h = await equipmentThresholdHistory(A.ctx, frigo);
    expect(h).toHaveLength(1);
    expect(h[0]!.change).toMatchObject({ oldMax: "4.0", newMax: "2.0", reason: "Frigo réservé aux viandes hachées" });
    const [e] = await db.select().from(schema.equipment).where(eq(schema.equipment.id, frigo));
    expect(e!.foodCategory).toBe("viande_hachee");
    await expect(
      db.execute(sql`UPDATE equipment_threshold_changes SET reason = 'autre' WHERE equipment_id = ${frigo}`),
    ).rejects.toThrow();
  });
});

describe("HX-23 gardes des registres", () => {
  it("le rôle de l'application (pages) ne peut pas désactiver un déclencheur", async () => {
    expect(
      await dbError(
        withTenant(A.ctx.organizationId, () => db.execute(sql`ALTER TABLE temperature_readings DISABLE TRIGGER USER`)),
      ),
    ).toMatch(/owner|propriétaire/i);
  });

  it("le contrôle signale une garde désactivée par le propriétaire de la base, puis rien une fois rétablie", async () => {
    expect(await registryGuardProblems(db)).toEqual([]);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("ALTER TABLE stock_expiry_lots DISABLE TRIGGER stock_expiry_lots_guard");
      const r = await client.query<{ enabled: string }>(
        "SELECT tgenabled::text AS enabled FROM pg_trigger WHERE tgname = 'stock_expiry_lots_guard'",
      );
      expect(r.rows[0]!.enabled).toBe("D");
      // Même requête que le contrôle, lue dans la transaction qui a désactivé la garde.
      const { registryGuardProblems: check } = await import("@/lib/services/platform/db-guard");
      const fake = { execute: (q: unknown) => client.query(pgQuery(q)) } as unknown as typeof db;
      const problems = await check(fake);
      expect(problems.join(" ; ")).toMatch(/stock_expiry_lots : garde « stock_expiry_lots_guard » désactivée/);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    expect(await registryGuardProblems(db)).toEqual([]);
  });
});

describe("HX-22 suppression d'un établissement", () => {
  it("après suppression, les registres HACCP restent consultables en lecture seule", async () => {
    const e3 = (await createEstablishment(A.ctx, { companyId: company, name: "Annexe" })).id;
    const f3 = (
      await saveEquipment(A.ctx, null, {
        establishmentId: e3,
        name: "Frigo annexe",
        kind: "refrigerateur",
        tempMin: "0",
        tempMax: "4",
      })
    ).id;
    await recordTemperatures(A.ctx, { establishmentId: e3, entries: [{ equipmentId: f3, temperature: "3" }] });
    const r = await deleteEstablishment(A.ctx, { establishmentId: e3, confirmName: "Annexe" });
    expect(r.haccpArchives).toBeGreaterThanOrEqual(1);
    const left = await db
      .select({ id: schema.temperatureReadings.id })
      .from(schema.temperatureReadings)
      .where(eq(schema.temperatureReadings.establishmentId, e3));
    expect(left).toHaveLength(0);
    const list = await listHaccpArchives(A.ctx);
    const mine = list.filter((a) => a.establishmentName === "Annexe");
    expect(mine.length).toBeGreaterThanOrEqual(1);
    const a = await haccpArchivePdf(A.ctx, mine[0]!.id);
    expect(Buffer.from(a.pdf).subarray(0, 5).toString()).toBe("%PDF-");
    // Lecture seule : ni modifiable ni supprimable.
    await expect(
      db.execute(sql`UPDATE haccp_establishment_archives SET establishment_name = 'x' WHERE id = ${a.id}`),
    ).rejects.toThrow();
    await expect(db.execute(sql`DELETE FROM haccp_establishment_archives WHERE id = ${a.id}`)).rejects.toThrow();
    // Réservé à qui voit tous les établissements.
    await expect(listHaccpArchives({ ...A.ctx, establishmentIds: [est] })).rejects.toThrow();
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "establishment.delete"),
        ),
      );
    expect(audit.length).toBe(1);
  });
});

/** Message PostgreSQL d'une requête refusée (Drizzle l'enveloppe dans `cause`). */
async function dbError(p: PromiseLike<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const err = e as Error & { cause?: Error };
    return `${err.message} ${err.cause?.message ?? ""}`;
  }
  return "aucune erreur";
}

/** Requête drizzle → texte + paramètres pour un client pg brut. */
function pgQuery(q: unknown): { text: string; values: unknown[] } {
  const r = new PgDialect().sqlToQuery(q as Parameters<PgDialect["sqlToQuery"]>[0]);
  return { text: r.sql, values: r.params };
}

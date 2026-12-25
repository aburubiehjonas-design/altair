import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, count, eq } from "drizzle-orm";
import { unzipSync, strFromU8 } from "fflate";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  CUBE_CHANNEL,
  cubeCatalog,
  domainOfEntity,
  exportCube,
  formatMeasure,
  runCube,
} from "@/lib/services/platform/db-cube";
import { writeAudit } from "@/lib/services/core/audit";
import { CHANNEL } from "@/app/(app)/plateforme/base-de-donnees/format";
import { DbExplorerError } from "@/lib/services/platform/db-explorer";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Lot 5 Base de données (v0.493, ADR-306) : cube de données, totaux calculés par PostgreSQL. Données fictives.
 * v0.525 (AD-08) : seule l'activité du journal reste. */
let admin: Awaited<ReturnType<typeof makeTenant>>;
let client: Awaited<ReturnType<typeof makeTenant>>;
const now = new Date(Date.now() + 10 * 60_000); // après les écritures du jeu de test

beforeAll(async () => {
  await resetTestDatabase();
  admin = await makeTenant("Plateforme");
  client = await makeTenant("Brasserie");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, admin.userId));
  await createEstablishment(client.ctx, {
    companyId: (await createCompany(client.ctx, { legalName: "Brasserie SAS" })).id,
    name: "Brasserie Lyon",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("canaux du journal", () => {
  it("le cube nomme tous les canaux que les autres pages nomment (C14-110)", () => {
    expect(Object.keys(CUBE_CHANNEL).sort()).toEqual(Object.keys(CHANNEL).sort());
  });
});

describe("cube de données", () => {
  it("réservé au super-administrateur", async () => {
    await expect(runCube(client.userId, {})).rejects.toBeInstanceOf(DbExplorerError);
    await expect(exportCube(client.userId, {})).rejects.toBeInstanceOf(DbExplorerError);
  });

  it("seule l'activité reste (AD-08) : achats, HACCP et heures retirés, un ancien lien retombe sur l'activité", async () => {
    expect(cubeCatalog().map((s) => s.key)).toEqual(["activite"]);
    for (const old of ["achats", "haccp", "heures"]) {
      const c = await runCube(admin.userId, { sujet: old, lignes: "fournisseur", mesure: "total" }, db, now);
      expect(c.subject.key).toBe("activite");
      expect(c.measure.kind).toBe("nombre");
    }
  });

  it("chaque type du journal a son domaine, lignes de la plateforme comprises (C12-110)", async () => {
    const noter = (organizationId: string | null, entityType: string) =>
      writeAudit(db, { organizationId, userId: admin.userId, action: `${entityType}.update`, entityType });
    await noter(null, "aaa_premier");
    await noter(null, "expense");
    await noter(client.org.id, "zzz_dernier");
    await noter(admin.org.id, "recipe");
    const types = await db
      .select({ t: schema.auditLog.entityType, n: count() })
      .from(schema.auditLog)
      .groupBy(schema.auditLog.entityType);
    const attendu = new Map<string, number>();
    for (const { t, n } of types) attendu.set(domainOfEntity(t), (attendu.get(domainOfEntity(t)) ?? 0) + n);
    const c = await runCube(admin.userId, { lignes: "domaine" }, db, now);
    expect(new Map(c.rows.map((r) => [r.key, Number(r.total)]))).toEqual(attendu);
  });

  it("deux clients ou deux restaurants du même nom restent sur deux lignes (C14-092)", async () => {
    const twins = [await makeTenant("Jumeau"), await makeTenant("Jumeau")];
    for (const t of twins) {
      const est = await createEstablishment(t.ctx, {
        companyId: (await createCompany(t.ctx, { legalName: "Jumeau SAS" })).id,
        name: "Jumeau Centre",
      });
      await writeAudit(db, {
        organizationId: t.org.id,
        establishmentId: est!.id,
        userId: t.userId,
        action: "expense.update",
        entityType: "expense",
      });
    }
    for (const [lignes, name] of [
      ["client", "Jumeau"],
      ["etablissement", "Jumeau Centre"],
    ] as const) {
      const rows = (await runCube(admin.userId, { lignes, colonnes: "mois", mois: 1 })).rows.filter((r) =>
        r.label.startsWith(`${name} (`),
      );
      expect(rows).toHaveLength(2);
      expect(new Set(rows.map((r) => r.label)).size).toBe(2);
    }
    // Un nom unique reste affiché seul.
    expect((await runCube(admin.userId, { lignes: "client", mois: 1 })).rows.map((r) => r.label)).toContain(
      "Brasserie",
    );
  });

  it("activité du journal : domaine, filtre par client, dimensions et mesure inconnues remplacées", async () => {
    const c = await runCube(
      admin.userId,
      { sujet: "activite", lignes: "domaine", colonnes: "canal", org: client.org.id },
      db,
      now,
    );
    expect(c.rowDim.key).toBe("domaine");
    expect(Number(c.total)).toBeGreaterThan(0);
    expect(formatMeasure("nombre", "12345")).toBe("12 345");
    const bad = await runCube(
      admin.userId,
      { sujet: "inconnu", lignes: "x; drop", colonnes: "y", mesure: "z" },
      db,
      now,
    );
    expect(bad.subject.key).toBe("activite");
    expect(bad.rowDim.key).not.toBe(bad.colDim.key);
  });

  it("chaque sujet se calcule sans erreur pour chaque dimension en ligne", async () => {
    for (const s of cubeCatalog()) {
      for (const d of s.dims) {
        for (const m of s.measures) {
          const c = await runCube(admin.userId, { sujet: s.key, lignes: d.key, mesure: m.key, mois: 12 }, db, now);
          expect(c.subject.key).toBe(s.key);
        }
      }
    }
  });

  it("les totaux sont ceux du journal, écritures et personnes, après réunion des lignes semblables (C12-043)", async () => {
    const l = schema.auditLog;
    for (const userId of [client.userId, client.userId, admin.userId])
      await writeAudit(db, { organizationId: client.org.id, userId, action: "expense.update", entityType: "expense" });
    const lines = await db
      .select({ type: l.entityType, who: l.userId })
      .from(l)
      .where(eq(l.organizationId, client.org.id));
    expect(lines.length).toBeGreaterThan(3);
    const q = { lignes: "type", colonnes: "mois", mois: 1, org: client.org.id };
    const events = await runCube(admin.userId, q, db, now);
    const people = await runCube(admin.userId, { ...q, mesure: "personnes" }, db, now);
    expect(Number(events.total)).toBe(lines.length);
    expect(Number(people.total)).toBe(new Set(lines.map((x) => x.who).filter(Boolean)).size);
    for (const type of new Set(lines.map((x) => x.type))) {
      const same = lines.filter((x) => x.type === type);
      expect(Number(events.rows.find((r) => r.key === type)!.total)).toBe(same.length);
      expect(Number(people.rows.find((r) => r.key === type)!.total)).toBe(
        new Set(same.map((x) => x.who).filter(Boolean)).size,
      );
    }
    // Aucune écriture : zéro, pas une case vide.
    const none = await runCube(admin.userId, { ...q, org: "00000000-0000-4000-8000-000000000000" }, db, now);
    expect(none.total).toBe("0");
  });

  it("export Excel : tout le cube avec la ligne Total, export inscrit au journal", async () => {
    const { file, name } = await exportCube(
      admin.userId,
      { sujet: "activite", lignes: "client", colonnes: "mois" },
      db,
      now,
    );
    expect(name).toMatch(/^altair-cube-activite-\d{4}-\d{2}-\d{2}\.xlsx$/);
    const sheet = strFromU8(unzipSync(file)["xl/worksheets/sheet1.xml"]!);
    expect(sheet).toContain("Brasserie");
    expect(sheet).toContain("Total");
    const log = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "platform.db_cube_export"), eq(schema.auditLog.userId, admin.userId)));
    expect(log).toHaveLength(1);
  });

  it("range les types du journal dans un domaine", () => {
    expect(domainOfEntity("employee")).toBe("RH et planning");
    expect(domainOfEntity("purchase_order")).toBe("Achats et stocks");
    expect(domainOfEntity("auth")).toBe("Comptes et sécurité");
    expect(domainOfEntity("expense")).toBe("Finance et ventes");
    expect(domainOfEntity("zzz")).toBe("Autres");
  });

  it("la période commence au 1er du mois à minuit, heure de Paris", async () => {
    const since = async (at: string, mois: number) =>
      (await runCube(admin.userId, { mois }, db, new Date(at))).since.toISOString();
    // 1er janvier 2027, 0 h 30 à Paris : encore décembre à l'heure universelle.
    expect(await since("2026-12-31T23:30:00Z", 1)).toBe("2026-12-31T23:00:00.000Z");
    expect(await since("2026-12-15T12:00:00Z", 6)).toBe("2026-06-30T22:00:00.000Z");
  });
});

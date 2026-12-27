import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { cancelHaccpImport, commitHaccpImport, listHaccpImports } from "@/lib/services/haccp/haccp-import";
import {
  IMPORT_A_REPRENDRE,
  importsAReprendre,
  lignesAReprendre,
  relireHaccpImport,
  runImportRechecks,
} from "@/lib/services/haccp/haccp-import-relecture";
import { csv } from "../fixtures/haccp-export";
import { makeTenant, resetTestDatabase } from "./helpers";

/** C01-319 : un fichier importé avant la correction de la lecture est relu, le restaurant prévenu, l'import repris en un appui. */
const B = schema.haccpImportBatches,
  R = schema.haccpImportedRecords,
  N = schema.notifications;
const NOW = new Date("2026-12-22T13:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>, V: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const HEAD = ["Date et Heure", "Équipement", "Température", "Non conforme", "Fait par"];
const file = (day: string) =>
  csv([
    HEAD,
    [`${day}/11/2026 08:42`, "Frigo bar", "3.50", "Non", "Camille"],
    [`${day}/11/2026 08:43`, "Frigo cuisine", "9.10", "Oui", "Sacha"],
    [`${day}/11/2026 08:44`, "Congélateur", "-20", "", "Sacha"],
  ]);
/** Import tel que l'ancienne version l'a laissé : conformité à l'envers, rien au journal sur la version de lecture. */
async function ancien(day: string, faux = true) {
  await commitHaccpImport(A.ctx, { establishmentId: est, fileName: `froid-${day}.csv`, bytes: file(day) }, NOW);
  const [b] = await db
    .select()
    .from(B)
    .where(and(eq(B.fileName, `froid-${day}.csv`), isNull(B.cancelledAt)));
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("set local session_replication_role = replica");
    if (faux) await c.query("update haccp_imported_records set conform = not conform where batch_id = $1", [b!.id]);
    await c.query("update audit_log set after = after - 'lecture' where entity_id = $1", [b!.id]);
    await c.query("commit");
  } finally {
    c.release();
  }
  return b!.id;
}
const alerts = () => db.select().from(N).where(eq(N.kind, IMPORT_A_REPRENDRE));
const live = async (id: string) =>
  (
    await db
      .select()
      .from(R)
      .where(and(eq(R.batchId, id), isNull(R.cancelledAt)))
  )
    .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime())
    .map((r) => r.conform);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Relecture");
  V = await makeTenant("RelectureVoisin");
  const co = await createCompany(A.ctx, { legalName: "Relecture SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Relecture Paris" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("C01-319 : historiques importés avant une correction de lecture", () => {
  it("compte les lignes dont la conformité diffère, sans juger celles que le fichier ne rend plus", () => {
    const l = (item: string, conform: boolean | null) => ({
      kind: "temperatures",
      day: "2026-11-07",
      time: null,
      item,
      conform,
    });
    expect(lignesAReprendre([l("a", true)], [l("a", false)])).toBe(1);
    expect(lignesAReprendre([l("a", true)], [l("a", true), l("a", false)])).toBe(0);
    expect(lignesAReprendre([l("a", true), l("a", true)], [l("a", true), l("a", null)])).toBe(1);
    expect(lignesAReprendre([l("b", true)], [l("a", false)])).toBe(0);
  });

  it("un import fait avec la lecture actuelle n'est pas relu", async () => {
    await commitHaccpImport(A.ctx, { establishmentId: est, fileName: "recent.csv", bytes: file("02") }, NOW);
    expect(await runImportRechecks()).toEqual({ checked: 0, wrong: 0 });
  });

  it("relu une fois, une seule alerte pour plusieurs fichiers, repris depuis le fichier gardé", async () => {
    const [juste, un, deux] = [await ancien("03", false), await ancien("04"), await ancien("05")];
    expect(await live(un)).toEqual([false, true, null]);
    expect(await runImportRechecks()).toEqual({ checked: 3, wrong: 2 });
    expect(await runImportRechecks()).toEqual({ checked: 0, wrong: 0 });
    expect(await importsAReprendre(A.ctx, [juste, un, deux])).toEqual(
      new Map([
        [un, 2],
        [deux, 2],
      ]),
    );
    expect(await importsAReprendre(V.ctx, [un])).toEqual(new Map());
    const [n, ...others] = await alerts();
    expect(others).toHaveLength(0);
    expect(n).toMatchObject({ href: `/haccp/importer?e=${est}`, readAt: null });
    // La relecture seule ne touche à aucune ligne.
    expect(await live(un)).toEqual([false, true, null]);

    await expect(relireHaccpImport({ ...A.ctx, role: "staff" }, un, NOW)).rejects.toThrow(PermissionDeniedError);
    await expect(relireHaccpImport(V.ctx, un, NOW)).rejects.toThrow("introuvable");
    expect((await relireHaccpImport(A.ctx, un, NOW)).message).toBe("Fichier relu : 3 lignes enregistrées.");
    await expect(relireHaccpImport(A.ctx, un, NOW)).rejects.toThrow("déjà annulé");
    expect(await live(un)).toEqual([]);
    const same = (await listHaccpImports(A.ctx, est)).filter((x) => x.fileName === "froid-04.csv");
    expect(same.map((x) => Boolean(x.cancelledAt)).sort()).toEqual([false, true]);
    expect(same.find((x) => x.cancelledAt)!.cancelReason).toContain("Fichier relu le");
    expect(await live(same.find((x) => !x.cancelledAt)!.id)).toEqual([true, false, null]);

    await settleSolvedAlerts();
    expect((await alerts())[0]!.readAt).toBeNull();
    await cancelHaccpImport(A.ctx, deux, "Fichier inutile");
    await settleSolvedAlerts();
    expect((await alerts())[0]!.readAt).not.toBeNull();
    expect(await runImportRechecks()).toEqual({ checked: 0, wrong: 0 });
  });

  it("une ligne datée d'après l'import d'origine reste écartée à la reprise (C01-321)", async () => {
    const line = (day: string) => [`${day} 08:42`, "Frigo bar", "3.50", "Non", "Camille"];
    const bytes = csv([HEAD, line("20/12/2026"), line("24/12/2026")]);
    await commitHaccpImport(A.ctx, { establishmentId: est, fileName: "avance.csv", bytes }, NOW);
    const [b] = await db.select().from(B).where(eq(B.fileName, "avance.csv"));
    expect(b).toMatchObject({ recordCount: 1, unreadableCount: 1 });
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local session_replication_role = replica");
      await c.query("update haccp_import_batches set created_at = $2 where id = $1", [b!.id, NOW]);
      await c.query("commit");
    } finally {
      c.release();
    }
    expect(await relireHaccpImport(A.ctx, b!.id, new Date("2027-02-10T09:00:00Z"))).toMatchObject({ added: 1 });
  });

  it("un fichier qui ne se lit plus est noté, sans alerte ni nouvel essai", async () => {
    const id = await ancien("06");
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local session_replication_role = replica");
      await c.query("update haccp_import_batches set file = $2 where id = $1", [id, Buffer.from("rien de lisible")]);
      await c.query("commit");
    } finally {
      c.release();
    }
    expect(await runImportRechecks()).toEqual({ checked: 1, wrong: 0 });
    expect(await runImportRechecks()).toEqual({ checked: 0, wrong: 0 });
    // Reprise refusée : l'ancien import reste en place, rien n'est perdu.
    await expect(relireHaccpImport(A.ctx, id, NOW)).rejects.toThrow();
    expect(await live(id)).toHaveLength(3);
  });
});

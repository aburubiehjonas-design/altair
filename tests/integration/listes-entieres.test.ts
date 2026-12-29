/** Tour 34 : contre-audit des listes coupées (C12-116 à C12-118). Données fictives, aucun réseau. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db, pool } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { runCorrectiveReminders } from "@/lib/services/haccp/haccp-corrective-rappels";
import { UNIDENTIFIED_TRACE_LABEL } from "@/lib/services/haccp/haccp-trace";
import { tracePage } from "@/lib/services/haccp/haccp-trace-lecture";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-23T11:00:00Z");
const ANS = { from: "2023-12-24", to: "2026-12-23" };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Longue histoire");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Longue histoire SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Chez Longtemps" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("listes entières", () => {
  it("la recherche de traçabilité compte et atteint toutes les étiquettes (C12-117)", async () => {
    await db.execute(sql`
      INSERT INTO trace_labels (organization_id, establishment_id, taken_at, product_label, supplier_name, usage, allergens, recorded_by)
      SELECT ${A.org.id}, ${est}, ${NOW}::timestamptz - (i * interval '10 hours'),
             CASE WHEN i > 2098 THEN ${UNIDENTIFIED_TRACE_LABEL} ELSE 'Steak haché ' || i END,
             'Boucherie fictive', 'reception', '[]', ${A.userId}
      FROM generate_series(1, 2100) i`);
    const lire = (page: string, completeId?: string) =>
      tracePage(A.ctx, est, ANS, { search: "boucherie", page, size: 50, completeId });
    const premiere = await lire("1");
    expect(premiere).toMatchObject({ total: 2100, pending: 2, page: 1, pages: 42, toComplete: null });
    expect(premiere.rows[0]!.productLabel).toBe("Steak haché 1");
    const derniere = await lire("42");
    expect(derniere.rows).toHaveLength(50);
    const ancienne = derniere.rows.at(-1)!;
    expect(ancienne.productLabel).toBe(UNIDENTIFIED_TRACE_LABEL);
    // À compléter depuis la première page aussi ; une étiquette déjà identifiée ne s'ouvre pas.
    expect((await lire("1", ancienne.id)).toComplete?.id).toBe(ancienne.id);
    expect((await lire("1", premiere.rows[0]!.id)).toComplete).toBeNull();
    await expect(tracePage(B.ctx, est, ANS, { size: 50 })).rejects.toThrow();
  });

  it("14 000 écarts ouverts dans un restaurant : la relance part quand même (C12-116)", async () => {
    await db.execute(sql`
      INSERT INTO haccp_corrective_actions (organization_id, establishment_id, source, title, detected_at)
      SELECT ${A.org.id}, ${est}, 'manuel', 'Écart ' || i, ${new Date(NOW.getTime() - 10 * 86_400_000)}
      FROM generate_series(1, 14000) i`);
    expect(await runCorrectiveReminders(NOW)).toEqual({ sent: 14_000, establishments: 1 });
    expect(await runCorrectiveReminders(NOW)).toEqual({ sent: 0, establishments: 0 });
  });

  it("IA.LTAIR lit tous les avis avant de dire qu'aucun ne parle d'un sujet (C12-118)", async () => {
    await db.execute(sql`
      INSERT INTO reviews (organization_id, establishment_id, source, rating, text, reviewed_on, created_by, fingerprint)
      SELECT ${A.org.id}, ${est}, 'autre', 4,
             CASE WHEN i > 4000 THEN 'Trop de bruit en salle' ELSE 'Très bon accueil' END,
             ${NOW}::date - (i / 10), ${A.userId}, 'avis-' || i
      FROM generate_series(1, 4100) i`);
    const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
    const b = (await repondre(A.ctx, "quels avis parlent du bruit ?", vue, null, NOW)).blocs[0]!;
    expect(b.texte).toBe("100 avis contiennent ce mot, sur 4100 avec un texte.");
  });
});

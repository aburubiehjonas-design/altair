/** Tour 32 : un résultat ne dépend jamais d'une liste coupée en silence (C12-111 à C12-114). Données fictives, aucun réseau. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { signalerConnexionsCoupees } from "@/lib/services/core/connexions-coupees";
import { readingsByEquipment } from "@/lib/services/haccp/haccp-temperatures";
import { runCorrectiveReminders } from "@/lib/services/haccp/haccp-corrective-rappels";
import { establishmentProducts } from "@/lib/services/haccp/product-recalls";
import { listItemRefs, listTrackedItemNames } from "@/lib/services/purchasing/purchases-read";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-23T11:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let estA: string, estB: string, frigo: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Beaucoup");
  B = await makeTenant("Voisin");
  const site = async (t: typeof A, name: string) => {
    const co = await createCompany(t.ctx, { legalName: `${name} SAS` });
    return (await createEstablishment(t.ctx, { companyId: co.id, name })).id;
  };
  estA = await site(A, "Chez Beaucoup");
  estB = await site(B, "Le Voisin");
  const [q] = await db
    .insert(schema.equipment)
    .values({
      organizationId: A.org.id,
      establishmentId: estA,
      name: "Chambre froide",
      kind: "chambre_positive",
      createdBy: A.userId,
    })
    .returning();
  frigo = q!.id;
});
afterAll(async () => {
  await pool.end();
});

describe("listes coupées", () => {
  it("un restaurant aux 5 000 écarts ouverts ne prive pas les autres de leur relance (C12-111)", async () => {
    await db.execute(sql`
      INSERT INTO haccp_corrective_actions (organization_id, establishment_id, source, title, detected_at)
      SELECT ${A.org.id}, ${estA}, 'manuel', 'Ancien écart ' || i, ${new Date(NOW.getTime() - 10 * 86_400_000)}
      FROM generate_series(1, 5000) i`);
    await db.insert(schema.haccpCorrectiveActions).values({
      organizationId: B.org.id,
      establishmentId: estB,
      source: "manuel",
      title: "Joint abîmé",
      detectedAt: new Date(NOW.getTime() - 3 * 3_600_000),
    });
    expect(await runCorrectiveReminders(NOW)).toMatchObject({ establishments: 2 });
    const N = schema.notifications;
    const chezB = await db
      .select()
      .from(N)
      .where(and(eq(N.organizationId, B.org.id), eq(N.kind, "ecart_en_retard")));
    expect(chezB).toHaveLength(1);
    expect(chezB[0]!.title).toContain("Joint abîmé");
  });

  it("200 connexions d'un module fermé ne cachent pas une boîte d'envoi coupée (C12-111)", async () => {
    await db.execute(sql`
      WITH o AS (
        INSERT INTO organizations (name, slug)
        SELECT 'Fermé ' || i, 'ferme-' || i FROM generate_series(1, 200) i RETURNING id
      )
      INSERT INTO integration_connections (organization_id, provider, status, secret_enc, last_sync_at)
      SELECT id, 'club_groupes', 'error', 'x', now() FROM o`);
    await db
      .insert(schema.integrationConnections)
      .values({ organizationId: B.org.id, provider: "gmail", status: "error", secretEnc: "x", lastSyncAt: new Date() });
    expect(await signalerConnexionsCoupees()).toBe(1);
  });

  it("IA.LTAIR compte tous les relevés d'un mois de sonde (C12-112)", async () => {
    // Un relevé toutes les 7 minutes pendant 29 jours ; le seul écart est le plus ancien.
    await db.execute(sql`
      INSERT INTO temperature_readings (organization_id, establishment_id, equipment_id, read_at, temperature, conform, corrective_action, recorded_by)
      SELECT ${A.org.id}, ${estA}, ${frigo}, ${new Date("2026-11-01T11:00:00Z")}::timestamptz + (i * interval '7 minutes'),
             CASE WHEN i = 0 THEN 9.5 ELSE 3 END, i <> 0, CASE WHEN i = 0 THEN 'Porte refermée' END, ${A.userId}
      FROM generate_series(0, 5999) i`);
    const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
    const un = async (q: string) => (await repondre(A.ctx, q, vue, null, NOW)).blocs[0]!;
    const b = await un("température de la chambre froide en novembre");
    expect(b.tableau!.lignes).toEqual([["Chambre froide", "6000", "3,0 °C", "9,5 °C", "1"]]);
    expect(b.certitude).toBe("sure");
    // Le nombre au-dessus d'une limite, et quand la plus haute a été relevée.
    const [r] = await readingsByEquipment(A.ctx, [estA], { from: "2026-11-01", to: "2026-11-30" }, { seuil: "4" });
    expect(r).toMatchObject({ n: 6000, above: 1, nonConform: 1, max: "9.5", lastBad: "9.5" });
    expect(r!.lastBadAt).toBe(r!.maxAt);
    expect(new Date(r!.maxAt).toISOString()).toBe("2026-11-01T11:00:00.000Z");
    expect((await un("combien de fois la chambre froide a dépassé 2 degrés")).texte).toMatch(
      /^([\d\s]+) relevés au-dessus de 2 °C, sur \1\. Le plus haut : 3,0 °C, le lundi 30\/11\/2026/,
    );
  });

  it("avoir et facture : les produits au-delà de 2 000 restent proposés (C12-113)", async () => {
    await db.execute(sql`
      INSERT INTO purchase_items (organization_id, name, unit, category)
      SELECT ${A.org.id}, 'Produit ' || lpad(i::text, 5, '0'), 'kg', 'autre' FROM generate_series(1, 2100) i`);
    expect((await listItemRefs(A.ctx)).at(-1)!.name).toBe("Produit 02100");
    expect(await listTrackedItemNames(A.ctx)).toHaveLength(2100);
  });

  it("rappel de produits : une étiquette prise à 0 h 30 est datée du bon jour (C12-114)", async () => {
    await db.insert(schema.traceLabels).values({
      organizationId: A.org.id,
      establishmentId: estA,
      productLabel: "Saumon fumé",
      lotNumber: "L-1",
      usage: "reception",
      takenAt: new Date("2026-12-20T23:30:00Z"),
      recordedBy: A.userId,
    });
    const p = await establishmentProducts(db, A.org.id, estA, NOW);
    expect(p.find((x) => x.name === "Saumon fumé")!.when).toBe("2026-12-21");
  });
});

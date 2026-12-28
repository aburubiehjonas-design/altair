/** Vitesse, tour 101 : les tableaux de l'analyse des ventes, gardés tant que rien n'a changé, ne montrent jamais un ancien chiffre. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { sql } from "drizzle-orm";
import { db, pool, type DB } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile, revertImport } from "@/lib/services/finance/sales";
import { getSalesDetail } from "@/lib/services/finance/sales-detail";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, autre: string;
const NOVEMBRE = { from: "2026-11-01", to: "2026-11-30" },
  OCTOBRE = { from: "2026-10-01", to: "2026-10-31" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Analyse gardée");
  const companyId = (await createCompany(A.ctx, { legalName: "Analyse gardée SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId, name: "Un" })).id;
  autre = (await createEstablishment(A.ctx, { companyId, name: "Deux" })).id;
});
afterAll(async () => {
  await pool.end();
});

let n = 0;
async function vendre(establishmentId: string, jour: string, ttc: string) {
  n++;
  const r = await importSalesFile(A.ctx, {
    establishmentId,
    fileName: `v${n}.csv`,
    today: "2026-12-01",
    format: "v2",
    content: `date;reference;ligne;heure;produit;quantite;montant_ttc;taux_tva;serveur\n${jour};T-${n};1;12:30;Plat ${n};1;${ttc};10;Zoé\n`,
  });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.batchId;
}
/** Sans l'heure du calcul, qui diffère toujours. */
const chiffres = (v: unknown) =>
  JSON.parse(JSON.stringify(v, (k, x: unknown) => (k === "computedAt" ? null : x))) as Record<string, unknown>;
const lire = (ctx: AccessContext = A.ctx, server: string | null = null, dbx?: DB) =>
  getSalesDetail(ctx, [est], NOVEMBRE, { compare: OCTOBRE, filters: { server } }, dbx);
/** Même base sous un autre objet : jamais gardé. */
const neuf = () => lire(A.ctx, null, Object.create(db) as DB);

/** Combien de fois les lignes de caisse sont lues pendant `f`. */
async function lectures(f: () => Promise<unknown>) {
  const spy = vi.spyOn(Client.prototype, "query");
  await f();
  const lues = spy.mock.calls
    .map(([q]) => (typeof q === "string" ? q : ((q as unknown as { text?: string })?.text ?? "")))
    .filter((t) => t.includes('from "sales_entries" where') && t.includes("amount_ht")).length;
  spy.mockRestore();
  return lues;
}

describe("analyse des ventes gardée", () => {
  it("rouverte sans changement : aucune ligne relue ; chaque changement est vu tout de suite", async () => {
    await vendre(est, "2026-11-02", "110,00");
    await vendre(est, "2026-10-02", "55,00");
    expect(await lectures(lire)).toBe(2);
    expect(await lectures(lire)).toBe(0);

    let avant = chiffres(await lire());
    const suivre = async (nom: string, change: () => Promise<unknown>) => {
      await change();
      const apres = chiffres(await lire());
      expect(apres, nom).toEqual(chiffres(await neuf()));
      expect(apres, `${nom} : le résultat aurait dû changer`).not.toEqual(avant);
      avant = apres;
    };
    let lot = "";
    await suivre("vente du mois", async () => (lot = await vendre(est, "2026-11-03", "22,00")));
    await suivre("vente de la période comparée", () => vendre(est, "2026-10-05", "33,00"));
    await suivre("import annulé", () => revertImport(A.ctx, lot, "Essai fictif"));
    await suivre("horaires de service", () =>
      db.execute(sql`insert into sales_service_periods (organization_id, establishment_id, name, start_time, end_time, created_by)
        values (${A.org.id}, ${est}, 'Midi', '11:00', '15:00', ${A.userId})`),
    );
    await suivre("nom du service", () =>
      db.execute(sql`update sales_service_periods set name = 'Déjeuner' where establishment_id = ${est}`),
    );

    await vendre(autre, "2026-11-04", "44,00");
    expect(await lectures(lire)).toBe(0);
  });

  it("un filtre, une personne sans le droit sur l'équipe : chacun son résultat", async () => {
    const tout = await lire();
    expect(tout.servers?.rows.map((r) => r.label)).toEqual(["Zoé"]);
    const personne = await lire(A.ctx, "Personne");
    expect(personne.lineCount).toBe(0);
    const sansEquipe = { ...A.ctx, role: "director", permissions: new Set(["sales.view"] as const) } as AccessContext;
    const cache = await lire(sansEquipe);
    expect(cache.servers).toBeNull();
    expect(cache.options.servers).toEqual([]);
    expect((await lire()).servers?.rows).toHaveLength(1);
  });
});

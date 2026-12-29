/**
 * Un geste fait dans un restaurant ne touche à rien dans un autre (tour 189).
 *
 * Ces écritures se limitent à « ce restaurant » sans qu'aucun essai ne le vérifie : la limite retirée, tout restait vert et le
 * budget, le planning ou les réglages du voisin partaient avec. Ici le voisin est la copie exacte du restaurant, donc tout ce
 * qui change chez l'un pourrait changer chez l'autre. Chaque geste est annulé après lecture.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { populateDemoOrganization } from "@/lib/demo/build";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import { addDays } from "@/lib/finance";
import { createEstablishment } from "@/lib/services/account/structure";
import { saveQuizSettings } from "@/lib/services/administratif/administratif-ventes";
import { writeAudit } from "@/lib/services/core/audit";
import { createUser } from "@/lib/services/core/auth";
import { saveBudget } from "@/lib/services/finance/budget";
import { settleStoredPaid } from "@/lib/services/finance/pennylane";
import { refreshPennylanePricesUnchecked } from "@/lib/services/finance/pennylane-prices";
import { syncSupplierNames } from "@/lib/services/finance/pennylane-synchro";
import { setAdBudget } from "@/lib/services/marketing/ads";
import { removeGoogleButton } from "@/lib/services/marketing/google-booking-button";
import { setEstablishmentLocation } from "@/lib/services/marketing/google-business";
import { setGooglePostAutopublish } from "@/lib/services/marketing/google-posts-reglages";
import { runMonthlyMarketingReports } from "@/lib/services/marketing/monthly-report";
import { retenirPourAutrePage } from "@/lib/services/marketing/social-page-changee";
import { unlinkXhsAccount } from "@/lib/services/marketing/xiaohongshu";
import { saveBudgets } from "@/lib/services/purchasing/purchase-budgets";
import { setSupplierCustomerRefs } from "@/lib/services/purchasing/supplier-customer-refs";
import { applyAutoPlanning } from "@/lib/services/team/auto-planning";
import { runClockAutoApply } from "@/lib/services/team/clock-validation";
import { deleteTrame } from "@/lib/services/team/contract-trames";
import { moveEmployee } from "@/lib/services/team/employee-move";
import { markChanged } from "@/lib/services/team/planning-shifts-commun";
import { saveDayBudgets } from "@/lib/services/team/planning-strip";
import { todayParis } from "@/lib/web/scope";
import { copierRestaurant, remplirRestaurant, surUneConnexion } from "../aides/second-restaurant";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("@/lib/services/marketing/google-connection", async (vrai) => ({
  ...(await vrai<object>()),
  accessToken: async () => "jeton-fictif",
}));

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
let A: Awaited<ReturnType<typeof makeTenant>>, jour: string, lundi: string;
let est: string, voisin: string, troisieme: string, tables: string[];

const q = async (t: string, p: unknown[] = []) => (await pool.query(t, p)).rows as Record<string, string>[];
/** Empreinte de chaque table pour un restaurant : toutes ses lignes, toutes leurs colonnes. */
async function empreintes(tx: Tx, e: string): Promise<Record<string, string>> {
  const { rows } = await tx.execute(
    tables
      .map(
        (t) =>
          `SELECT '${t}' t, md5(string_agg(x::text, '|' ORDER BY x::text)) h FROM "${t}" x WHERE establishment_id = '${e}'`,
      ) // prettier-ignore
      .join(" UNION ALL "),
  );
  return Object.fromEntries(rows.map((r) => [String(r.t), String(r.h)]));
}
const ecart = (a: Record<string, string>, b: Record<string, string>) => tables.filter((t) => a[t] !== b[t]);

beforeAll(async () => {
  vi.stubGlobal("fetch", () => Promise.reject(new Error("réseau coupé")));
  await resetTestDatabase();
  A = await makeTenant("Voisins", "owner", ["haccp", "rh", "achats", "marketing"]);
  const org = A.org.id;
  jour = todayParis();
  lundi = addDays(jour, -((new Date(`${jour}T00:00:00Z`).getUTCDay() + 6) % 7));
  await db.update(schema.organizations).set({ isDemo: true }).where(eq(schema.organizations.id, org));
  await populateDemoOrganization(A.ctx, jour, () => {});
  const E = schema.establishments;
  const [e] = await db.select().from(E).where(eq(E.organizationId, org)).orderBy(E.createdAt, E.name).limit(1);
  est = e!.id;
  await remplirRestaurant(pool, org, est, jour);
  // Le restaurant est mis dans l'état où le geste a quelque chose à changer ; la copie reçoit donc le même état.
  const W = `WHERE establishment_id = '${est}'`;
  const R = "UPDATE pennylane_records SET";
  await q(`${R} raw = '{"payment_status":"fully_paid"}', payment_status = 'unpaid' ${W} AND kind = 'customer_invoice'`);
  await q(`${R} raw = '{"supplier":{"id":7}}', third_party = NULL ${W} AND kind = 'supplier_invoice'`);
  await q(`UPDATE xiaohongshu_profiles SET account_key = 'cle', account_name = 'Compte' ${W}`);
  await q(`UPDATE social_settings SET require_approval = false ${W}`);
  await q(`UPDATE planning_weeks SET published_at = now() ${W}`);
  await q(
    `UPDATE google_post_settings SET autopublish = true, enabled_at = now(), confirmation = 'oui', enabled_by = '${A.userId}', enabled = true ${W}`,
  );
  await q(`UPDATE integration_connections SET status = 'connected' ${W}`);
  await q(`UPDATE booking_channels SET google_link_name = 'locations/1/placeActionLinks/a' ${W}`);
  await q(`UPDATE sales_guides SET quiz_enabled = true ${W}`);
  await q(
    `UPDATE planning_weeks SET week_start = $1 WHERE id = (SELECT id FROM planning_weeks ${W} ORDER BY week_start DESC LIMIT 1)`,
    [addDays(lundi, 7)],
  );
  await q(
    `UPDATE social_posts SET status = 'planifie' WHERE id = (SELECT id FROM social_posts ${W} ORDER BY id LIMIT 1)`,
  );
  await q(`DELETE FROM period_closes ${W}`);
  await copierRestaurant(pool, est);
  voisin = (await q(`SELECT md5($1::text || 'copie')::uuid id`, [est]))[0]!.id!;
  troisieme = (await createEstablishment(A.ctx, { companyId: e!.companyId, name: "Troisième" })).id;
  tables = (
    await q(`SELECT c.table_name t FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name)
             WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND column_name = 'establishment_id' AND c.table_name <> 'audit_log' ORDER BY 1`)
  ).map((r) => r.t!);
}, 120_000);
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

/** Le geste change bien le restaurant (dans la table attendue), et rien chez le voisin. */
async function ceSeulRestaurant(table: string, geste: (tx: DB) => Promise<unknown>) {
  const annule = new Error("geste annulé");
  await surUneConnexion(pool, (dbx) =>
    dbx.transaction(async (tx) => {
      let [ici, ailleurs] = [await empreintes(tx, est), await empreintes(tx, voisin)];
      const { suite } = ((await geste(tx as unknown as DB)) ?? {}) as { suite?: () => Promise<unknown> };
      // Préparation propre à ce geste : l'état de départ est relu après elle.
      if (suite) {
        [ici, ailleurs] = [await empreintes(tx, est), await empreintes(tx, voisin)];
        await suite();
      }
      expect(ecart(ici, await empreintes(tx, est))).toContain(table);
      expect(ecart(ailleurs, await empreintes(tx, voisin))).toEqual([]);
      throw annule;
    }),
  ).catch((e) => {
    if (e !== annule) throw e;
  });
}
const une = async (tx: DB, t: string) =>
  (await tx.execute(`SELECT * FROM "${t}" WHERE establishment_id = '${est}' LIMIT 1`)).rows[0] as Record<
    string,
    string
  >;
const executer = (tx: DB, t: string) => tx.execute(t);
const org = () => A.org.id;

const GESTES: [string, string, (tx: DB) => Promise<unknown>][] = [
  [
    "arrêter le QCM des étapes de vente",
    "sales_guides",
    (tx) => saveQuizSettings(A.ctx, est, { size: 0, days: [], positions: [] }, false, tx),
  ],
  [
    "vider le budget d'un mois",
    "monthly_budgets",
    async (tx) =>
      saveBudget(
        A.ctx,
        {
          establishmentId: est,
          month: String(
            (
              await tx
                .select({ m: schema.monthlyBudgets.month })
                .from(schema.monthlyBudgets)
                .where(eq(schema.monthlyBudgets.establishmentId, est))
            )[0]!.m,
          ).slice(0, 7),
        },
        {},
        tx,
      ),
  ],
  [
    "recalculer les prix lus dans Pennylane",
    "pennylane_item_prices",
    (tx) => refreshPennylanePricesUnchecked(org(), est, tx),
  ],
  [
    "nommer les fournisseurs de Pennylane",
    "pennylane_records",
    (tx) => syncSupplierNames(org(), est, "x", { "7": "Primeur Fictif" }, tx),
  ],
  ["ranger les factures réglées", "pennylane_records", (tx) => settleStoredPaid(org(), est, tx)],
  [
    "retirer un budget de publicité",
    "ad_budgets",
    async (tx) => setAdBudget(A.ctx, est, (await une(tx, "ad_budgets")).platform as "meta", null, tx),
  ],
  [
    "retirer le bouton « Réserver » de Google",
    "booking_channels",
    async (tx) => {
      await tx.update(schema.organizations).set({ isDemo: false }).where(eq(schema.organizations.id, org()));
      await relierGoogle(tx);
      await removeGoogleButton(A.ctx, est, "https://exemple.test", tx, async () => ({
        status: 200,
        headers: { get: () => null },
        text: async () => "{}",
      }));
    },
  ],
  ["délier la fiche Google (réponses en attente)", "review_publications", delierGoogle],
  ["délier la fiche Google (réponses automatiques)", "review_autopublish", delierGoogle],
  [
    "arrêter la publication automatique sur Google",
    "google_post_settings",
    (tx) => setGooglePostAutopublish(A.ctx, est, false, null, new Date(), tx),
  ],
  [
    "envoyer le rapport du mois",
    "reputation_settings",
    async (tx) => {
      await executer(
        tx,
        `UPDATE reputation_settings SET monthly_report_last = NULL, monthly_report_by = CASE WHEN establishment_id = '${est}' THEN '${A.userId}'::uuid END WHERE organization_id = '${org()}'`,
      );
      return { suite: () => runMonthlyMarketingReports(jour, "10:00", null, tx) };
    },
  ],
  ["relier une autre page Facebook (publications prévues)", "social_posts", (tx) => autrePage(tx)],
  ["relier une autre page Facebook (réglage)", "social_settings", (tx) => autrePage(tx)],
  ["délier Xiaohongshu", "xiaohongshu_profiles", (tx) => unlinkXhsAccount(A.ctx, est, tx)],
  [
    "ajouter le planning proposé",
    "planning_weeks",
    (tx) => applyAutoPlanning(A.ctx, est, addDays(lundi, 7), "all", tx, jour),
  ],
  [
    "retirer un budget d'achats",
    "purchase_budgets",
    async (tx) => saveBudgets(A.ctx, est, { [(await une(tx, "purchase_budgets")).cost_center!]: "0" }, tx),
  ],
  [
    "changer un numéro de client",
    "supplier_customer_refs",
    async (tx) =>
      setSupplierCustomerRefs(
        A.ctx,
        (await une(tx, "supplier_customer_refs")).supplier_id!,
        [{ establishmentId: est, customerRef: "" }],
        { ip: null },
        tx,
      ),
  ],
  [
    "retirer une trame de contrat",
    "establishment_contract_trames",
    async (tx) => deleteTrame(A.ctx, est, (await une(tx, "establishment_contract_trames")).position!, tx),
  ],
  [
    "reporter les pointages de la veille",
    "clock_qr_settings",
    async (tx) => {
      await executer(
        tx,
        `UPDATE clock_qr_settings SET auto_applied_day = NULL, auto_apply = establishment_id = '${est}', auto_apply_by = '${A.userId}' WHERE organization_id = '${org()}'`,
      );
      return { suite: () => runClockAutoApply(new Date(`${jour}T08:00:00Z`), tx) };
    },
  ],
  [
    "vider le budget d'un jour",
    "planning_day_budgets",
    async (tx) => {
      const [d] = await tx
        .select({ d: schema.planningDayBudgets.date })
        .from(schema.planningDayBudgets)
        .where(eq(schema.planningDayBudgets.establishmentId, est));
      await saveDayBudgets(A.ctx, est, d!.d, { [d!.d]: null }, tx);
    },
  ],
  [
    "modifier une semaine publiée",
    "planning_weeks",
    async (tx) => {
      const [w] = await tx
        .select({ d: schema.planningWeeks.weekStart })
        .from(schema.planningWeeks)
        .where(eq(schema.planningWeeks.establishmentId, est));
      await markChanged(tx as never, A.ctx, est, w!.d);
    },
  ],
  ...["payroll_bonuses", "signature_requests", "membership_establishments"].map(
    (t): [string, string, (tx: DB) => Promise<unknown>] => [`muter un salarié présent dans les deux (${t})`, t, muter],
  ),
];
async function relierGoogle(tx: DB) {
  const C = schema.integrationConnections;
  await tx.delete(C).where(and(eq(C.organizationId, org()), eq(C.provider, "google_account")));
  await tx.delete(C).where(and(eq(C.establishmentId, est), eq(C.provider, "google_business")));
  await tx.insert(C).values([
    {
      organizationId: org(),
      provider: "google_account",
      status: "connected",
      secretEnc: "x",
      publicConfig: { businessProfile: true },
    },
    {
      organizationId: org(),
      establishmentId: est,
      provider: "google_business",
      status: "connected",
      publicConfig: { locationName: "accounts/1/locations/1" },
    },
  ]);
}
async function delierGoogle(tx: DB) {
  await relierGoogle(tx);
  await setEstablishmentLocation(A.ctx, est, null, new Date(), tx);
}
async function autrePage(tx: DB) {
  await writeAudit(tx as never, {
    organizationId: org(),
    userId: A.userId,
    action: "social.meta_connect",
    entityType: "integration",
    entityId: est,
    after: { ok: true, pageId: "1", pageName: "Ancienne" },
  });
  await retenirPourAutrePage(tx as never, A.ctx, est, { id: "2", name: "Nouvelle" });
}
/** Primes, documents à signer et accès du même salarié dans les deux restaurants : seuls ceux du premier suivent. */
async function muter(tx: DB) {
  const e = await une(tx, "employees");
  const userId = await createUser(
    { email: "muter@example.test", displayName: "Mutation", password: "motdepasse-fictif-1" },
    tx,
  );
  const [m] = await tx
    .insert(schema.memberships)
    .values({ userId, organizationId: org(), role: "staff", allEstablishments: false })
    .returning();
  await tx
    .insert(schema.membershipEstablishments)
    .values([est, voisin].map((x) => ({ membershipId: m!.id, establishmentId: x })));
  for (const x of [est, voisin])
    for (const [t, c] of [
      ["payroll_bonuses", `date = '${jour}'`],
      ["signature_requests", "status = 'en_attente'"],
    ])
      await executer(
        tx,
        `UPDATE ${t} SET employee_id = '${e.id}', ${c} WHERE id = (SELECT id FROM ${t} WHERE establishment_id = '${x}' ORDER BY id LIMIT 1)`,
      );
  return {
    suite: () => moveEmployee(tx as never, A.ctx, { id: e.id!, userId, establishmentId: est }, troisieme, jour),
  };
}

it.each(GESTES)("%s : le voisin garde tout", (_, table, geste) => ceSeulRestaurant(table, geste), 30_000);

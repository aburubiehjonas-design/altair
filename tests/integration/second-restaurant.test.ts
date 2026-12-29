import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createEstablishment } from "@/lib/services/account/structure";
import { populateDemoOrganization } from "@/lib/demo/build";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import { todayParis } from "@/lib/web/scope";
import {
  changees,
  copierRestaurant,
  fichesDuRestaurant,
  lecturesDunRestaurant,
  remplirRestaurant,
  retirerRestaurant,
  toutLire,
  type Lieu,
} from "../aides/second-restaurant";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

/** Lectures qui parlent exprès de toute la société ou des autres restaurants. */
const TOUTE_LA_SOCIETE: Record<string, string> = {
  "compliance/compliance-postings.ts listPostings":
    "effectif de la société, tous restaurants compris (affichages obligatoires)",
  "marketing/monthly-report.ts marketingMonthlyReport": "nombre de restaurants qui partagent les fiches clients",
  "marketing/social-engagement.ts copyTargets": "la liste des autres restaurants",
  "steering/reporting-entrees.ts loadOperatingInputs": "société de chaque restaurant",
  "team/payroll-cost-lectures.ts lireCoutPaie": "société de chaque restaurant",
  "team/payroll-cost.ts payrollCostInputs": "société de chaque restaurant",
  "team/payroll-lectures.ts lireMoisDePaie": "autres restaurants de la même société (heures d'un salarié partagé)",
  "team/planning-semaine.ts getWeek": "salariés des autres restaurants que l'on peut prêter",
  "team/planning-semaine.ts fullWeek": "salariés des autres restaurants que l'on peut prêter",
  "team/planning-validation.ts weekPerformance": "salariés des autres restaurants que l'on peut prêter",
  "team/planning-semaine-lectures.ts lireSemaine":
    "services de toute l'équipe au bord de la semaine (repos entre deux restaurants), triés ensuite par salarié",
  "team/planning-notices.ts loadWeek":
    "absences de toute l'équipe, un salarié prêté compris ; seules celles des présents sont lues",
};
/** Celles-ci doivent changer : sinon l'autre restaurant n'est pas vu, et l'essai ne prouverait rien. */
const TEMOINS = [
  "compliance/compliance-postings.ts listPostings",
  "marketing/social-engagement.ts copyTargets",
  "team/planning-semaine.ts getWeek",
];
/** Ce qu'un restaurant vide sait exprès de ses voisins. */
const VUES_DU_VIDE: Record<string, string> = {
  "account/establishment-deletion.ts previewEstablishmentDeletion": "dernier restaurant de la société ou non",
  "account/reprise-reglages.ts sourcesReprise": "restaurants dont on peut reprendre les réglages",
  "compliance/compliance-postings.ts listPostings": "effectif de la société",
  "marketing/marketing.ts segmentCounts": "un client venu seulement chez le voisin n'est pas à démarcher ici",
  "marketing/monthly-report.ts marketingMonthlyReport": "nombre de restaurants qui partagent les fiches clients",
  "marketing/social-engagement.ts copyTargets": "la liste des autres restaurants",
  "purchasing/order-catalog.ts orderingCatalog": "photo d'un produit, commun à la société",
  "purchasing/price-requests.ts priceRequestCatalog": "photo d'un produit, commun à la société",
  "team/payroll-lectures.ts lireMoisDePaie": "autres restaurants de la même société",
  "team/planning-notices.ts loadWeek": "absences de toute l'équipe, triées ensuite par salarié",
  "team/planning-semaine-lectures.ts lireSemaine": "services au bord de la semaine, triés ensuite par salarié",
  "team/planning-semaine.ts fullWeek": "salariés que l'on peut prêter",
  "team/planning-semaine.ts getWeek": "salariés que l'on peut prêter",
  "team/planning-validation.ts weekPerformance": "salariés que l'on peut prêter",
  "team/team-development.ts reviewBoard": "entretiens annuels : choix de toute la société",
};
let lieu: Lieu & { est: typeof schema.establishments.$inferSelect }, vides: string[];

beforeAll(async () => {
  await resetTestDatabase();
  const A = await makeTenant("Second");
  const jour = todayParis();
  await db.update(schema.organizations).set({ isDemo: true }).where(eq(schema.organizations.id, A.org.id));
  await populateDemoOrganization(A.ctx, jour, () => {});
  const E = schema.establishments;
  const [est] = await db.select().from(E).where(eq(E.organizationId, A.org.id)).orderBy(E.createdAt, E.name).limit(1);
  vides = await remplirRestaurant(pool, A.org.id, est!.id, jour);
  lieu = {
    ctx: A.ctx,
    est: est!,
    jour,
    maintenant: new Date(),
    fiches: await fichesDuRestaurant(pool, A.org.id, est!.id),
  };
}, 120_000);
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

it("un second restaurant ne change aucune lecture du premier (C12-369)", async () => {
  // Aucun service extérieur : les réponses ne dépendent que de la base.
  vi.stubGlobal("fetch", () => Promise.reject(new Error("réseau coupé")));
  // Autre accès à la même base que `db` : les lectures gardées en mémoire sont contournées.
  const dbx = drizzle(pool, { schema }) as unknown as DB;
  const lectures = lecturesDunRestaurant();
  const avant = await toutLire(dbx, lieu, lectures);
  const rates = await copierRestaurant(pool, lieu.est.id);
  const differentes = await changees(dbx, lieu, lectures, avant);

  expect(differentes.filter((k) => !(k in TOUTE_LA_SOCIETE))).toEqual([]);
  expect(differentes).toEqual(expect.arrayContaining(TEMOINS));
  // L'essai garde sa portée : presque toutes les tables remplies et copiées, la plupart des lectures avec une réponse.
  expect(vides).toEqual([]);
  expect(rates).toEqual([]);
  // Une lecture arrêtée par une fiche mal remplie ne vérifierait rien non plus.
  expect([...avant].filter(([, v]) => /^refus : (Failed query|Invalid |Cannot |.* is not )/.test(v))).toEqual([]);
  expect(avant.size).toBeGreaterThan(650);
  expect([...avant.values()].filter((v) => !/^(\[\]|\{\}|null|rien|0|false|refus.*)$/.test(v)).length).toBeGreaterThan(
    450,
  );
}, 180_000);

it("un restaurant vide ne voit rien des restaurants pleins d'à côté", async () => {
  vi.stubGlobal("fetch", () => Promise.reject(new Error("réseau coupé")));
  const dbx = drizzle(pool, { schema }) as unknown as DB;
  const E = schema.establishments;
  const voisins = await db.select().from(E).where(eq(E.organizationId, lieu.ctx.organizationId));
  const { id } = await createEstablishment(lieu.ctx, { companyId: lieu.est.companyId, name: "Vide" });
  const { contractId: _contrat, ...fiches } = await fichesDuRestaurant(pool, lieu.ctx.organizationId, id);
  const vide = { ...lieu, est: (await db.select().from(E).where(eq(E.id, id)))[0]!, fiches };
  // L'adresse d'envoi des tarifs est tirée au hasard quand le restaurant n'en a pas.
  const lectures = lecturesDunRestaurant().filter((l) => l.nom !== "createEstablishmentPriceListInbox");
  const entoure = await toutLire(dbx, vide, lectures);
  for (const v of voisins) await retirerRestaurant(pool, v.id);
  const seul = await changees(dbx, vide, lectures, entoure);
  expect(seul.filter((k) => !(k in VUES_DU_VIDE))).toEqual([]);
  expect(seul).toEqual(expect.arrayContaining(TEMOINS));
}, 180_000);

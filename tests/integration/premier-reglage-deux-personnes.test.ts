import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveFamily, saveServicePeriod, setFamilyRule } from "@/lib/services/finance/sales-settings";
import { addRule } from "@/lib/services/finance/bank";
import { saveMetaConnection } from "@/lib/services/marketing/social-connexion";
import { setAllergenPage } from "@/lib/services/haccp/allergen-matrix";
import { saveProgram } from "@/lib/services/marketing/loyalty";
import { saveReplyTexts, saveReputationPolicy } from "@/lib/services/marketing/reputation-policy";
import { savePurchaseControl } from "@/lib/services/purchasing/purchase-settings";
import { saveDpaeLogin } from "@/lib/services/team/dpae-login";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Un réglage jamais enregistré n'a pas encore de ligne à verrouiller. Deux personnes qui l'enregistrent au même instant
 * voulaient toutes deux la créer : la base refusait la seconde, qui voyait une erreur technique (C12-129).
 */
let ctx: AccessContext;
let compagnie: string;
let famille: string;
const nouvelEtablissement = async (n: string) => (await createEstablishment(ctx, { companyId: compagnie, name: n })).id;

beforeAll(async () => {
  await resetTestDatabase();
  ({ ctx } = await makeTenant("Reglages"));
  compagnie = (await createCompany(ctx, { legalName: "Réglages fictifs" })).id;
  await saveFamily(ctx, { name: "Boissons" });
  const [f] = await db
    .select({ id: schema.salesFamilies.id })
    .from(schema.salesFamilies)
    .where(eq(schema.salesFamilies.organizationId, ctx.organizationId));
  famille = f!.id;
});
afterAll(() => pool.end());

const GESTES: [string, (n: number) => Promise<(qui: number) => Promise<unknown>>][] = [
  [
    "famille d'une catégorie de vente",
    async (n) => () => setFamilyRule(ctx, { kind: "category", label: `Bières ${n}`, familyId: famille }),
  ],
  [
    "règle de classement de la banque",
    async (n) => () => addRule(ctx, { keyword: `METRO ${n}`, direction: "out", category: "fournisseurs" }),
  ],
  [
    "page publique des allergènes",
    async (n) => {
      const e = await nouvelEtablissement(`Allergènes ${n}`);
      return () => setAllergenPage(ctx, e, "activer");
    },
  ],
  [
    "programme de fidélité",
    async (n) => {
      const e = await nouvelEtablissement(`Fidélité ${n}`);
      return (qui) =>
        saveProgram(ctx, {
          establishmentId: e,
          active: true,
          visitsPerReward: 5 + qui,
          rewardLabel: "Dessert offert",
          startsOn: "2026-12-01",
        });
    },
  ],
  [
    "règles des avis",
    async (n) => {
      const e = await nouvelEtablissement(`Avis ${n}`);
      return () => saveReputationPolicy(ctx, { establishmentId: e, levels: {} } as never);
    },
  ],
  [
    "textes des réponses aux avis",
    async (n) => {
      const e = await nouvelEtablissement(`Textes ${n}`);
      return (qui) => saveReplyTexts(ctx, e, { 5: `Merci beaucoup de votre visite ${qui}.` } as never);
    },
  ],
  [
    "contrôle des achats",
    async (n) => {
      const e = await nouvelEtablissement(`Achats ${n}`);
      return (qui) => savePurchaseControl(ctx, { establishmentId: e, riseThresholdPct: String(5 + qui) });
    },
  ],
  [
    "page Facebook",
    async (n) => {
      const e = await nouvelEtablissement(`Facebook ${n}`);
      const page = { status: 200, text: async () => JSON.stringify({ id: "111111", name: "Page fictive" }) };
      return (qui) =>
        saveMetaConnection(ctx, e, `EAAfictif${qui}0123456789abcdef0123456789`, "111111", db, async () => page);
    },
  ],
  [
    "accès URSSAF",
    async (n) => {
      const e = await nouvelEtablissement(`Dpae ${n}`);
      return () =>
        saveDpaeLogin(ctx, e, {
          siret: "12345678900007",
          nom: "Fictif",
          prenom: "Sam",
          password: "motdepasse-fictif",
          mode: "essai",
        });
    },
  ],
];

describe("premier enregistrement d'un réglage par deux personnes au même instant", () => {
  it.each(GESTES)("%s : les deux enregistrent, sans erreur", async (_, preparer) => {
    const refus: unknown[] = [];
    for (let n = 0; n < 5; n++) {
      const geste = await preparer(n);
      for (const r of await Promise.allSettled([geste(0), geste(1)])) if (r.status === "rejected") refus.push(r.reason);
    }
    expect(refus.map((e) => (e as { cause?: Error }).cause?.message ?? (e as Error).message)).toEqual([]);
  });

  it("deux services du même nom : un seul est créé, la seconde personne lit pourquoi", async () => {
    const e = await nouvelEtablissement("Services");
    const r = await Promise.allSettled(
      [0, 1].map(() => saveServicePeriod(ctx, e, { name: "Brunch", start: "10:00", end: "15:00" })),
    );
    const refus = r.filter((x) => x.status === "rejected").map((x) => (x.reason as Error).message);
    expect(refus.length).toBeLessThanOrEqual(1);
    for (const m of refus) expect(m).not.toMatch(/Failed query|duplicate key/);
    const P = schema.salesServicePeriods;
    expect(
      await db
        .select({ id: P.id })
        .from(P)
        .where(and(eq(P.establishmentId, e), eq(P.name, "Brunch"))),
    ).toHaveLength(1);
  });
});

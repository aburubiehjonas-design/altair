/**
 * « Mise en place » de l'accueil (audit « nouveau membre autonome », 21/12/2026) : lit ce qui est déjà enregistré dans le
 * premier établissement du compte, module par module, seulement là où la personne peut paramétrer. Lecture seule : chaque
 * étape se coche d'après les enregistrements eux-mêmes. Une source illisible est sautée sans bloquer l'accueil.
 */
import { dansLeDelai } from "@/lib/delai";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import { assertPermission, estRefusDeDroit, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import type { PackCode } from "@/lib/modules/packs";
import { logged } from "@/lib/fallback";
import { requireEstablishment } from "@/lib/services/core/scope";
import { listEstablishments } from "@/lib/services/account/structure";
import { sourcesReprise } from "@/lib/services/account/reprise-reglages";
import { haccpStarterFacts } from "@/lib/services/haccp/haccp-starter";
import { getHaccpDaySettings } from "@/lib/services/haccp/haccp-now";
import { getEmployer } from "@/lib/services/team/hr-documents";
import { contractMentionsMissing } from "@/lib/team/documents";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { supplierReferenceCounts } from "@/lib/services/purchasing/supplier-directory";
import { orderCounts } from "@/lib/services/purchasing/orders-lecture";
import { setupSteps, type SetupFacts, type SetupStep } from "@/lib/home/setup";

async function safe<T>(label: string, fn: () => Promise<T>): Promise<T | null> {
  try {
    return await dansLeDelai(fn());
  } catch (e) {
    if (estRefusDeDroit(e)) return null;
    console.error(`[accueil-mise-en-place] ${label}`, e);
    return null;
  }
}

/** Salariés non archivés, horaires types et shifts posés dans l'établissement (comptes seulement). */
async function teamCounts(ctx: AccessContext, establishmentId: string, dbx: DB) {
  await requireEstablishment(ctx, establishmentId, dbx);
  const org = ctx.organizationId;
  const n = sql<number>`count(*)::int`;
  const EM = schema.employees,
    ST = schema.shiftTemplates,
    SH = schema.shifts;
  const [[e], [t], s] = await Promise.all([
    dbx
      .select({ n })
      .from(EM)
      .where(and(eq(EM.organizationId, org), eq(EM.establishmentId, establishmentId), isNull(EM.archivedAt))),
    dbx
      .select({ n })
      .from(ST)
      .where(and(eq(ST.organizationId, org), eq(ST.establishmentId, establishmentId))),
    // Un seul shift suffit : on s'arrête au premier.
    dbx
      .select({ id: SH.id })
      .from(SH)
      .where(and(eq(SH.organizationId, org), eq(SH.establishmentId, establishmentId)))
      .limit(1),
  ]);
  return { employees: Number(e?.n ?? 0), shiftTemplates: Number(t?.n ?? 0), shifts: s.length };
}

/**
 * Produits avec un prix catalogue (saisi à la main sur la fiche produit, sans mercuriale) : ils se commandent déjà, donc
 * l'étape « prix » est faite (avant, seule une mercuriale importée la cochait).
 */
export async function catalogPricedCount(ctx: AccessContext, dbx: DB = defaultDb): Promise<number> {
  assertPermission(ctx, "purchases.view");
  const I = schema.purchaseItems;
  const [r] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(I)
    .where(and(eq(I.organizationId, ctx.organizationId), isNull(I.archivedAt), isNotNull(I.catalogPriceHt)));
  return Number(r?.n ?? 0);
}

/** Jours de repos réglés, ou « tous les jours » / « selon le planning » enregistré exprès : le journal le dit (C07-307). */
async function joursRegles(ctx: AccessContext, establishmentId: string, dbx: DB): Promise<boolean> {
  const { closedWeekdays } = await getHaccpDaySettings(ctx, establishmentId, dbx);
  if (closedWeekdays) return true;
  const A = schema.auditLog;
  const [r] = await dbx
    .select({ id: A.id })
    .from(A)
    .where(
      and(
        eq(A.organizationId, ctx.organizationId),
        eq(A.entityType, "haccp_day_settings"),
        eq(A.entityId, establishmentId),
        eq(A.action, "haccp_day_settings.closed_days"),
      ),
    )
    .limit(1);
  return !!r;
}

export type HomeSetup = {
  establishmentId: string;
  establishmentName: string;
  multi: boolean;
  steps: SetupStep[];
  reprise: boolean;
};

export async function homeSetup(
  ctx: AccessContext,
  packs: readonly PackCode[],
  dbx: DB = defaultDb,
  /** Restaurant choisi dans l'en-tête : un deuxième restaurant a aussi sa mise en place. Le premier du compte sinon. */
  chosen: string | null = null,
): Promise<HomeSetup | null> {
  const ests = await listEstablishments(ctx, dbx);
  const first = (ests.find((r) => r.e.id === chosen) ?? ests[0])?.e;
  if (!first) return null;
  const id = first.id;
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(ctx, p);
  const [haccp, rh, achats, jours] = await Promise.all([
    packs.includes("haccp") && can("haccp.manage")
      ? safe("haccp", () => haccpStarterFacts(ctx, id, dbx))
      : Promise.resolve(null),
    packs.includes("rh") && can("team.manage")
      ? safe("rh", async () => {
          const [counts, employer] = await Promise.all([
            teamCounts(ctx, id, dbx),
            can("structure.manage")
              ? getEmployer(ctx, id, dbx)
                  .then((x) => contractMentionsMissing(x.employer))
                  .catch(logged("accueil-mise-en-place employeur", null))
              : Promise.resolve(null),
          ]);
          return { ...counts, employerMissing: employer };
        })
      : Promise.resolve(null),
    // Le comptable gère les factures d'achat mais ne tient pas les produits : passer commande n'est pas sa tâche.
    packs.includes("achats") && can("purchases.manage") && can("stock.manage")
      ? safe("achats", async () => {
          const [sups, refs, counts, priced] = await Promise.all([
            listSuppliers(ctx, {}, dbx),
            supplierReferenceCounts(ctx, dbx),
            orderCounts(ctx, [id], dbx),
            catalogPricedCount(ctx, dbx),
          ]);
          return {
            suppliers: sups.length,
            prices: [...refs.values()].reduce((a, r) => a + r.refs, 0) + priced,
            ordersSent: counts.sent + counts.confirmed + counts.received,
          };
        })
      : Promise.resolve(null),
    can("haccp.manage") ? safe("jours", () => joursRegles(ctx, id, dbx)) : Promise.resolve(null),
  ]);
  const facts: SetupFacts = { haccp, rh, achats, joursRegles: jours };
  // C07-227 : un deuxième restaurant peut reprendre les réglages du premier au lieu de tout ressaisir.
  const sources =
    ests.length > 1 && can("structure.manage")
      ? await safe("reprise", () => sourcesReprise(ctx, id, packs, dbx))
      : null;
  return {
    establishmentId: id,
    establishmentName: first.name,
    multi: ests.length > 1,
    // Une étape dont la page est refusée à ce compte n'est pas sa tâche (C08-226).
    reprise: !!sources?.length,
    steps: setupSteps(packs, facts, id).filter((x) => lienOuvrable(ctx, x.href) === x.href),
  };
}

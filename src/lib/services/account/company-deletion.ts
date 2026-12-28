/**
 * Suppression définitive d'une société (Administration, propriétaire avec accès complet ou super-administrateur de la plateforme), v0.122, ADR-133.
 *
 * - Efface la société, ses participations (holding / filiales) et TOUS ses établissements avec toutes leurs données,
 *   dans UNE transaction. Le parcours est celui de la suppression d'un établissement (establishment-deletion.ts) :
 *   il part de la société et traite tous ses établissements comme un seul périmètre (aucune duplication).
 * - Refusée si c'est la dernière société de l'organisation, ou si elle porte tous les établissements : ALTAIR a besoin
 *   d'au moins une société et d'un établissement (l'inscription crée les deux ; un établissement ne change pas de société).
 * - Confirmation forte : le nom exact de la société doit être retapé.
 * - Pennylane, banque, comptabilité, documents : rattachés aux établissements, effacés avec eux (les jetons chiffrés des
 *   connexions disparaissent avec leurs lignes). Aucun fichier sur le disque (tout est en base).
 * - Le journal d'audit n'est jamais effacé : une ligne « establishment.delete » par établissement et une « company.delete ».
 */
import { rangerParNom } from "@/lib/format/ordre";
import { memeNom } from "@/lib/platform/texte";
import { and, asc, eq, inArray, ne, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import {
  dropWaitingMails,
  membersOf,
  stillExpected,
  tellMembersGone,
  type NotTold,
} from "@/lib/services/account/establishment-deletion-suites";
import { noticeOwners } from "@/lib/services/account/owner-notices";
import { assertNoSubscription, refreshAfterDeletion, subscriptionBlock } from "@/lib/services/billing/accounts";
import { writeAudit } from "@/lib/services/core/audit";
import { archiveHaccpBeforePurge } from "@/lib/services/haccp/haccp-archive";
import { assertRecentExport } from "@/lib/services/account/export-archive-gate";
import { assertCanDeleteStructure } from "@/lib/services/account/structure-deletion-rights";
import {
  INTERNAL,
  closeEmptyGroupAccess,
  previewScope,
  purgeScope,
  summarize,
  type Conn,
  type DeletionGroup,
  type PurgeRoot,
} from "@/lib/services/account/establishment-deletion";
import { DomainError, type DomainErrorOptions } from "@/lib/errors";

export class CompanyDeletionError extends DomainError {
  constructor(message: string, options?: DomainErrorOptions) {
    super(message, options);
    this.name = "CompanyDeletionError";
  }
}

/** Pour la société, le nombre d'établissements effacés fait partie du résumé (groupe « Sociétés et participations »). */
const COMPANY_INTERNAL = new Set([...INTERNAL].filter((t) => t !== "establishments"));

/** Avertissement (plus un refus depuis la v0.156) : après la suppression, le compte n'a plus aucun établissement. */
export const LAST_COMPANY_MESSAGE =
  "C'est la dernière société de votre compte, ou elle porte tous vos établissements : après la suppression, votre compte n'aura plus aucun établissement. " +
  "Vos accès et vos membres restent ; vous pourrez recréer une société et un établissement depuis l'administration.";

export interface CompanyDeletionPreview {
  company: { id: string; legalName: string; siren: string | null };
  establishments: { id: string; name: string }[];
  holdings: { direction: "détient" | "détenue par"; otherName: string; pct: string }[];
  isLast: boolean;
  blockers: string[];
  /** Abonnement en cours d'un de ses restaurants. */
  subscription: string | null;
  groups: DeletionGroup[];
  total: number;
  accessesRemoved: number;
  /** Membres limités à certains établissements, qui n'auront plus accès à aucun établissement (leur compte reste). */
  membersLosingAllAccess: number;
  /** Clients attendus et livraisons commandées : la suppression ne les prévient pas (C16-329). */
  notTold: NotTold;
}

async function guard(ctx: AccessContext, companyId: string, dbx: Conn) {
  // Propriétaire avec accès complet, ou super-administrateur de la plateforme (dans cette organisation seulement).
  await assertCanDeleteStructure(ctx, dbx as DB);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(companyId))
    throw new PermissionDeniedError("structure.manage");
  const [company] = await dbx
    .select()
    .from(schema.companies)
    .where(and(eq(schema.companies.id, companyId), eq(schema.companies.organizationId, ctx.organizationId)));
  if (!company) throw new PermissionDeniedError("structure.manage");
  const establishments = await dbx
    .select({ id: schema.establishments.id, name: schema.establishments.name, city: schema.establishments.city })
    .from(schema.establishments)
    .where(
      and(
        eq(schema.establishments.companyId, company.id),
        eq(schema.establishments.organizationId, ctx.organizationId),
      ),
    )
    .orderBy(asc(schema.establishments.name))
    .then((l) => rangerParNom(l, (x) => x.name));
  const [otherCompanies] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.companies)
    .where(and(eq(schema.companies.organizationId, ctx.organizationId), ne(schema.companies.id, company.id)));
  const [otherEsts] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.establishments)
    .where(
      and(
        eq(schema.establishments.organizationId, ctx.organizationId),
        ne(schema.establishments.companyId, company.id),
      ),
    );
  const isLast = (otherCompanies?.n ?? 0) === 0 || (otherEsts?.n ?? 0) === 0;
  return { company, establishments, isLast };
}

const root = (ctx: AccessContext, companyId: string): PurgeRoot => ({
  table: "companies",
  id: companyId,
  organizationId: ctx.organizationId,
});

async function holdingsOf(ctx: AccessContext, companyId: string, dbx: Conn) {
  const rows = await dbx
    .select({ h: schema.companyHoldings, parent: schema.companies.legalName })
    .from(schema.companyHoldings)
    .innerJoin(schema.companies, eq(schema.companies.id, schema.companyHoldings.parentCompanyId))
    .where(
      and(
        eq(schema.companyHoldings.organizationId, ctx.organizationId),
        or(eq(schema.companyHoldings.parentCompanyId, companyId), eq(schema.companyHoldings.childCompanyId, companyId)),
      ),
    );
  const childIds = rows.map((r) => r.h.childCompanyId);
  const names = new Map(
    (childIds.length
      ? await dbx
          .select({ id: schema.companies.id, n: schema.companies.legalName })
          .from(schema.companies)
          .where(and(eq(schema.companies.organizationId, ctx.organizationId), inArray(schema.companies.id, childIds)))
      : []
    ).map((c) => [c.id, c.n]),
  );
  const pct = (v: string) => v.replace(/\.?0+$/, "").replace(".", ",");
  return rows.map(({ h, parent }) =>
    h.parentCompanyId === companyId
      ? { direction: "détient" as const, otherName: names.get(h.childCompanyId) ?? "—", pct: pct(h.ownershipPct) }
      : { direction: "détenue par" as const, otherName: parent, pct: pct(h.ownershipPct) },
  );
}

/** Membres limités dont tous les accès sont dans le périmètre : ils n'auront plus accès à aucun établissement. */
async function membersLosingAllAccess(ctx: AccessContext, estIds: string[], dbx: Conn) {
  if (!estIds.length) return 0;
  const rows = (
    await dbx.execute(sql`
    SELECT count(*)::int AS n FROM memberships m
    WHERE m.organization_id = ${ctx.organizationId} AND m.all_establishments = false
      AND EXISTS (SELECT 1 FROM membership_establishments me WHERE me.membership_id = m.id AND me.establishment_id IN (${sql.join(
        estIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )}))
      AND NOT EXISTS (SELECT 1 FROM membership_establishments me WHERE me.membership_id = m.id AND me.establishment_id NOT IN (${sql.join(
        estIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )}))`)
  ).rows as { n: number }[];
  return Number(rows[0]?.n ?? 0);
}

/** Ce qui sera effacé (aucune modification). */
export async function previewCompanyDeletion(
  ctx: AccessContext,
  companyId: string,
  dbx: DB = defaultDb,
): Promise<CompanyDeletionPreview> {
  const { company, establishments, isLast } = await guard(ctx, companyId, dbx);
  const ids = establishments.map((e) => e.id);
  const p = await previewScope(dbx, root(ctx, company.id), ids, COMPANY_INTERNAL);
  return {
    company: { id: company.id, legalName: company.legalName, siren: company.siren },
    establishments: establishments.map(({ id, name }) => ({ id, name })),
    holdings: await holdingsOf(ctx, company.id, dbx),
    isLast,
    blockers: p.blockers,
    subscription: ids.length ? await subscriptionBlock(dbx, ctx.organizationId, ids) : null,
    groups: p.groups,
    total: p.total,
    accessesRemoved: p.accessesRemoved,
    membersLosingAllAccess: await membersLosingAllAccess(ctx, ids, dbx),
    notTold: await stillExpected(dbx, ctx.organizationId, ids),
  };
}

/** Efface la société, ses participations, ses établissements et tout ce qui en dépend, dans une seule transaction. */
export async function deleteCompany(
  ctx: AccessContext,
  input: { companyId: string; confirmName: string },
  dbx: DB = defaultDb,
) {
  const done = await dbx.transaction(async (tx) => {
    const first = await guard(ctx, input.companyId, tx);
    const legalName = first.company.legalName;
    if (!memeNom(input.confirmName, legalName))
      throw new CompanyDeletionError(`Pour confirmer, retapez exactement le nom de la société : « ${legalName} ».`);
    await assertRecentExport(ctx.organizationId, tx); // REG-013 : archive téléchargée avant tout effacement
    // Verrou : deux suppressions de la même organisation passent l'une après l'autre.
    // La ligne de la société est aussi verrouillée (FOR UPDATE) : la création d'un établissement prend un verrou
    // FOR KEY SHARE sur la société (contrôle de clé étrangère), elle attend donc la fin de la suppression puis échoue.
    // Un établissement validé avant ce verrou est vu par la relecture ci-dessous (READ COMMITTED : nouvel instantané).
    await tx.execute(sql`SELECT id FROM organizations WHERE id = ${ctx.organizationId} FOR NO KEY UPDATE`);
    await tx.execute(
      sql`SELECT id FROM companies WHERE id = ${first.company.id} AND organization_id = ${ctx.organizationId} FOR UPDATE`,
    );
    // Relecture après verrou : la dernière société peut être supprimée (v0.156), le compte reste alors sans établissement.
    const { company, establishments } = await guard(ctx, input.companyId, tx);
    const ids = establishments.map((e) => e.id);
    // Comme pour un restaurant seul : sinon l'abonnement continuait d'être facturé pour un restaurant effacé (C07-116).
    if (ids.length) await assertNoSubscription(tx, ctx.organizationId, (m) => new CompanyDeletionError(m), ids);
    const holdings = await holdingsOf(ctx, company.id, tx);
    // HX-22 : registres HACCP des établissements figés en PDF (lecture seule) avant l'effacement.
    await archiveHaccpBeforePurge(tx as unknown as DB, ctx, ids);
    const lost = await membersOf(tx, ctx, ids);
    await dropWaitingMails(tx, ctx.organizationId, ids);
    const { counts, blockers } = await purgeScope(tx, root(ctx, company.id), ids);
    if (blockers.length)
      throw new CompanyDeletionError(
        `Suppression impossible : des données d'un établissement d'une autre société en dépendent (${blockers.join(", ")}). Rien n'a été effacé.`,
      );
    const [still] = await tx
      .select({ id: schema.companies.id })
      .from(schema.companies)
      .where(and(eq(schema.companies.id, company.id), eq(schema.companies.organizationId, ctx.organizationId)));
    const leftEsts = ids.length
      ? await tx
          .select({ id: schema.establishments.id })
          .from(schema.establishments)
          .where(inArray(schema.establishments.id, ids))
      : [];
    if (still || leftEsts.length) throw new CompanyDeletionError("Suppression incomplète : rien n'a été effacé.");
    await closeEmptyGroupAccess(tx, ctx);
    const s = summarize(counts, COMPANY_INTERNAL);
    for (const e of establishments) {
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "establishment.delete",
        entityType: "establishment",
        entityId: e.id,
        before: { name: e.name, companyId: company.id, city: e.city },
        after: { via: "company.delete", companyId: company.id },
      });
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "company.delete",
      entityType: "company",
      entityId: company.id,
      before: {
        legalName,
        siren: company.siren,
        isHolding: company.isHolding,
        establishments: establishments.map((e) => e.name),
        holdings,
      },
      after: {
        total: s.total,
        accessesRemoved: s.accessesRemoved,
        counts: Object.fromEntries([...counts].filter(([, n]) => n > 0)),
      },
    });
    await noticeOwners(tx, ctx.organizationId, {
      kind: "societe_supprimee",
      title: `Société supprimée : ${legalName}`,
      body: `${establishments.length ? `Restaurants effacés avec elle : ${establishments.map((e) => e.name).join(", ")}. ` : ""}Si ce n'était pas voulu, changez votre mot de passe et prévenez l'équipe ALTAIR.`,
      href: "/administration",
    });
    await tellMembersGone(tx, ctx.organizationId, lost);
    return { legalName, establishments: establishments.length, ...s };
  });
  await refreshAfterDeletion(ctx.organizationId, undefined, dbx);
  return done;
}

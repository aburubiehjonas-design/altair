/**
 * Accès contrôleur HACCP (v0.263, demande du porteur) : un lien temporaire, en lecture seule, limité au HACCP d'un
 * établissement et à une période. Le contrôleur (DDPP, services vétérinaires, auditeur) n'a pas de compte.
 *
 * Règles :
 * - Créer, lister, couper : haccp.manage, filtrage organization_id, requireEstablishment, writeAudit pour chaque écriture.
 * - Même mécanique que le lien du module Conformité (table inspection_shares, scope « haccp ») : jeton de 32 octets dont
 *   seule l'empreinte est en base, transmis dans le fragment de l'adresse (#jeton=…), jamais dans une URL envoyée au serveur ;
 *   durée courte (1 h à 3 jours) ; révocable ; chaque consultation est enregistrée et visible par l'établissement.
 * - Ce que voit le contrôleur : la synthèse HACCP de la période (nombre d'enregistrements, non-conformités, actions
 *   correctives), le dossier HACCP scellé en PDF et le plan de maîtrise sanitaire (v0.390). Rien d'autre : ni planning, ni paie, ni fiche salarié, ni photo ou
 *   signature du personnel (le dossier HACCP n'en contient pas ; seul le nom de la personne qui a fait le relevé y figure,
 *   comme l'exige la traçabilité).
 * - Le lien agit avec les droits de son auteur au moment de la consultation : un auteur retiré ou privé du HACCP rend le lien inopérant.
 */
import { randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { hashToken } from "@/lib/services/core/auth";
import { loadAccessContext, loadAccessContexts } from "@/lib/services/core/access";
import {
  MAX_ACTIVE_SHARES,
  SHARE_DURATIONS,
  ShareUnavailableError,
  shareState,
} from "@/lib/services/compliance/compliance-share";
import { dossierPeriodError } from "@/lib/services/haccp/haccp-dossier";
import { sealedHaccpDossier, sealedHaccpPms } from "@/lib/services/haccp/haccp-seal";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { haccpPeriodSummary } from "@/lib/services/haccp/haccp-period-summary";

const S = schema.inspectionShares;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Organisme noté sur le lien : l'hygiène alimentaire relève de la DDPP (le destinataire exact va dans « Pour »). */
const HACCP_INSPECTOR = "ddpp";

export type HaccpShareInput = {
  establishmentId: string;
  from: string;
  to: string;
  hours: number;
  label?: string | null;
  authorName: string;
};

/** Crée un accès contrôleur HACCP et renvoie le jeton en clair, une seule fois (il n'est pas conservé). */
export async function createHaccpShare(
  ctx: AccessContext,
  input: HaccpShareInput,
  today: string,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.manage");
  if (!(SHARE_DURATIONS as readonly number[]).includes(input.hours))
    throw new HaccpError("Durée de validité invalide.");
  if (!DAY_RE.test(input.from) || !DAY_RE.test(input.to)) throw new HaccpError("Période invalide.");
  if (input.to > today) throw new HaccpError("La période ne peut pas finir après aujourd'hui.");
  const err = dossierPeriodError({ from: input.from, to: input.to });
  if (err) throw new HaccpError(err);
  const est = await requireEstablishment(ctx, input.establishmentId, dbx);
  const label = input.label?.trim() ? input.label.trim().slice(0, 120) : null;
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + input.hours * 3_600_000);
  return dbx.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`inspection_share:${est.id}`}))`);
    const [{ n } = { n: 0 }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(S)
      .where(
        and(
          eq(S.organizationId, ctx.organizationId),
          eq(S.establishmentId, est.id),
          // C01-315 : les liens RH, Conformité ou Administratif, invisibles ici, ne bloquent pas celui du HACCP.
          eq(S.scope, "haccp"),
          isNull(S.revokedAt),
          gt(S.expiresAt, now),
        ),
      );
    if (n >= MAX_ACTIVE_SHARES)
      throw new HaccpError(`${MAX_ACTIVE_SHARES} accès actifs au plus : coupez un accès avant d'en créer un autre.`);
    const [row] = await tx
      .insert(S)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: est.id,
        inspectorCode: HACCP_INSPECTOR,
        tokenHash: hashToken(token),
        label,
        createdBy: ctx.userId,
        createdByName: (input.authorName || "Responsable").slice(0, 120),
        expiresAt,
        scope: "haccp",
        periodFrom: input.from,
        periodTo: input.to,
      })
      .returning({ id: S.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "haccp.share_create",
      entityType: "inspection_share",
      entityId: row!.id,
      after: {
        establishmentId: est.id,
        scope: "haccp",
        from: input.from,
        to: input.to,
        hours: input.hours,
        label,
        expiresAt: expiresAt.toISOString(),
      },
    });
    return { id: row!.id, token, expiresAt };
  });
}

/** Le lien agit avec les droits de son auteur : parti, ou privé du HACCP de ce restaurant, il ne s'ouvre plus. */
const auteurValable = (author: AccessContext | null | undefined, establishmentId: string): author is AccessContext =>
  !!author &&
  hasPermission(author, "haccp.view") &&
  (!author.establishmentIds || author.establishmentIds.includes(establishmentId));

/** Accès contrôleur HACCP d'un établissement (les plus récents d'abord), sans jeton. */
export async function listHaccpShares(
  ctx: AccessContext,
  establishmentId: string,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx
    .select({
      id: S.id,
      label: S.label,
      createdBy: S.createdBy,
      createdByName: S.createdByName,
      createdAt: S.createdAt,
      expiresAt: S.expiresAt,
      revokedAt: S.revokedAt,
      accessCount: S.accessCount,
      lastAccessAt: S.lastAccessAt,
      periodFrom: S.periodFrom,
      periodTo: S.periodTo,
    })
    .from(S)
    .where(and(eq(S.organizationId, ctx.organizationId), eq(S.establishmentId, est.id), eq(S.scope, "haccp")))
    .orderBy(desc(S.createdAt))
    .limit(30);
  const actifs = rows.filter((r) => shareState(r, now) === "actif").flatMap((r) => (r.createdBy ? [r.createdBy] : []));
  const authors = await loadAccessContexts([...new Set(actifs)], ctx.organizationId, dbx);
  return rows.map(({ createdBy, ...r }) => {
    const state = shareState(r, now);
    // C01-314 : « Actif » en vert, alors que le contrôleur lisait « Ce lien n'est plus valable ».
    const mort = state === "actif" && !auteurValable(createdBy ? authors.get(createdBy) : null, est.id);
    return { ...r, state: mort ? ("sans_auteur" as const) : state };
  });
}

/** Coupe un accès contrôleur HACCP (il reste dans la liste, marqué « Coupé »). */
export async function revokeHaccpShare(
  ctx: AccessContext,
  establishmentId: string,
  shareId: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  if (!/^[0-9a-f-]{36}$/i.test(shareId)) throw new HaccpError("Accès introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(S)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(S.id, shareId),
          eq(S.organizationId, ctx.organizationId),
          eq(S.establishmentId, est.id),
          eq(S.scope, "haccp"),
          isNull(S.revokedAt),
        ),
      )
      .returning({ id: S.id });
    if (!row) throw new HaccpError("Accès introuvable ou déjà coupé.", { code: "introuvable" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "haccp.share_revoke",
      entityType: "inspection_share",
      entityId: row.id,
      after: { establishmentId: est.id },
    });
  });
}

/** Portée d'un jeton (« haccp », « conformite ») sans rien révéler : null si le jeton n'existe pas. */
export async function shareScopeOf(token: string, dbx: DB = defaultDb): Promise<string | null> {
  if (!TOKEN_RE.test(token)) return null;
  const [r] = await dbx
    .select({ scope: S.scope })
    .from(S)
    .where(eq(S.tokenHash, hashToken(token)));
  return r?.scope ?? null;
}

async function resolveHaccpShare(token: string, now: Date, dbx: DB) {
  if (!TOKEN_RE.test(token)) throw new ShareUnavailableError();
  const [share] = await dbx
    .select()
    .from(S)
    .where(eq(S.tokenHash, hashToken(token)));
  if (
    !share ||
    share.scope !== "haccp" ||
    !share.periodFrom ||
    !share.periodTo ||
    shareState(share, now) !== "actif" ||
    !share.createdBy
  )
    throw new ShareUnavailableError();
  const ctx = await loadAccessContext(share.createdBy, share.organizationId, dbx);
  if (!auteurValable(ctx, share.establishmentId)) throw new ShareUnavailableError();
  return { share, ctx, period: { from: share.periodFrom, to: share.periodTo } };
}

async function recordAccess(
  share: typeof S.$inferSelect,
  kind: "view" | "dossier" | "pms",
  ip: string | null,
  dbx: DB,
) {
  await dbx.transaction(async (tx) => {
    await tx
      .update(S)
      .set({ accessCount: sql`${S.accessCount} + 1`, lastAccessAt: new Date() })
      .where(and(eq(S.id, share.id), eq(S.organizationId, share.organizationId)));
    await writeAudit(tx, {
      organizationId: share.organizationId,
      userId: null,
      action: "haccp.share_access",
      entityType: "inspection_share",
      entityId: share.id,
      after: { kind, scope: "haccp", establishmentId: share.establishmentId },
      ip,
    });
  });
}

/** Ce que voit le contrôleur : établissement, période, validité du lien et synthèse HACCP. Tracé. */
export async function publicHaccpShareView(token: string, ip: string | null, now = new Date(), dbx: DB = defaultDb) {
  const { share, period } = await resolveHaccpShare(token, now, dbx);
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(
      and(
        eq(schema.establishments.id, share.establishmentId),
        eq(schema.establishments.organizationId, share.organizationId),
      ),
    );
  if (!est) throw new ShareUnavailableError();
  const summary = await haccpPeriodSummary(share.organizationId, share.establishmentId, period, dbx);
  await recordAccess(share, "view", ip, dbx);
  return {
    establishment: est.name,
    label: share.label,
    createdByName: share.createdByName,
    expiresAt: share.expiresAt,
    from: period.from,
    to: period.to,
    ...summary,
  };
}

/** Dossier HACCP scellé de la période (PDF, QR de vérification), édité au nom de l'auteur du lien. Tracé. */
export async function publicHaccpShareDossier(
  token: string,
  origin: string,
  ip: string | null,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  const { share, ctx, period } = await resolveHaccpShare(token, now, dbx);
  const d = await sealedHaccpDossier(ctx, share.establishmentId, period, origin, now, dbx);
  await recordAccess(share, "dossier", ip, dbx);
  return d;
}

/** Plan de maîtrise sanitaire scellé (QR de vérification, comme le dossier), tel qu'il est aujourd'hui, édité au nom de l'auteur du lien. Tracé. */
export async function publicHaccpSharePms(
  token: string,
  origin: string,
  ip: string | null,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  const { share, ctx } = await resolveHaccpShare(token, now, dbx);
  const d = await sealedHaccpPms(ctx, share.establishmentId, origin, now, dbx);
  await recordAccess(share, "pms", ip, dbx);
  return d;
}

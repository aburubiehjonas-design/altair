/**
 * Lien temporaire en lecture seule pour le contrôleur (§15.6, v0.95, ADR-105).
 *
 * Règles (CLAUDE.md) :
 * - assertPermission (compliance.manage + documents.view pour créer ou révoquer, compliance.view pour lister), filtrage
 *   organization_id, requireEstablishment, writeAudit pour toute écriture (création, révocation, chaque consultation).
 * - Le jeton (32 octets aléatoires) n'est jamais conservé : seule son empreinte SHA-256 est en base. Il voyage dans le
 *   fragment de l'adresse (#jeton=…), jamais dans une URL envoyée au serveur, et le dossier se télécharge en POST.
 * - Durée choisie par l'auteur parmi des valeurs courtes (1 h à 72 h, choix ALTAIR, pas une règle légale) ; révocable.
 * - Le lien n'ouvre que le dossier de l'organisme choisi, avec les droits de son auteur au moment de la consultation :
 *   un auteur retiré de l'organisation ou privé des droits rend le lien inopérant.
 * - Le sommaire transmis ne contient pas le suivi interne (manques, référentiel à valider) ; le registre du personnel
 *   est transmis sans les données sensibles (NIR, titre de séjour).
 */
import { randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { inspectorByCode } from "@/lib/compliance/inspections";
import { docCategoryLabel } from "@/lib/business-docs/rules";
import { canGive } from "@/lib/administratif/droits";
import { hashToken } from "@/lib/services/core/auth";
import { loadAccessContext, loadAccessContexts } from "@/lib/services/core/access";
import { ComplianceError } from "@/lib/services/compliance/compliance";
import { sosDossier, sosFile } from "@/lib/services/compliance/compliance-sos";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";

const S = schema.inspectionShares;
/** Durées proposées, en heures (choix ALTAIR). */
export const SHARE_DURATIONS = [1, 4, 24, 72] as const;
/** Liens actifs au plus par établissement (évite l'accumulation de liens oubliés). */
export const MAX_ACTIVE_SHARES = 10;

export type ShareState = "actif" | "expire" | "revoque";
export const shareState = (r: { revokedAt: Date | null; expiresAt: Date }, now: Date): ShareState =>
  r.revokedAt ? "revoque" : r.expiresAt.getTime() <= now.getTime() ? "expire" : "actif";

/** Droits que l'auteur d'un lien doit garder, par sorte de dossier. */
const DROITS_AUTEUR: Record<string, (author: AccessContext) => boolean> = {
  haccp: (a) => hasPermission(a, "haccp.view"),
  rh: (a) => hasPermission(a, "team.manage"),
  conformite: (a) => hasPermission(a, "compliance.view") && hasPermission(a, "documents.view"),
  administratif: canGive,
};
/** Le lien agit avec les droits de son auteur : parti, ou privé de ce dossier ou de ce restaurant, il ne s'ouvre plus. */
export const auteurValable = (
  scope: string,
  author: AccessContext | null | undefined,
  establishmentId: string,
): author is AccessContext =>
  !!author &&
  !!DROITS_AUTEUR[scope]?.(author) &&
  (!author.establishmentIds || author.establishmentIds.includes(establishmentId));

/**
 * État de chaque lien d'un restaurant, tel que le contrôleur le constate (C01-314, C16-254) : « sans_auteur » quand il est encore
 * dans les temps mais ne s'ouvre plus. L'écran disait « Actif » en vert à côté d'un lien mort.
 */
export async function etatDesLiens<
  T extends { scope: string; createdBy: string | null; revokedAt: Date | null; expiresAt: Date },
>(rows: T[], organizationId: string, establishmentId: string, now: Date, dbx: DB) {
  const actifs = rows.filter((r) => shareState(r, now) === "actif").flatMap((r) => (r.createdBy ? [r.createdBy] : []));
  const authors = await loadAccessContexts([...new Set(actifs)], organizationId, dbx);
  return rows.map(({ createdBy, ...r }) => {
    const state = shareState(r, now);
    const mort = state === "actif" && !auteurValable(r.scope, authors.get(createdBy ?? ""), establishmentId);
    return { ...r, state: mort ? ("sans_auteur" as const) : state };
  });
}

export type CreateShareInput = {
  establishmentId: string;
  inspector: string;
  hours: number;
  label?: string | null;
  authorName: string;
};

/** Crée un lien et renvoie le jeton en clair, une seule fois (il n'est pas conservé). */
export async function createInspectionShare(
  ctx: AccessContext,
  input: CreateShareInput,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  assertPermission(ctx, "documents.view");
  const inspector = inspectorByCode(input.inspector);
  if (!inspector) throw new ComplianceError("Organisme de contrôle inconnu.");
  if (!(SHARE_DURATIONS as readonly number[]).includes(input.hours))
    throw new ComplianceError("Durée de validité invalide.");
  const est = await requireEstablishment(ctx, input.establishmentId, dbx);
  const label = input.label?.trim() ? input.label.trim().slice(0, 120) : null;
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + input.hours * 3_600_000);
  return dbx.transaction(async (tx) => {
    // Verrou par établissement : le plafond de liens actifs tient même avec deux créations simultanées.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`inspection_share:${est.id}`}))`);
    const [{ n } = { n: 0 }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(S)
      .where(
        and(
          eq(S.organizationId, ctx.organizationId),
          eq(S.establishmentId, est.id),
          isNull(S.revokedAt),
          gt(S.expiresAt, now),
        ),
      );
    if (n >= MAX_ACTIVE_SHARES)
      throw new ComplianceError(
        `${MAX_ACTIVE_SHARES} liens actifs au plus : révoquez un lien avant d'en créer un autre.`,
      );
    const [row] = await tx
      .insert(S)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: est.id,
        inspectorCode: inspector.code,
        tokenHash: hashToken(token),
        label,
        createdBy: ctx.userId,
        createdByName: (input.authorName || "Responsable").slice(0, 120),
        expiresAt,
      })
      .returning({ id: S.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "compliance.share_create",
      entityType: "inspection_share",
      entityId: row!.id,
      after: {
        establishmentId: est.id,
        inspector: inspector.code,
        hours: input.hours,
        label,
        expiresAt: expiresAt.toISOString(),
      },
    });
    return { id: row!.id, token, expiresAt };
  });
}

/** Liens d'un établissement (les plus récents d'abord), sans jeton. */
export async function listInspectionShares(
  ctx: AccessContext,
  establishmentId: string,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx
    .select({
      id: S.id,
      inspectorCode: S.inspectorCode,
      label: S.label,
      scope: S.scope,
      createdBy: S.createdBy,
      createdByName: S.createdByName,
      createdAt: S.createdAt,
      expiresAt: S.expiresAt,
      revokedAt: S.revokedAt,
      accessCount: S.accessCount,
      lastAccessAt: S.lastAccessAt,
    })
    .from(S)
    .where(and(eq(S.organizationId, ctx.organizationId), eq(S.establishmentId, est.id), eq(S.scope, "conformite")))
    .orderBy(desc(S.createdAt))
    .limit(50);
  return (await etatDesLiens(rows, ctx.organizationId, est.id, now, dbx)).map((r) => ({
    ...r,
    inspectorLabel: inspectorByCode(r.inspectorCode)?.label ?? r.inspectorCode,
  }));
}

export async function revokeInspectionShare(
  ctx: AccessContext,
  establishmentId: string,
  shareId: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(S)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(S.id, shareId),
          eq(S.organizationId, ctx.organizationId),
          eq(S.establishmentId, est.id),
          eq(S.scope, "conformite"),
          isNull(S.revokedAt),
        ),
      )
      .returning({ id: S.id, inspectorCode: S.inspectorCode });
    if (!row) throw new ComplianceError("Lien introuvable ou déjà révoqué.", { code: "introuvable" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "compliance.share_revoke",
      entityType: "inspection_share",
      entityId: row.id,
      after: { establishmentId: est.id, inspector: row.inspectorCode },
    });
  });
}

/** Erreur publique unique : le contrôleur ne sait pas si le lien a expiré, été révoqué ou n'a jamais existé. */
export class ShareUnavailableError extends DomainError {
  constructor() {
    super("Ce lien n'est plus valable. Demandez un nouveau lien à l'établissement.");
    this.name = "ShareUnavailableError";
  }
}

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** Résout un jeton en lien actif et en droits de son auteur (relus à chaque consultation). */
async function resolveShare(token: string, now: Date, dbx: DB) {
  if (!TOKEN_RE.test(token)) throw new ShareUnavailableError();
  const [share] = await dbx
    .select()
    .from(S)
    .where(eq(S.tokenHash, hashToken(token)));
  // Un accès contrôleur HACCP (scope « haccp », v0.263) n'ouvre jamais le dossier complet de l'organisme.
  if (!share || share.scope !== "conformite" || shareState(share, now) !== "actif" || !share.createdBy)
    throw new ShareUnavailableError();
  const ctx = await loadAccessContext(share.createdBy, share.organizationId, dbx);
  if (!auteurValable("conformite", ctx, share.establishmentId)) throw new ShareUnavailableError();
  return { share, ctx };
}

async function recordAccess(share: typeof S.$inferSelect, kind: "view" | "dossier", ip: string | null, dbx: DB) {
  await dbx.transaction(async (tx) => {
    await tx
      .update(S)
      .set({ accessCount: sql`${S.accessCount} + 1`, lastAccessAt: new Date() })
      .where(and(eq(S.id, share.id), eq(S.organizationId, share.organizationId)));
    await writeAudit(tx, {
      organizationId: share.organizationId,
      userId: null,
      action: "compliance.share_access",
      entityType: "inspection_share",
      entityId: share.id,
      after: { kind, inspector: share.inspectorCode, establishmentId: share.establishmentId },
      ip,
    });
  });
}

/** Ce que voit le contrôleur : établissement, organisme, échéance du lien et pièces transmises (aucun suivi interne). */
export async function publicShareView(
  token: string,
  today: string,
  ip: string | null,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  const { share, ctx } = await resolveShare(token, now, dbx);
  const f = await sosFile(ctx, share.establishmentId, share.inspectorCode, today, dbx);
  await recordAccess(share, "view", ip, dbx);
  const generated = [
    ...(f.haccp ? ["Dossier HACCP des 90 derniers jours (généré par ALTAIR)"] : []),
    ...(f.inspector.duerp ? ["Dernière version publiée du DUERP, si elle existe"] : []),
    ...(f.register ? ["Registre unique du personnel (sans données sensibles)"] : []),
  ];
  return {
    establishment: f.establishment.name,
    inspector: f.inspector.label,
    label: share.label,
    createdByName: share.createdByName,
    expiresAt: share.expiresAt,
    documents: f.documents
      .filter((d) => d.hasFile)
      .map((d) => ({ title: d.title, category: docCategoryLabel(d.category), expiresOn: d.expiresOn })),
    generated,
  };
}

/** Dossier ZIP transmis au contrôleur (même contenu que le mode S.O.S., sommaire sans suivi interne). Tracé. */
export async function publicShareDossier(
  token: string,
  today: string,
  ip: string | null,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  const { share, ctx } = await resolveShare(token, now, dbx);
  const out = await sosDossier(
    ctx,
    share.establishmentId,
    share.inspectorCode,
    { today, author: `${share.createdByName} (lien contrôleur)`, ip, external: true },
    dbx,
  );
  await recordAccess(share, "dossier", ip, dbx);
  return out;
}

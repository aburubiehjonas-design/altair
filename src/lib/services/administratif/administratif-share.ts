/**
 * Accès temporaire d'un contrôleur à un dossier Administratif (v0.797), même mécanique que les liens HACCP et RH (table
 * inspection_shares, scope « administratif ») : jeton de 32 octets dont seule l'empreinte est en base, transmis dans le
 * fragment de l'adresse, durée courte, révocable, chaque ouverture notée. Le lien agit avec les droits ACTUELS de son
 * auteur et ne montre que les pièces choisies qui ont un fichier : jamais ce qui manque.
 */
import { deLieu } from "@/lib/format/lieu";
import { randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { FREE_CONTROL, cleanPieces, controlByCode, periodMatters, pieceByCode } from "@/lib/administratif/catalogue";
import { pluriel } from "@/lib/format/pluriel";
import { packInspectorLabel, monthEnd, monthStart, packMonths, periodLabel } from "@/lib/team/inspection-pack";
import { INSPECTOR_LINK_KIND, enqueueMailId } from "@/lib/services/core/mail";
import { hashToken } from "@/lib/services/core/auth";
import { loadAccessContext } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  MAX_ACTIVE_SHARES,
  SHARE_DURATIONS,
  ShareUnavailableError,
  auteurValable,
  etatDesLiens,
  shareState,
} from "@/lib/services/compliance/compliance-share";
import { todayParis } from "@/lib/web/scope";
import { adminBoard, pickPieces, type MonthPeriod, type PieceView } from "./administratif-board";
import { canGive } from "@/lib/administratif/droits";
import { AdminDossierError, adminDossier } from "./administratif-dossier";

const S = schema.inspectionShares;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const assertGive = (ctx: AccessContext) => {
  if (!canGive(ctx)) throw new PermissionDeniedError("compliance.manage");
};

export interface AdminShareInput {
  establishmentId: string;
  control: string;
  pieces: readonly string[];
  period: MonthPeriod;
  hours: number;
  /** Accord donné sur l'écran pour joindre les pièces qui portent des données personnelles (bulletins de paie). */
  consent: boolean;
  authorName: string;
  /** Adresse du contrôleur : le lien part par e-mail. */
  email?: string | null;
  /** Origine publique (https://…) du lien. */
  origin: string;
}

/** Pièces retenues : celles à accord ne partent que si l'accord est donné. */
export function consentedPieces(codes: readonly string[], consent: boolean): string[] {
  return cleanPieces(codes).filter((c) => consent || !pieceByCode(c)?.consent);
}

/** Crée l'accès et renvoie le lien en clair une seule fois (il n'est pas conservé). */
export async function createAdminShare(
  ctx: AccessContext,
  input: AdminShareInput,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertGive(ctx);
  const control = controlByCode(input.control);
  if (!control) throw new AdminDossierError("Contrôle inconnu.");
  if (!(SHARE_DURATIONS as readonly number[]).includes(input.hours))
    throw new AdminDossierError("Durée de validité invalide.");
  const months = packMonths(input.period.from, input.period.to, todayParis(now));
  if (typeof months === "string") throw new AdminDossierError(months);
  const pieces = consentedPieces(input.pieces, input.consent);
  if (!pieces.length) throw new AdminDossierError("Choisissez au moins une pièce.");
  const email = input.email?.trim().toLowerCase() || null;
  if (email && !z.string().email().max(200).safeParse(email).success)
    throw new AdminDossierError("Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).");
  const est = await requireEstablishment(ctx, input.establishmentId, dbx);
  const board = await adminBoard(ctx, est.id, { period: input.period, only: pieces, now }, dbx);
  const ready = pickPieces(board, pieces).filter((p) => p.available);
  if (!ready.length) throw new AdminDossierError("Aucun fichier disponible pour l'instant : rien à donner.");

  const token = randomBytes(32).toString("base64url");
  const link = `${input.origin}/controle#jeton=${token}`;
  const expiresAt = new Date(now.getTime() + input.hours * 3_600_000);
  const until = expiresAt
    .toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })
    .replace(" ", " à ");
  return dbx.transaction(async (tx) => {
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
      throw new AdminDossierError(
        `${MAX_ACTIVE_SHARES} accès actifs au plus : coupez un accès avant d'en donner un autre.`,
      );
    const [row] = await tx
      .insert(S)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: est.id,
        inspectorCode: control.code,
        tokenHash: hashToken(token),
        label: email,
        createdBy: ctx.userId,
        createdByName: (input.authorName || "Responsable").slice(0, 120),
        expiresAt,
        scope: "administratif",
        periodFrom: monthStart(input.period.from),
        periodTo: monthEnd(input.period.to),
        pieces,
      })
      .returning({ id: S.id });
    if (email) {
      const mailId = await enqueueMailId(tx, ctx.organizationId, {
        kind: INSPECTOR_LINK_KIND,
        to: email,
        subject: `${est.name} : votre dossier de contrôle`,
        text: [
          "Bonjour,",
          "",
          `Voici le dossier ${deLieu(est.name)} préparé pour votre contrôle (${control.label}), en lecture seule :`,
          link,
          "",
          `${ready.length > 1 ? `${ready.length} pièces` : "1 pièce"}. Le lien est valable jusqu'au ${until}. Chaque ouverture est enregistrée.`,
          "",
          `${input.authorName}, ${est.name}`,
        ].join("\n"),
      });
      if (!mailId)
        throw new AdminDossierError(
          "Aucune boîte d'envoi n'est prête pour ce restaurant : montrez le QR code ou copiez le lien.",
        );
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "administratif.share_create",
      entityType: "inspection_share",
      entityId: row!.id,
      after: {
        establishmentId: est.id,
        control: control.code,
        pieces,
        from: input.period.from,
        to: input.period.to,
        hours: input.hours,
        email,
        expiresAt: expiresAt.toISOString(),
      },
    });
    return { id: row!.id, token, link, expiresAt, until, emailed: !!email };
  });
}

const shareLabel = (scope: string, code: string) =>
  scope === "haccp"
    ? "Hygiène, depuis le module HACCP"
    : scope === "rh"
      ? `${packInspectorLabel(code)}, depuis le module RH`
      : (controlByCode(code)?.label ?? "Contrôle");

/** Historique des accès donnés pour l'établissement (tous modules), les plus récents d'abord, sans jeton. */
export async function listAdminShares(
  ctx: AccessContext,
  establishmentId: string,
  opts: { control?: string; activeOnly?: boolean } = {},
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertGive(ctx);
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx
    .select({
      id: S.id,
      scope: S.scope,
      inspectorCode: S.inspectorCode,
      label: S.label,
      createdBy: S.createdBy,
      createdByName: S.createdByName,
      createdAt: S.createdAt,
      expiresAt: S.expiresAt,
      revokedAt: S.revokedAt,
      accessCount: S.accessCount,
      lastAccessAt: S.lastAccessAt,
      pieces: S.pieces,
    })
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.establishmentId, est.id),
        opts.control ? and(eq(S.scope, "administratif"), eq(S.inspectorCode, opts.control)) : undefined,
        opts.activeOnly ? and(isNull(S.revokedAt), gt(S.expiresAt, now)) : undefined,
      ),
    )
    .orderBy(desc(S.createdAt))
    .limit(50);
  return (await etatDesLiens(rows, ctx.organizationId, est.id, now, dbx)).map((r) => ({
    ...r,
    title: shareLabel(r.scope, r.inspectorCode),
  }));
}

export async function revokeAdminShare(
  ctx: AccessContext,
  establishmentId: string,
  shareId: string,
  dbx: DB = defaultDb,
) {
  assertGive(ctx);
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  if (!/^[0-9a-f-]{36}$/i.test(shareId)) throw new AdminDossierError("Accès introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(S)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(S.id, shareId),
          eq(S.organizationId, ctx.organizationId),
          eq(S.establishmentId, est.id),
          eq(S.scope, "administratif"),
          isNull(S.revokedAt),
        ),
      )
      .returning({ id: S.id });
    if (!row) throw new AdminDossierError("Accès introuvable ou déjà coupé.", { code: "introuvable" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "administratif.share_revoke",
      entityType: "inspection_share",
      entityId: row.id,
      after: { establishmentId: est.id },
    });
  });
}

/* ── Côté contrôleur (public) ──────────────────────────────────────── */

async function resolve(token: string, now: Date, dbx: DB) {
  if (!TOKEN_RE.test(token)) throw new ShareUnavailableError();
  const [share] = await dbx
    .select()
    .from(S)
    .where(eq(S.tokenHash, hashToken(token)));
  if (
    !share ||
    share.scope !== "administratif" ||
    !share.periodFrom ||
    !share.periodTo ||
    !share.createdBy ||
    shareState(share, now) !== "actif"
  )
    throw new ShareUnavailableError();
  const ctx = await loadAccessContext(share.createdBy, share.organizationId, dbx);
  if (!auteurValable("administratif", ctx, share.establishmentId)) throw new ShareUnavailableError();
  return {
    share,
    ctx,
    control: controlByCode(share.inspectorCode) ?? FREE_CONTROL,
    period: { from: share.periodFrom.slice(0, 7), to: share.periodTo.slice(0, 7) },
  };
}

async function recordAccess(share: typeof S.$inferSelect, kind: string, ip: string | null, dbx: DB) {
  await dbx.transaction(async (tx) => {
    await tx
      .update(S)
      .set({ accessCount: sql`${S.accessCount} + 1`, lastAccessAt: new Date() })
      .where(and(eq(S.id, share.id), eq(S.organizationId, share.organizationId)));
    await writeAudit(tx, {
      organizationId: share.organizationId,
      userId: null,
      action: "administratif.share_access",
      entityType: "inspection_share",
      entityId: share.id,
      after: { kind, control: share.inspectorCode, establishmentId: share.establishmentId },
      ip,
    });
  });
}

/** Pièces d'un module dont la consigne interne (« un par embauche ») passerait pour une affirmation. */
const MODULE_SAYS: Record<string, string> = { dpae: "accusés enregistrés", nuis: "documents du prestataire" };

/**
 * Ligne sous le nom d'une pièce, côté contrôleur. La consigne du catalogue dit ce qu'il FAUT déposer : montrée ici, elle
 * affirmait « dernier rapport, réserves levées » ou « moins de 3 mois » sans que rien ne l'établisse (C05-112). Un papier
 * déposé ne montre donc que ce qui est connu : le nombre de fichiers et la date du plus récent.
 */
export function pieceSays(
  p: Pick<PieceView, "code" | "source" | "hint"> & {
    docs: readonly { fileName: string | null; issuedOn: string | null }[];
    payslips: readonly unknown[];
    purchases: readonly unknown[];
    withRegister?: boolean;
  },
): string {
  if (p.source !== "document") return MODULE_SAYS[p.code] ?? p.hint;
  const files = p.docs.filter((d) => d.fileName);
  const last = files
    .flatMap((d) => d.issuedOn ?? [])
    .sort()
    .at(-1);
  const day = last?.slice(0, 10).split("-").reverse().join("/");
  const said = [
    ...(files.length === 1 ? [day ? `document du ${day}` : "document joint"] : []),
    ...(files.length > 1 ? [`${files.length} documents${day ? `, le plus récent du ${day}` : ""}`] : []),
    ...(p.payslips.length ? [pluriel(p.payslips.length, "bulletin")] : []),
    ...(p.purchases.length ? ["liste des factures de la période"] : []),
    ...(p.withRegister ? ["registre tenu dans ALTAIR"] : []),
  ];
  return said.join(" et ") || "document joint";
}

/** Ce que voit le contrôleur : pièces disponibles seulement, aucun état interne. Tracé. */
export async function publicAdminShareView(token: string, ip: string | null, now = new Date(), dbx: DB = defaultDb) {
  const { share, ctx, control, period } = await resolve(token, now, dbx);
  const b = await adminBoard(ctx, share.establishmentId, { period, only: share.pieces, now }, dbx);
  await recordAccess(share, "view", ip, dbx);
  return {
    establishment: b.establishment.name,
    control: control.label,
    createdByName: share.createdByName,
    expiresAt: share.expiresAt,
    period: periodMatters(share.pieces) ? periodLabel(period.from, period.to) : null,
    pieces: pickPieces(b, share.pieces)
      .filter((p) => p.available)
      .map((p) => ({ code: p.code, label: p.label, hint: pieceSays(p) })),
  };
}

/** Dossier entier, ou une seule pièce du lien. Tracé. */
export async function publicAdminShareDossier(
  token: string,
  piece: string | null,
  ip: string | null,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  const { share, ctx, control, period } = await resolve(token, now, dbx);
  if (piece && !share.pieces.includes(piece)) throw new AdminDossierError("Cette pièce n'est pas dans le dossier.");
  const out = await adminDossier(
    ctx,
    {
      establishmentId: share.establishmentId,
      pieces: piece ? [piece] : share.pieces,
      bare: !!piece,
      period,
      control,
      author: share.createdByName,
      ip,
      external: true,
      now,
    },
    dbx,
  );
  await recordAccess(share, piece ? `piece:${piece}` : "dossier", ip, dbx);
  return out;
}

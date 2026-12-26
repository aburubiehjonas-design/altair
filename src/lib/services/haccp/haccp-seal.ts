/**
 * Registre HACCP scellé (v0.172) : chaque dossier HACCP édité reçoit un numéro de vérification et un QR code imprimés
 * en tête. ALTAIR garde l'empreinte SHA-256 du fichier exact remis ; la page publique /verifier/<numéro> recalcule
 * l'empreinte d'un fichier déposé (dans le navigateur, le fichier ne quitte pas l'appareil) et dit s'il est identique
 * à l'original. Un PDF retouché après coup (une température corrigée, une ligne supprimée) ne correspond plus.
 */
import { createHash, randomBytes } from "node:crypto";
import QRCode from "qrcode";
import { and, desc, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import type { Period } from "@/lib/finance";
import { fmtDateTime } from "@/lib/format/date-heure";
import { writeAudit } from "@/lib/services/core/audit";
import { haccpDossier } from "@/lib/services/haccp/haccp-dossier";
import { DOSSIER_MAX_ROWS } from "@/lib/services/haccp/haccp-dossier-commun";
import { haccpPmsPdf } from "@/lib/services/haccp/haccp-pms";
import { requireEstablishment } from "@/lib/services/core/scope";
import { LEGACY_HOSTS, OFFICIAL_URL } from "@/lib/site/url";

const S = schema.haccpSealedExports;
export const VERIFY_TOKEN_RE = /^[A-Za-z0-9_-]{16,40}$/;
export const sha256Hex = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
/**
 * HX-32 : adresse imprimée sous le QR du sceau. En production, toujours l'adresse publique officielle (https://altair.paris),
 * quelle que soit l'adresse configurée du serveur (APP_URL vide, ancienne adresse, adresse interne) : l'inspecteur doit
 * tomber sur le vrai site. Une ancienne adresse d'ALTAIR est aussi remplacée hors production. En local et en test,
 * l'adresse du serveur reste (l'empreinte n'existe que dans cette base : un QR vers altair.paris n'y trouverait rien).
 */
export function sealVerifyUrl(origin: string, token: string, env: { NODE_ENV?: string } = process.env): string {
  let base = origin.trim().replace(/\/+$/, "");
  let host = "";
  try {
    host = new URL(base).hostname.toLowerCase();
  } catch {
    base = OFFICIAL_URL;
  }
  if (env.NODE_ENV === "production" || LEGACY_HOSTS.includes(host)) base = OFFICIAL_URL;
  return `${base}/verifier/${token}`;
}
const fr = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

/** Dossier HACCP scellé : PDF avec QR de vérification, empreinte enregistrée (une ligne par édition). */
export async function sealedHaccpDossier(
  ctx: AccessContext,
  establishmentId: string,
  period: Period,
  origin: string,
  now = new Date(),
  dbx: DB = defaultDb,
  maxRows = DOSSIER_MAX_ROWS,
) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const token = randomBytes(15).toString("base64url");
  const url = sealVerifyUrl(origin, token);
  const qr = await QRCode.toBuffer(url, { type: "png", margin: 1, width: 240, errorCorrectionLevel: "M" });
  const d = await haccpDossier(ctx, establishmentId, period, now, dbx, maxRows, {
    qr: new Uint8Array(qr),
    lines: [
      `Registre scellé · n° de vérification ${token}`,
      `Édité le ${fmtDateTime(now)} pour la période du ${fr(period.from)} au ${fr(period.to)}. ALTAIR conserve l'empreinte numérique (SHA-256) de ce fichier exact.`,
      `Pour vérifier qu'il n'a pas été modifié : scannez le QR code ou ouvrez ${url}, puis déposez ce fichier PDF. Toute retouche, même d'un chiffre, est détectée.`,
    ],
  });
  const sha256 = sha256Hex(d.bytes);
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(S)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        kind: "dossier",
        periodFrom: period.from,
        periodTo: period.to,
        verifyToken: token,
        sha256,
        bytes: d.bytes.length,
        createdBy: ctx.userId,
        createdAt: now,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "haccp_dossier.seal",
      entityType: "haccp_sealed_export",
      entityId: row!.id,
      after: { periodFrom: period.from, periodTo: period.to, sha256, bytes: d.bytes.length },
    });
  });
  return { ...d, token, sha256, verifyUrl: url };
}

/** H-15 : plan de maîtrise sanitaire scellé (QR de vérification, empreinte gardée), comme le dossier HACCP. */
export async function sealedHaccpPms(
  ctx: AccessContext,
  establishmentId: string,
  origin: string,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const token = randomBytes(15).toString("base64url");
  const url = sealVerifyUrl(origin, token);
  const qr = await QRCode.toBuffer(url, { type: "png", margin: 1, width: 240, errorCorrectionLevel: "M" });
  const d = await haccpPmsPdf(ctx, establishmentId, now, dbx, {
    qr: new Uint8Array(qr),
    lines: [
      `Plan scellé · n° de vérification ${token}`,
      `Édité le ${fmtDateTime(now)}. ALTAIR conserve l'empreinte numérique (SHA-256) de ce fichier exact.`,
      `Pour vérifier qu'il n'a pas été modifié : scannez le QR code ou ouvrez ${url}, puis déposez ce fichier PDF.`,
    ],
  });
  const sha256 = sha256Hex(d.bytes);
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(now);
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(S)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        kind: "pms",
        periodFrom: day,
        periodTo: day,
        verifyToken: token,
        sha256,
        bytes: d.bytes.length,
        createdBy: ctx.userId,
        createdAt: now,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "haccp_pms.seal",
      entityType: "haccp_sealed_export",
      entityId: row!.id,
      after: { sha256, bytes: d.bytes.length },
    });
  });
  return { ...d, token, sha256, verifyUrl: url };
}

/** Dernières éditions scellées d'un établissement (page Dossier). */
export async function listSealedExports(ctx: AccessContext, establishmentId: string, limit = 10, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx
    .select({ s: S, by: schema.users.displayName })
    .from(S)
    .innerJoin(schema.users, eq(schema.users.id, S.createdBy))
    .where(and(eq(S.organizationId, ctx.organizationId), eq(S.establishmentId, establishmentId)))
    .orderBy(desc(S.createdAt))
    .limit(limit);
}

/** Page publique de vérification : ce qui a été scellé (sans aucun enregistrement HACCP), pour comparer un fichier. */
export async function publicSeal(token: string, dbx: DB = defaultDb) {
  if (!VERIFY_TOKEN_RE.test(token)) return null;
  const [row] = await dbx
    .select({ s: S, est: schema.establishments.name })
    .from(S)
    .innerJoin(schema.establishments, eq(schema.establishments.id, S.establishmentId))
    .where(eq(S.verifyToken, token));
  if (!row) return archivedSeal(token, dbx);
  if (!row.s.sha256) return null;
  return {
    establishmentName: row.est,
    kind: row.s.kind,
    periodFrom: row.s.periodFrom,
    periodTo: row.s.periodTo,
    createdAt: row.s.createdAt,
    sha256: row.s.sha256,
    bytes: row.s.bytes,
    closed: false,
  };
}

/** C01-265 : dossier d'un restaurant supprimé depuis ; son empreinte est gardée, le PDF remis reste vérifiable. */
async function archivedSeal(token: string, dbx: DB) {
  const A = schema.haccpSealedArchives;
  const [a] = await dbx.select().from(A).where(eq(A.verifyToken, token));
  if (!a) return null;
  return {
    establishmentName: a.establishmentName,
    kind: a.kind,
    periodFrom: a.periodFrom,
    periodTo: a.periodTo,
    createdAt: a.sealedAt,
    sha256: a.sha256,
    bytes: a.bytes,
    closed: true,
  };
}

/** Vérification côté serveur (même calcul que la page) : l'empreinte d'un fichier correspond-elle au dossier scellé ? */
export async function verifySealedFile(token: string, bytes: Uint8Array, dbx: DB = defaultDb) {
  const seal = await publicSeal(token, dbx);
  if (!seal) return null;
  return { ...seal, matches: sha256Hex(bytes) === seal.sha256 };
}

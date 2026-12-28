import { createHash } from "node:crypto";
import { and, eq, sql, gte, desc } from "drizzle-orm";
import { siLibre } from "@/lib/db/verrou";
import { type DB, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { openPennylaneToken } from "@/lib/pennylane/token";
import {
  PennylaneError,
  cancelledInPennylane,
  type Fetcher,
  pennylanePut,
  pennylaneWrite,
  pennylaneUpload,
} from "@/lib/pennylane/client";
import { autreSocieteJusqua } from "@/lib/services/finance/pennylane-societe";
import { connection } from "@/lib/services/finance/pennylane-commun";
import { isUuid, requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";

export async function target(ctx: AccessContext, recordId: string, dbx: DB, opts: { evenCancelled?: boolean } = {}) {
  assertPermission(ctx, "pennylane.write");
  if (!isUuid(recordId)) throw new PennylaneError("Facture Pennylane introuvable.", null, "introuvable");
  const R = schema.pennylaneRecords;
  const [r] = await dbx
    .select()
    .from(R)
    .where(and(eq(R.organizationId, ctx.organizationId), eq(R.id, recordId), eq(R.kind, "supplier_invoice")));
  if (!r) throw new PennylaneError("Facture Pennylane introuvable.", null, "introuvable");
  await requireEstablishment(ctx, r.establishmentId, dbx);
  // Annulée ou retirée de Pennylane : ni payée, ni rapprochée, ni reliée (C19-202) ; seul un ancien rapprochement se défait.
  if (!opts.evenCancelled && cancelledInPennylane(r.raw as Record<string, unknown>))
    throw new PennylaneError("Facture annulée ou retirée dans Pennylane.", 422);
  if (!/^\d+$/.test(r.externalId)) throw new PennylaneError("Cette facture n'a pas d'identifiant Pennylane.");
  const c = await connection(ctx, r.establishmentId, dbx);
  if (!c?.secretEnc || c.status === "disabled")
    throw new PennylaneError("Pennylane n'est pas connecté pour cet établissement.");
  return { r, token: openPennylaneToken(c.secretEnc), connId: c.id };
}

/**
 * Écrit dans Pennylane et retient si le jeton accepte l'écriture (audit Finance F-04) : un refus 403 marque la
 * connexion « lecture seule » (badge et conseil sur la page Pennylane), une réussite efface la marque.
 */
export async function put(
  connId: string,
  token: string,
  path: string,
  body: Record<string, unknown>,
  dbx: DB,
  fetcher?: Fetcher,
) {
  const C = schema.integrationConnections;
  const mark = (readOnly: boolean) =>
    dbx
      .update(C)
      .set({
        publicConfig: sql`coalesce(${C.publicConfig}, '{}'::jsonb) || jsonb_build_object('readOnlyToken', ${readOnly}::boolean)`,
      })
      .where(eq(C.id, connId));
  try {
    await pennylanePut(token, path, body, fetcher);
  } catch (e) {
    if (e instanceof PennylaneError && e.status === 403) await mark(true);
    throw e;
  }
  await mark(false);
}

export async function post(
  connId: string,
  token: string,
  path: string,
  body: Record<string, unknown>,
  dbx: DB,
  fetcher?: Fetcher,
) {
  try {
    return await pennylaneWrite(token, "POST", path, body, fetcher);
  } catch (e) {
    if (e instanceof PennylaneError && e.status === 403) await markReadOnly(connId, true, dbx);
    throw e;
  }
}
export async function upload(
  connId: string,
  token: string,
  pdf: { fileName: string; bytes: Uint8Array },
  dbx: DB,
  fetcher?: Fetcher,
) {
  try {
    return await pennylaneUpload(token, pdf.bytes, pdf.fileName, fetcher);
  } catch (e) {
    if (e instanceof PennylaneError && e.status === 403) await markReadOnly(connId, true, dbx);
    throw e;
  }
}
export async function markReadOnly(connId: string, readOnly: boolean, dbx: DB) {
  const C = schema.integrationConnections;
  await dbx
    .update(C)
    .set({
      publicConfig: sql`coalesce(${C.publicConfig}, '{}'::jsonb) || jsonb_build_object('readOnlyToken', ${readOnly}::boolean)`,
    })
    .where(eq(C.id, connId));
}

/* ───────── Création chez Pennylane avec reprise sûre (audit ChatGPT OPS-20) ───────── */

const ATTEMPT = "pennylane.create.attempt";
export const ATTEMPT_DONE = "pennylane.create.done";
const ATTEMPT_FAILED = "pennylane.create.failed";
const ATTEMPT_WINDOW_MS = 24 * 3600_000;

/**
 * Début de la mémoire des envois : 24 h, ou moins si une autre société Pennylane était reliée entre-temps. Le numéro d'une
 * fiche ou d'un fichier de l'ancienne société n'existe pas chez la nouvelle, et la facture était refusée (C07-214).
 */
async function memoireDepuis(ctx: AccessContext, establishmentId: string, dbx: Pick<DB, "select">, now = new Date()) {
  const jour = new Date(now.getTime() - ATTEMPT_WINDOW_MS);
  const autre = await autreSocieteJusqua(ctx.organizationId, establishmentId, dbx);
  return autre && autre > jour ? autre : jour;
}

/** Empreinte stable d'une création (même facture, même fichier = même clé). */
export function creationKey(kind: string, establishmentId: string, body: unknown, fileBytes?: Uint8Array): string {
  const h = createHash("sha256").update(kind).update("\0").update(establishmentId).update("\0");
  h.update(JSON.stringify(body));
  if (fileBytes) h.update("\0").update(fileBytes);
  return h.digest("hex").slice(0, 32);
}

/**
 * Envoi identique déjà abouti (« fait ») ou interrompu en route (« coupe »). Même code 409 que Pennylane quand son PDF
 * n'est pas prêt, mais l'écran ne doit pas dire « réessayez dans une minute » (C19-041).
 */
export class PennylaneAlreadySentError extends PennylaneError {
  constructor(
    message: string,
    readonly state: "fait" | "coupe",
  ) {
    super(message, 409);
  }
}

/**
 * Où en est un envoi. `asked` faux : la création n'a pas encore été demandée à Pennylane (dépôt du fichier en cours), une
 * coupure à ce moment ne peut avoir fait naître aucune facture (C19-042).
 */
interface CreationStep {
  asked: boolean;
}

export const FILE_UPLOADED = "pennylane.file.uploaded";
export const FILE_USED = "pennylane.file.used";

/**
 * Fichier déjà déposé chez Pennylane dans les 24 h pour ce contenu et resté sans facture (import refusé, FI-18) : son
 * numéro, pour le réutiliser. Un fichier déjà porté par une facture n'est jamais repris.
 */
export async function uploadedFile(
  ctx: AccessContext,
  establishmentId: string,
  fileHash: string,
  dbx: DB,
): Promise<number | null> {
  const A = schema.auditLog;
  const since = await memoireDepuis(ctx, establishmentId, dbx);
  const [row] = await dbx
    .select({ after: A.after })
    .from(A)
    .where(
      and(
        eq(A.organizationId, ctx.organizationId),
        eq(A.action, FILE_UPLOADED),
        sql`${A.after}->>'fileHash' = ${fileHash}`,
        gte(A.createdAt, since),
        sql`not exists (select 1 from ${A} u where u.organization_id = ${ctx.organizationId}
          and u.action = ${FILE_USED} and u.after->>'fileId' = ${A.after}->>'fileId')`,
      ),
    )
    .orderBy(desc(A.createdAt))
    .limit(1);
  const id = (row?.after as { fileId?: unknown } | null)?.fileId;
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * Pennylane n'offre pas de clé d'idempotence : une tentative est notée dans le journal AVANT l'appel. Si l'appel aboutit
 * chez Pennylane mais qu'ALTAIR n'enregistre pas le résultat (coupure, erreur), la même création est refusée pendant 24 h
 * avec « peut-être déjà créée chez Pennylane, synchronisation en attente » au lieu de partir en double. Un refus net de
 * Pennylane (erreur 4xx) libère la tentative.
 */
export async function guardedCreate<T>(
  ctx: AccessContext,
  establishmentId: string,
  kind: string,
  key: string,
  dbx: DB,
  remote: (step: CreationStep) => Promise<T>,
  now: Date = new Date(),
): Promise<T> {
  // Audit Finance FI-08 (v0.600) : deux clics simultanés ne lisent plus tous deux « aucune tentative » : le contrôle et
  // l'inscription de la tentative se font sous un verrou propre à la clé, le second attend puis voit la tentative.
  await dbx.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pennylane-create:${key}`}))`);
    const A = schema.auditLog;
    const since = await memoireDepuis(ctx, establishmentId, tx, now);
    const rows = await tx
      .select({ action: A.action, at: A.createdAt })
      .from(A)
      .where(
        and(
          eq(A.organizationId, ctx.organizationId),
          sql`${A.action} in (${ATTEMPT}, ${ATTEMPT_DONE}, ${ATTEMPT_FAILED})`,
          sql`${A.after}->>'key' = ${key}`,
          gte(A.createdAt, since),
        ),
      );
    const started = rows.filter((r) => r.action === ATTEMPT).length;
    const ended = rows.filter((r) => r.action !== ATTEMPT).length;
    if (rows.some((r) => r.action === ATTEMPT_DONE))
      throw new PennylaneAlreadySentError(
        kind === "purchase_request"
          ? "Cette commande vient déjà d'être envoyée à Pennylane : rien n'a été renvoyé."
          : "Cette facture vient déjà d'être créée chez Pennylane : rien n'a été renvoyé.",
        "fait",
      );
    if (started > ended)
      throw new PennylaneAlreadySentError(
        kind === "purchase_request"
          ? "Un envoi identique a été interrompu : la commande est peut-être déjà chez Pennylane. Vérifiez dans Pennylane avant de recommencer demain."
          : "Un envoi identique a été interrompu : la facture est peut-être déjà chez Pennylane (lecture en attente). Vérifiez dans Pennylane ou attendez la prochaine lecture avant de recommencer.",
        "coupe",
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: ATTEMPT,
      entityType: "pennylane_record",
      entityId: null,
      establishmentId,
      before: null,
      after: { key, kind },
    });
  });
  const step: CreationStep = { asked: true };
  try {
    return await remote(step);
  } catch (e) {
    const status = e instanceof PennylaneError ? e.status : null;
    // Refus net de Pennylane, ou création jamais demandée : rien n'existe, la tentative est close, on peut renvoyer.
    if (!step.asked || (status !== null && status >= 400 && status < 500 && status !== 408))
      await writeAudit(dbx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: ATTEMPT_FAILED,
        entityType: "pennylane_record",
        entityId: null,
        establishmentId,
        before: null,
        after: { key, kind, status },
      });
    throw e;
  }
}

/**
 * Fournisseur ou client créé par ALTAIR dans les 24 h avec exactement les mêmes informations (C19-040) : son numéro
 * Pennylane est repris. Sans cela, une facture refusée puis corrigée créait la même fiche une seconde fois.
 */
async function createdParty(
  ctx: AccessContext,
  establishmentId: string,
  action: "pennylane.supplier.create" | "pennylane.customer.create",
  key: string,
  dbx: DB,
): Promise<string | null> {
  const A = schema.auditLog;
  const since = await memoireDepuis(ctx, establishmentId, dbx);
  const [row] = await dbx
    .select({ after: A.after })
    .from(A)
    .where(
      and(
        eq(A.organizationId, ctx.organizationId),
        eq(A.action, action),
        sql`${A.after}->>'key' = ${key}`,
        gte(A.createdAt, since),
      ),
    )
    .orderBy(desc(A.createdAt))
    .limit(1);
  const id = (row?.after as { pennylaneId?: unknown } | null)?.pennylaneId;
  return typeof id === "string" && /^\d+$/.test(id) ? id : null;
}

/** Un appel à Pennylane abandonne après 20 s : à 30 s, la fiche demandée par quelqu'un d'autre est connue, ou a échoué. */
const PARTY_WAIT_MS = 30_000;

/**
 * Fiche fournisseur ou client : créée une seule fois, même demandée par deux personnes à la même seconde. La seconde attend
 * la première et reprend son numéro. Sans cela, deux fiches naissaient, puis deux factures : la facture porte le numéro de
 * sa fiche, donc `guardedCreate` les croyait différentes (C12-326).
 */
export async function createPartyOnce(
  ctx: AccessContext,
  establishmentId: string,
  action: "pennylane.supplier.create" | "pennylane.customer.create",
  key: string,
  dbx: DB,
  create: () => Promise<string>,
): Promise<string> {
  const limit = Date.now() + PARTY_WAIT_MS;
  for (;;) {
    const r = await siLibre(
      `pennylane-fiche:${ctx.organizationId}:${key}`,
      async () => (await createdParty(ctx, establishmentId, action, key, dbx)) ?? (await create()),
    );
    if (r.pris) return r.valeur;
    if (Date.now() >= limit)
      throw new PennylaneAlreadySentError(
        "Un envoi identique est en cours : la fiche est peut-être déjà chez Pennylane. Vérifiez dans Pennylane avant de recommencer.",
        "coupe",
      );
    await new Promise((ok) => setTimeout(ok, 200));
  }
}

/* ───────── Lot 2 Pennylane dans ALTAIR : fournisseurs, suite (lu le 17/12/2026 sur pennylane.readme.io) ───────── */

export async function write(
  connId: string,
  token: string,
  method: "PUT" | "POST" | "DELETE",
  path: string,
  body: Record<string, unknown> | unknown[] | null,
  dbx: DB,
  fetcher?: Fetcher,
) {
  try {
    return await pennylaneWrite(token, method, path, body, fetcher);
  } catch (e) {
    if (e instanceof PennylaneError && e.status === 403) await markReadOnly(connId, true, dbx);
    throw e;
  }
}

/** Établissement relié à Pennylane : jeton déchiffré (droit « pennylane.write », établissement contrôlé). */
export async function establishmentTarget(ctx: AccessContext, establishmentId: string, dbx: DB) {
  assertPermission(ctx, "pennylane.write");
  await requireEstablishment(ctx, establishmentId, dbx);
  const c = await connection(ctx, establishmentId, dbx);
  if (!c?.secretEnc || c.status === "disabled")
    throw new PennylaneError("Pennylane n'est pas connecté pour cet établissement.");
  return { token: openPennylaneToken(c.secretEnc), connId: c.id };
}

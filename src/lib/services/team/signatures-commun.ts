/** Signature électronique : journal de preuve, e-mail et lecture d'une demande, partagés. */
import { sql, eq, and } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { JOB_SHEET_KIND, JOB_SHEET_LABEL } from "@/lib/administratif/job-sheets";
import { HR_DOC_LABELS, type HrDocKind } from "@/lib/team/documents";
import { settleNotifications, dispatchNotification } from "@/lib/services/core/notification-center";
import { requireEstablishment } from "@/lib/services/core/scope";
import { type MailConfig, teamMailConfig, mailLimitReached, mailQuotaLeft } from "@/lib/services/core/mail";
import { employeesWithAccess } from "@/lib/services/team/employee-commun";
import { DomainError } from "@/lib/errors";

export class SignatureError extends DomainError {}
export const LINK_DAYS = 14;

export type Row = typeof schema.signatureRequests.$inferSelect;
export type Meta = { ip: string | null; userAgent: string | null };

export const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
export const event = (name: string, meta?: Partial<Meta>) => ({
  at: new Date().toISOString(),
  event: name,
  ip: meta?.ip ?? null,
  ua: meta?.userAgent?.slice(0, 200) ?? null,
});
/** Ajoute un événement au journal de preuve sans réécrire le tableau lu plus tôt (pas de perte en cas d'accès simultanés). */
export const appendEvent = (ev: ReturnType<typeof event>) =>
  sql`${schema.signatureRequests.events} || ${JSON.stringify([ev])}::jsonb`;

const MAIL_LIMIT = "Limite d'envoi d'e-mails atteinte : réessayez plus tard, ou reliez votre propre boîte.";
export async function requireMail(organizationId: string, dbx: DB): Promise<MailConfig> {
  const cfg = await teamMailConfig(organizationId, dbx);
  if (cfg) return cfg;
  // Boîte ALTAIR de secours pleine pour l'heure ou le jour : rien à activer, il suffit d'attendre.
  if (await mailLimitReached(organizationId, dbx)) throw new SignatureError(MAIL_LIMIT);
  throw new SignatureError("Activez d'abord l'envoi d'e-mails (Réglages › Connexions).");
}

/** Pourquoi l'e-mail n'a pas été mis en file. */
export const refusal = async (organizationId: string, cfg: MailConfig, dbx: Parameters<typeof mailQuotaLeft>[2]) =>
  (await mailQuotaLeft(organizationId, cfg, dbx))
    ? "L'e-mail du salarié est mal écrit : corrigez-le sur sa fiche."
    : MAIL_LIMIT;

/** E-mail de la fiche aujourd'hui, ou null s'il a été retiré. */
export const currentEmail = (email: string | null | undefined) => email?.trim().toLowerCase() || null;

export async function employeeOf(r: Row, dbx: DB) {
  const [e] = await dbx.select().from(schema.employees).where(eq(schema.employees.id, r.employeeId));
  const [o] = await dbx
    .select({ name: schema.organizations.name })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, r.organizationId));
  return { e: e!, organization: o?.name ?? "" };
}

export async function loadForManager(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new SignatureError("Demande introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(schema.signatureRequests)
    .where(and(eq(schema.signatureRequests.id, id), eq(schema.signatureRequests.organizationId, ctx.organizationId)));
  if (!r) throw new SignatureError("Demande introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

export const listColumns = {
  id: schema.signatureRequests.id,
  kind: schema.signatureRequests.kind,
  title: schema.signatureRequests.title,
  status: schema.signatureRequests.status,
  signerEmail: schema.signatureRequests.signerEmail,
  expiresAt: schema.signatureRequests.expiresAt,
  signedAt: schema.signatureRequests.signedAt,
  refusalNote: schema.signatureRequests.refusalNote,
  createdAt: schema.signatureRequests.createdAt,
  events: schema.signatureRequests.events,
  fileId: schema.signatureRequests.fileId,
};

/** Rappel dans la cloche et sur le téléphone du salarié, à la place de la demande précédente. */
export async function remindInApp(
  tx: Parameters<Parameters<DB["transaction"]>[0]>[0],
  r: Pick<Row, "organizationId" | "employeeId" | "kind" | "title">,
  userId: string | null,
) {
  if (!userId || !(await employeesWithAccess(r.organizationId, [r.employeeId], tx)).has(r.employeeId)) return;
  // Même titre que la demande : sinon l'ancienne notification d'une fiche de poste reste à côté du rappel.
  const label = r.kind === JOB_SHEET_KIND ? JOB_SHEET_LABEL : (HR_DOC_LABELS[r.kind as HrDocKind] ?? r.title);
  const title = `Document à signer : ${label}`;
  const href = "/mon-planning/documents";
  await settleNotifications(tx, r.organizationId, { kinds: ["document_a_signer"], title, href, userIds: [userId] });
  await dispatchNotification(tx, r.organizationId, [userId], {
    category: "documents_rh",
    kind: "document_a_signer",
    title,
    body: "Rappel : il attend toujours votre signature dans Mon planning › Documents.",
    href,
    email: false,
  });
}

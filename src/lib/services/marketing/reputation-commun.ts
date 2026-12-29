import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/lib/db/pool";
import { type AccessContext, type Role } from "@/lib/auth/permissions";
import { levelOf } from "@/lib/reputation/rules";
import { splitTranslation } from "@/lib/google/moderation";
import { seriousTopics } from "@/lib/reputation/avis-grave";
import { checkAutoReply } from "@/lib/reputation/reply-safety";
import { automationState } from "@/lib/services/steering/automation-state";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";

export class ReviewError extends DomainError {}
export const V = schema.reviews;
export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const httpsUrl = z
  .string()
  .trim()
  .max(500, "Lien trop long : 500 caractères au plus.")
  .optional()
  .nullable()
  .or(z.literal(""))
  .transform((v) => v || null)
  .refine((v) => v === null || /^https:\/\/[^\s]+$/i.test(v), "Lien invalide : il doit commencer par https://");

export const avisIntrouvable = () => new ReviewError("Avis introuvable.", { code: "introuvable" });
export async function load(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw avisIntrouvable();
  const [r] = await dbx
    .select()
    .from(V)
    .where(and(eq(V.id, id), eq(V.organizationId, ctx.organizationId)));
  if (!r) throw avisIntrouvable();
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

/* ───────── Règles de réponse appliquées à l'enregistrement (v0.90, ADR-100) ───────── */

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export type Inserted = { id: string; rating: number; reviewedOn: string; source: string };
export const ALERT_ROLES: Role[] = ["owner", "admin", "director"];
export const minusDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
export const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/**
 * Ce que devient la réponse aux avis signalés par e-mail. « Elle part seule » n'est dit que si c'est vrai : note en
 * automatique, ni pause ni arrêt d'urgence, et rien dans l'avis qui la retienne (l'e-mail le disait d'une intoxication).
 */
export async function replyNote(tx: Tx, organizationId: string, establishmentId: string, alerted: Inserted[]) {
  const T = schema.reviewAutopublish;
  const [ap] = await tx
    .select({ levels: T.levels, paused: T.pausedReason })
    .from(T)
    .where(and(eq(T.establishmentId, establishmentId), eq(T.organizationId, organizationId)));
  // La note de CES avis : une autre note en automatique ne dit rien de la réponse attendue ici.
  const planned =
    ap && !ap.paused && !(await automationState(organizationId, tx)).paused
      ? alerted.filter(
          (r) => r.source === "google" && !!ap.levels?.[levelOf(r.rating) as keyof typeof ap.levels]?.enabled,
        )
      : [];
  if (!planned.length)
    return "Aucune réponse n'est partie : préparez-la dans ALTAIR, puis publiez-la sur Google ou copiez-la sur la plateforme.";
  const texts = await tx
    .select({ rating: V.rating, text: V.text })
    .from(V)
    .where(
      and(
        eq(V.organizationId, organizationId),
        inArray(
          V.id,
          planned.map((r) => r.id),
        ),
      ),
    );
  const held = texts.filter((r) => {
    const { original, translation } = splitTranslation(r.text);
    return checkAutoReply({ rating: r.rating, text: original, translation }, "").hold.length > 0;
  }).length;
  if (!held)
    return "Les réponses à cette note partent seules sur Google : vérifiez dans ALTAIR la réponse prévue (modifiable ou annulable avant publication).";
  return alerted.length === 1
    ? "La réponse préparée ne part pas seule : cet avis demande votre relecture dans ALTAIR."
    : `${held > 1 ? `${held} de ces avis demandent` : "Un de ces avis demande"} votre relecture dans ALTAIR : la réponse préparée ne part pas seule.`;
}

/** Avis pas encore signalés dont le texte parle d'un sujet sensible. */
export async function sensitiveReviews(tx: Tx, organizationId: string, ids: string[]) {
  if (!ids.length) return [];
  const rows = await tx
    .select({ id: V.id, rating: V.rating, text: V.text })
    .from(V)
    .where(and(eq(V.organizationId, organizationId), inArray(V.id, ids), isNull(V.alertedAt)));
  return rows.map((x) => ({ id: x.id, topics: seriousTopics(x.rating, x.text) })).filter((x) => x.topics.length);
}

/** Pose l'alerte et rend les avis qui n'en avaient pas encore : jamais deux alertes pour le même avis. */
export async function markAlerted<T extends { id: string }>(tx: Tx, reviews: readonly T[]): Promise<T[]> {
  const marked = await tx
    .update(V)
    .set({ alertedAt: new Date() })
    .where(
      and(
        inArray(
          V.id,
          reviews.map((r) => r.id),
        ),
        isNull(V.alertedAt),
      ),
    )
    .returning({ id: V.id });
  return reviews.filter((r) => marked.some((m) => m.id === r.id));
}

export function sensitiveMessage(hit: { id: string; topics: string[] }[], estName: string, listHref: string) {
  const topics = [...new Set(hit.flatMap((x) => x.topics))].join(", ");
  const one = hit.length === 1;
  const href = one ? `/reputation/${hit[0]!.id}` : listHref;
  return {
    notice: {
      kind: "avis_alerte",
      title: one ? `Avis sensible (${topics}) : ${estName}` : `${hit.length} avis sensibles : ${estName}`,
      body: `Sujet repéré dans le texte : ${topics}. Aucune réponse automatique n'est publiée : à lire et traiter vous-même.`,
      href,
    },
    mail: {
      title: one ? `Avis sensible à lire : ${estName}` : `${hit.length} avis sensibles à lire : ${estName}`,
      what: one
        ? `Un avis qui parle d'un sujet sensible vient d'être enregistré pour ${estName}.`
        : `${hit.length} avis qui parlent de sujets sensibles viennent d'être enregistrés pour ${estName}.`,
      href,
      note: "Aucune réponse automatique n'est publiée sur ce type d'avis : lisez-le et répondez vous-même.",
    },
  };
}

export async function orgIsDemo(organizationId: string, dbx: DB) {
  const [o] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  return !!o?.isDemo;
}

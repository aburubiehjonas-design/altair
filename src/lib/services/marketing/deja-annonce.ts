/**
 * Ce que l'équipe a annoncé elle-même, à la main ou par une campagne du groupe (C04-365, C04-369). Lu à la préparation des
 * publications automatiques, puis relu juste avant leur envoi. Ne vérifie aucun droit : appelé par le planificateur.
 */
import { and, eq, gt, gte, inArray, or, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { HAND_SOURCES } from "@/lib/social/deja-dit";
import { addDaysIso, parisDay, parisInstant } from "@/lib/social/rules";

const S = schema.socialPosts,
  G = schema.googlePosts;

export interface HandPost {
  text: string;
  day: string;
}
/** Jours relus : la plus longue fenêtre d'un moment de l'année, et de la marge. */
const HAND_DAYS = 30;
const since = (now: Date) => parisInstant(addDaysIso(parisDay(now), -HAND_DAYS), "00:00");
const HAND = [...HAND_SOURCES];

/**
 * Publication parue mais encore visible sur au moins un réseau. Retirée partout, par une personne d'ici ou directement chez Meta,
 * elle n'annonce plus rien aux clients (C04-383).
 */
export const encoreVisible = sql<boolean>`NOT (
  EXISTS (SELECT 1 FROM jsonb_each(${S.external}) e WHERE e.value ? 'retiree')
  AND NOT EXISTS (SELECT 1 FROM jsonb_each(${S.external}) e WHERE e.value ? 'id' AND NOT e.value ? 'retiree'))`;

/** Instagram et Facebook : parues, programmées, ou encore à valider avant leur heure. */
export async function socialByHand(org: string, est: string, now: Date, dbx: DB): Promise<HandPost[]> {
  const rows = await dbx
    .select({ text: S.caption, at: S.scheduledAt })
    .from(S)
    .where(
      and(
        eq(S.organizationId, org),
        eq(S.establishmentId, est),
        inArray(S.source, HAND),
        gte(S.scheduledAt, since(now)),
        encoreVisible,
        or(
          inArray(S.status, ["publie", "partiel", "planifie"]),
          and(eq(S.status, "a_valider"), gt(S.scheduledAt, now)),
        ),
      ),
    );
  return rows.map((r) => ({ text: r.text, day: parisDay(r.at) }));
}

/** Actualités Google : parues ou programmées. */
export async function newsByHand(org: string, est: string, now: Date, dbx: DB): Promise<HandPost[]> {
  const rows = await dbx
    .select({ text: G.summary, at: G.scheduledFor })
    .from(G)
    .where(
      and(
        eq(G.organizationId, org),
        eq(G.establishmentId, est),
        inArray(G.source, HAND),
        gte(G.scheduledFor, since(now)),
        inArray(G.status, ["publie", "publishing", "planifie"]),
        // Retirée directement chez Google : même règle.
        sql`${G.googleState} IS DISTINCT FROM 'DELETED'`,
      ),
    );
  return rows.map((r) => ({ text: r.text, day: parisDay(r.at) }));
}

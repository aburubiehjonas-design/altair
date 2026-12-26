/**
 * Décisions graves sur le compte (audit 360° C07-055, 24/12/2026) : fermeture demandée ou annulée, restaurant ou société
 * effacé, direction transférée, archive complète téléchargée, accès de direction donné (C13-076). Avant, rien ne partait :
 * une session laissée ouverte suffisait pour programmer l'effacement de tout le compte, et le propriétaire ne l'apprenait qu'en rouvrant ALTAIR. Il reçoit maintenant la cloche, l'e-mail et le
 * téléphone (sujet « Sécurité du compte »), dans la transaction de la décision.
 */
import { and, eq, isNull } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { dispatchNotification } from "@/lib/services/core/notification-center";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export interface OwnerNotice {
  kind: string;
  title: string;
  /** Phrases complètes, sans le nom de la personne. */
  body: string;
  href: string;
}

/** Propriétaires actifs, avec accès à tous les restaurants. */
export async function ownersOf(tx: Tx | DB, organizationId: string): Promise<string[]> {
  const m = schema.memberships,
    u = schema.users;
  const rows = await tx
    .select({ id: u.id })
    .from(m)
    .innerJoin(u, eq(u.id, m.userId))
    .where(
      and(
        eq(m.organizationId, organizationId),
        eq(m.role, "owner"),
        eq(m.allEstablishments, true),
        isNull(u.disabledAt),
      ),
    );
  return rows.map((r) => r.id);
}

/** Prévient les propriétaires, et les autres personnes concernées s'il y en a (ancien propriétaire). */
export async function noticeOwners(
  tx: Tx | DB,
  organizationId: string,
  n: OwnerNotice,
  also: readonly string[] = [],
): Promise<void> {
  await dispatchNotification(tx, organizationId, [...(await ownersOf(tx, organizationId)), ...also], {
    category: "securite",
    ...n,
    // Fermeture demandée, annulée puis redemandée dans la foulée : chaque décision s'annonce.
    sansDoublon: true,
    // Sinon il suffirait de couper le sujet avant d'agir (C13-075).
    emailToujours: true,
    email: ({ firstName, link, cfg }) => ({
      subject: /ALTAIR/.test(n.title) ? n.title : `${n.title} (ALTAIR)`,
      text: [`Bonjour ${firstName},`, "", n.body, "", ...(link ? [link, ""] : []), cfg.senderName].join("\n"),
    }),
  });
}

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

const DELIE = {
  gmail: ["Boîte d'envoi débranchée d'ALTAIR", "Les e-mails ne partent plus de votre adresse.", "gmail"],
  cashpad: ["Caisse Cashpad débranchée d'ALTAIR", "Les ventes n'arrivent plus toutes seules.", "cashpad"],
  pennylane: [
    "Pennylane débranché d'ALTAIR",
    "Les factures et la banque lues chez Pennylane ont été retirées d'ALTAIR.",
    "pennylane",
  ],
  google: ["Compte Google débranché d'ALTAIR", "Les avis et les actualités ne sont plus suivis.", "google"],
  meta: ["Facebook et Instagram débranchés d'ALTAIR", "Les publications prévues ne partiront pas.", "meta"],
  club: ["Club des restaurants débranché d'ALTAIR", "Les nouvelles demandes de groupes n'arrivent plus.", "club"],
} as const;

/**
 * Compte relié débranché par un collègue (C16-263) : une panne s'annonçait, pas ce geste, et les ventes ou les avis cessaient
 * d'arriver sans que le propriétaire le sache. Rien pour celui qui l'a fait.
 */
export async function noticeDisconnected(
  tx: Tx | DB,
  ctx: { organizationId: string; userId: string },
  service: keyof typeof DELIE,
  establishmentId: string | null = null,
): Promise<void> {
  const others = (await ownersOf(tx, ctx.organizationId)).filter((id) => id !== ctx.userId);
  if (!others.length) return;
  const [title, effect, anchor] = DELIE[service];
  await dispatchNotification(tx, ctx.organizationId, others, {
    category: "connexions",
    kind: "connexion_retiree",
    title,
    body: `Un collègue l'a fait depuis ses réglages. ${effect} Si ce n'était pas voulu, reliez à nouveau ce compte.`,
    href: `/administration/connexions#cx-${anchor}`,
    establishmentId,
  });
}

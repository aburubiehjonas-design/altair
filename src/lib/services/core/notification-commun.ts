import { sql, and, eq, gte, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema } from "@/lib/db/pool";
import { type Permission, hasPermission, memberSubject, canAccessEstablishment } from "@/lib/auth/permissions";
import { ADDRESS_REFUSED } from "@/lib/mail/refus";
import { loadAccessContexts } from "@/lib/services/core/access";
import { type MailConfig } from "@/lib/services/core/mail";
import { DomainError } from "@/lib/errors";

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export const N = schema.notifications,
  D = schema.notificationDeliveries,
  P = schema.notificationPreferences,
  T = schema.notificationTemplates,
  S = schema.pushSubscriptions,
  O = schema.organizations;

export class NotificationError extends DomainError {}

export interface NotificationInput {
  /** Sujet du catalogue (planning, absences…) ou ancien `kind` (rangé dans son sujet). */
  category: string;
  /** Valeur de `notifications.kind` (par défaut : le sujet). */
  kind?: string;
  title: string;
  body?: string | null;
  href?: string | null;
  /** Restaurant concerné, sinon lu dans le lien (« ?e= ») : nommé dans l'alerte quand la société en a plusieurs. */
  establishmentId?: string | null;
  /**
   * Personne retenue au moment d'une saisie (qui a signalé la panne, qui a demandé le devis) : prévenue seulement si elle a
   * encore accès à ce restaurant. Les listes de `membersWith` sont déjà triées.
   */
  stillAt?: string;
  /** Contenu d'e-mail préparé par le module (sinon : modèle). Un modèle personnalisé par l'organisation l'emporte. */
  /** false : l'e-mail de cette notification part déjà autrement (boîte de l'organisation, liste de destinataires). */
  email?:
    | ((p: { firstName: string; link: string | null; cfg: MailConfig }) => { subject: string; text: string })
    | null
    | false;
  /** Modèle de SMS préparé par le module (variables {{…}} acceptées), sinon le modèle par défaut. Un modèle de l'organisation l'emporte. */
  sms?: string | null;
  /** Ne peut pas attendre la fin de la nuit (horaires changés pour aujourd'hui ou demain matin). */
  nightOk?: boolean;
  /** Compte modifié : l'e-mail part même si ce sujet est coupé, sinon il suffirait de le couper avant de changer le compte. */
  emailToujours?: boolean;
  /**
   * Réponse que la personne attend (bulletin, document, acompte) : par e-mail quand elle n'a relié aucun téléphone, sinon elle ne
   * l'apprenait qu'en ouvrant ALTAIR (C16-339). Avec un téléphone, seulement si elle a choisi l'e-mail pour ce sujet.
   */
  emailSansTelephone?: boolean;
  /** L'action qui prévient a déjà écarté les doublons (alerte sanitaire) : un texte identique annonce un nouvel écart. */
  sansDoublon?: boolean;
  /** Parmi les destinataires, ceux qui la gardent dans la cloche seulement (en congé, un collègue présent est prévenu : `leavePlan`). */
  bellOnly?: readonly string[];
  /** Parmi les destinataires, ceux dont le téléphone vient de sonner pour la même nouvelle : l'alerte s'affiche sans bruit. */
  sansSon?: ReadonlySet<string>;
  /** Rappel de la semaine d'un restaurant : sa clé, retrouvée même si le restaurant change de nom (notification-rappel.ts). */
  rappel?: string;
}
export interface DispatchResult {
  inApp: number;
  email: number;
  push: number;
  sms: number;
  /** Personnes qui ont déjà reçu la même il y a moins de dix minutes. */
  repeated?: number;
}
/** Quelqu'un l'a reçue (ou l'avait déjà) : un rappel peut être noté comme fait. Faux si le sujet est coupé par tous. */
export const reachedSomeone = (r: DispatchResult) => r.inApp + r.email + r.push + (r.repeated ?? 0) > 0;

const NOBODY = new Error("Personne n'a reçu ce rappel.");
/** Dans `ifSomeoneTold` : arrête et annule tout si le rappel n'a atteint personne. */
export function mustReach(r: DispatchResult) {
  if (!reachedSomeone(r)) throw NOBODY;
}
/**
 * Rappel et sa marque « déjà rappelé » d'un seul tenant : quand personne ne le reçoit (sujet coupé par tous, aucun responsable),
 * rien n'est écrit, ni marque ni ligne d'historique à chaque passe, et l'alerte précédente reste non lue. Rend false dans ce cas.
 */
export const ifSomeoneTold = (dbx: DB, send: (tx: Tx) => Promise<boolean>): Promise<boolean> =>
  dbx.transaction(send).catch((e: unknown) => {
    if (e === NOBODY) return false;
    throw e;
  });

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;
export const maskPhone = (p: string) => `${p.slice(0, 3)} •• •• ${p.slice(-2)}`;
export const appUrlFallback = () =>
  process.env.APP_URL
    ? process.env.APP_URL.replace(/\/$/, "")
    : process.env.ALTAIR_DOMAIN && /^[a-z0-9.-]+$/i.test(process.env.ALTAIR_DOMAIN)
      ? `https://${process.env.ALTAIR_DOMAIN}`
      : null;

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Bonnes nouvelles à la chaîne : une sonnerie par heure au plus. */
const CALM_MS = 60 * 60_000;

/**
 * Bonnes nouvelles sans rien à décider (réservation confirmée pour un autre jour, document signé) : un samedi, quarante
 * réservations en ligne faisaient quarante sonneries. Rend, parmi ces personnes, celles dont le téléphone a déjà sonné pour la
 * même nouvelle il y a moins d'une heure : elles gardent la suite dans la cloche (`bellOnly`, C16-358). Cloche coupée : absente
 * d'ici, donc toujours prévenue sur son téléphone.
 */
export async function rangLately(
  dbx: DB | Tx,
  organizationId: string,
  userIds: readonly string[],
  what: { kind: string; establishmentId?: string },
): Promise<string[]> {
  if (!userIds.length) return [];
  const rows = await dbx
    .selectDistinct({ id: N.userId })
    .from(D)
    .innerJoin(N, eq(N.id, D.notificationId))
    .where(
      and(
        eq(D.organizationId, organizationId),
        eq(D.channel, "push"),
        inArray(D.status, ["en_attente", "envoye"]),
        inArray(D.userId, [...userIds]),
        gte(D.createdAt, new Date(Date.now() - CALM_MS)),
        eq(N.kind, what.kind),
        what.establishmentId ? sql`position(${`e=${what.establishmentId}`} in ${N.href}) > 0` : undefined,
      ),
    );
  return rows.map((x) => x.id);
}

/** Après un refus définitif, l'adresse est laissée tranquille ce temps-là, puis essayée de nouveau. */
const REFUSED_REST_MS = 3 * 86_400_000;

/**
 * Personnes dont l'adresse vient d'être refusée pour de bon (C16-150) : leur écrire quand même à chaque alerte use la limite d'envoi
 * et la réputation de la boîte, pour tous les autres. Une adresse corrigée, ou un e-mail passé depuis, rouvre l'envoi aussitôt.
 */
export async function refusedAddresses(
  dbx: DB | Tx,
  organizationId: string,
  people: readonly { id: string; email: string }[],
  now: Date,
): Promise<Set<string>> {
  const E = schema.emailOutbox;
  const key = (email: string) => email.trim().toLowerCase();
  const rows = await dbx
    .selectDistinct({ to: sql<string>`lower(${E.toEmail})` })
    .from(E)
    .where(
      and(
        eq(E.organizationId, organizationId),
        eq(E.status, "echec"),
        eq(E.lastError, ADDRESS_REFUSED),
        gte(E.createdAt, new Date(now.getTime() - REFUSED_REST_MS)),
        inArray(
          sql`lower(${E.toEmail})`,
          people.map((p) => key(p.email)),
        ),
        sql`not exists (select 1 from ${E} later where later.organization_id = ${organizationId} and later.status = 'envoye'
          and lower(later.to_email) = lower(${E.toEmail}) and later.created_at > ${E.createdAt})`,
      ),
    );
  const to = new Set(rows.map((r) => r.to));
  return new Set(people.filter((p) => to.has(key(p.email))).map((p) => p.id));
}

/** Membres actifs ayant un droit (et l'accès à l'établissement, s'il est donné) : destinataires d'une notification d'équipe. */
export async function membersWith(
  dbx: DB | Tx,
  organizationId: string,
  /** Un droit, ou plusieurs tous exigés (agir et ouvrir la page de l'alerte). */
  permission: Permission | readonly Permission[],
  establishmentId?: string | null,
  exceptUserId?: string | null,
): Promise<string[]> {
  const rows = await dbx
    .select({
      u: schema.memberships.userId,
      role: schema.memberships.role,
      permissionsAdded: schema.memberships.permissionsAdded,
      permissionsRemoved: schema.memberships.permissionsRemoved,
    })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(and(eq(schema.memberships.organizationId, organizationId), isNull(schema.users.disabledAt)));
  const needed = typeof permission === "string" ? [permission] : permission;
  const able = rows.flatMap((r) => {
    const subject = memberSubject(r);
    return r.u !== exceptUserId && needed.every((p) => hasPermission(subject, p)) ? [r.u] : [];
  });
  if (!establishmentId) return able;
  // Tous d'un coup : lus un par un, 40 responsables faisaient jusqu'à 80 lectures à chaque alerte.
  const access = await loadAccessContexts(able, organizationId, dbx as DB);
  return able.filter((u) => {
    const c = access.get(u);
    return !!c && canAccessEstablishment(c, establishmentId);
  });
}
export const NO_BOX = "Aucune boîte d'envoi : reliez votre boîte Gmail (Réglages › Connexions).";
export const MAIL_LIMIT = "Limite d'envoi de la boîte ALTAIR atteinte à ce moment-là.";
export const BAD_ADDRESS = "Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).";
export const validEmail = (email: string) => z.string().email().safeParse(email.trim()).success;

/* ──────────────── Préférences (chaque personne pour elle-même) ──────────────── */

/** Un appareil retiré est signalé deux semaines dans les réglages de la personne. */
export const LOST_DEVICE_DAYS = 14;

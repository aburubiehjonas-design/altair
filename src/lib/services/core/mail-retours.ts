/**
 * E-mails partis de la boîte d'ALTAIR et jamais remis (C16-142) : l'avis de non-remise est relu à chaque passe du planificateur
 * et l'e-mail passe en échec. Les écrans qui lisent la file le disent alors seuls : commande à transmettre autrement, adresse à
 * corriger dans « Mes notifications ». La boîte Gmail d'un restaurant n'est jamais lue : ses avis arrivent chez lui.
 */
import { and, count, desc, eq, gt, inArray, isNotNull, isNull, lte, notInArray, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import type { fetchBounceSources } from "@/lib/mail/imap-inbox";
import { ADDRESS_REFUSED } from "@/lib/mail/refus";
import { readBounce } from "@/lib/mail/retours";
import { STALE_DAYS, STALE_REASON, platformInboxBox } from "@/lib/services/core/mail";
import { mailKindLabel } from "@/lib/mail/kinds";
import { organisationOuverte } from "@/lib/services/core/access";
import { formatPhone } from "@/lib/contact";
import { leadHref } from "@/lib/commercial/rules";
import { reservationNoticeHref } from "@/lib/reservations/links";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { ifSomeoneTold, membersWith, mustReach } from "@/lib/services/core/notification-commun";
import { authorOrTeam } from "@/lib/services/core/notification-reglages";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export interface FailedMail {
  id: string;
  org: string;
  kind: string;
  to: string;
  request: string | null;
}
const LOOKBACK_MS = 3 * 86_400_000;

/** Sans isolation des restaurants (RLS) : traitement de la plateforme qui traverse les organisations (ADR-180). */
export const runBounces = (now = new Date(), fetcher?: typeof fetchBounceSources, dbx: DB = defaultDb) =>
  withoutTenant(async () => {
    const O = schema.emailOutbox;
    const since = new Date(now.getTime() - LOOKBACK_MS);
    const [any] = await dbx
      .select({ id: O.id })
      .from(O)
      .where(and(eq(O.status, "envoye"), gt(O.sentAt, since)))
      .limit(1);
    const box = any ? await platformInboxBox() : null;
    if (!box) return 0;
    const fetch = fetcher ?? (await import("@/lib/mail/imap-inbox")).fetchBounceSources;
    let refused = 0;
    for (const source of await fetch(box, since)) {
      const b = readBounce(source);
      if (!b) continue;
      try {
        refused += await dbx.transaction(async (tx) => {
          const [mail] = await tx
            .update(O)
            .set({ status: "echec", lastError: b.reason })
            .where(and(eq(O.id, b.mailId), eq(O.status, "envoye")))
            .returning({ id: O.id, org: O.organizationId, kind: O.kind, to: O.toEmail, request: O.signatureRequestId });
          if (mail) await tellUndelivered(tx, mail, b.reason);
          return mail ? 1 : 0;
        });
      } catch (e) {
        // Un avis en erreur n'empêche pas de traiter les autres ; il sera relu à la passe suivante.
        console.error("[mail] avis de non-remise", e);
        (await import("@/lib/mail/imap-inbox")).rereadBounces();
      }
    }
    return refused;
  });

export const ABANDONED_TITLE = "Des e-mails ne sont jamais partis";
/** Rien à refaire : un essai, un code ou un lien que la personne redemande elle-même. */
const NOT_MISSED = ["test", "campagne_test", "signature_code", "mot_de_passe_plateforme"];
const DAY_MS = 86_400_000;

/**
 * E-mails abandonnés après 7 jours de file (C16-224) : invitation, planning ou document à signer disparaissaient sans un mot.
 * Un seul message par restaurant et par jour au plus, qui compte ceux abandonnés depuis le précédent ; l'heure d'abandon se
 * déduit de celle de l'écriture. Les notifications n'y sont pas : la personne les a déjà dans la cloche.
 */
export async function tellAbandonedMails(now = new Date(), dbx: DB = defaultDb): Promise<number> {
  const O = schema.emailOutbox,
    D = schema.notificationDeliveries;
  const staleAt = (since: number) => new Date(since - STALE_DAYS * DAY_MS);
  const lost = (since: number) =>
    and(
      eq(O.status, "echec"),
      sql`starts_with(${O.lastError}, ${STALE_REASON})`,
      notInArray(O.kind, NOT_MISSED),
      gt(O.createdAt, staleAt(since)),
      lte(O.createdAt, staleAt(now.getTime())),
      sql`not exists (select 1 from ${D} d where d.email_outbox_id = ${O.id})`,
    );
  const window = now.getTime() - 2 * DAY_MS;
  const orgs = await dbx
    .selectDistinct({ id: O.organizationId })
    .from(O)
    .where(and(lost(window), organisationOuverte(O.organizationId)));
  let n = 0;
  for (const { id } of orgs) {
    try {
      const told = await ifSomeoneTold(dbx, async (tx) => {
        // Deux passages en même temps : un seul prévient.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`emails_abandonnes:${id}`}))`);
        const [last] = await tx
          .select({ at: D.createdAt })
          .from(D)
          .where(and(eq(D.organizationId, id), eq(D.title, ABANDONED_TITLE), gt(D.createdAt, new Date(window))))
          .orderBy(desc(D.createdAt))
          .limit(1);
        if (last && last.at.getTime() > now.getTime() - DAY_MS) return false;
        const rows = await tx
          .select({ kind: O.kind, n: count() })
          .from(O)
          .where(and(eq(O.organizationId, id), lost(last?.at.getTime() ?? window)))
          .groupBy(O.kind)
          .orderBy(desc(count()), O.kind);
        if (!rows.length) return false;
        const total = rows.reduce((s, r) => s + r.n, 0);
        const list = rows.map((r) => `${mailKindLabel(r.kind)}${r.n > 1 ? ` (${r.n})` : ""}`);
        const r = await dispatchNotification(tx, id, await membersWith(tx, id, "connect.manage", null), {
          category: "connexions",
          kind: "emails_abandonnes",
          title: ABANDONED_TITLE,
          body: `${total > 1 ? `${total} e-mails abandonnés` : "1 e-mail abandonné"} après ${STALE_DAYS} jours d'attente : ${list.join(", ")}. Prévenez ces personnes autrement, ou refaites l'envoi.`,
          href: "/equipe/emails",
          // Par la boîte qui ne marche pas : cet e-mail attendrait à son tour.
          email: false,
        });
        mustReach(r);
        return true;
      });
      if (told) n++;
    } catch (e) {
      console.error("[mail] e-mails abandonnés", id, e);
    }
  }
  return n;
}

/**
 * Personne ne regarde la file d'envoi : celui qui a invité, ou envoyé un document à signer, attendait une réponse qui ne
 * viendrait jamais. Appelé pour un refus immédiat (deliverOutbox) comme pour un avis reçu après coup.
 */
export async function tellUndelivered(tx: Tx, mail: FailedMail, reason: string) {
  // Notification d'une personne : elle l'a déjà dans ALTAIR, seule son adresse est à corriger.
  if (await tellOwner(tx, mail, reason)) return;
  if (mail.kind === "invitation") await tellInviter(tx, mail, reason);
  if (mail.kind === "planning") await tellPlanner(tx, mail, reason);
  if (mail.kind.startsWith("reservation_")) await tellHost(tx, mail, reason);
  if (mail.kind === "groupe_demande") await tellGroupHost(tx, mail, reason);
  if (mail.kind === "demande_avoir") await tellBuyer(tx, mail, reason);
  if (mail.kind === "commande_fournisseur") await tellOrderer(tx, mail, reason);
  if (mail.kind === "dossier_controle_lien") await tellSharer(tx, mail, reason);
  if (mail.kind === "abonnement") await tellBilling(tx, mail, reason);
  // Les relances repartent à la même adresse : une seule alerte par envoi du document.
  if (mail.kind === "signature_demande" && mail.request) await tellSender(tx, mail.org, mail.request, reason);
}

/**
 * E-mail de l'abonnement (facture, refus de la banque, fin de la période gratuite) jamais reçu par le membre (C16-159) : la
 * facture passait pour annoncée et partait au prélèvement. Le fondateur le voit sur la fiche du client et par e-mail ; les
 * propriétaires l'apprennent dans la cloche. L'e-mail part de la boîte d'ALTAIR : le client se retrouve par son adresse.
 */
async function tellBilling(tx: Tx, mail: FailedMail, reason: string) {
  const B = schema.billingAccounts,
    I = schema.billingInvoices,
    X = schema.billingMandates,
    M = schema.memberships,
    U = schema.users,
    O = schema.emailOutbox;
  const to = mail.to.trim().toLowerCase();
  const [sent] = await tx.select({ subject: O.subject }).from(O).where(eq(O.id, mail.id));
  const accounts = await tx
    .select({ org: B.organizationId })
    .from(B)
    .where(
      sql`exists (select 1 from ${I} where ${I.organizationId} = ${B.organizationId} and lower(${I.buyer} ->> 'email') = ${to}
          and position(${I.number} in ${sent?.subject ?? ""}) > 0)
        or (not exists (select 1 from ${I} where position(${I.number} in ${sent?.subject ?? ""}) > 0) and (
          exists (select 1 from ${X} where ${X.organizationId} = ${B.organizationId} and lower(${X.email}) = ${to})
          or exists (select 1 from ${M} join ${U} on ${U.id} = ${M.userId} where ${M.organizationId} = ${B.organizationId}
            and ${M.role} = 'owner' and lower(${U.email}) = ${to})))`,
    );
  const { raiseAlert } = await import("@/lib/services/billing/accounts");
  const { ownersOf } = await import("@/lib/services/account/owner-notices");
  for (const { org } of accounts) {
    await raiseAlert(
      tx,
      org,
      `E-mail non reçu par ce membre : « ${sent?.subject ?? "abonnement"} ». ${reason} Prévenez-le autrement avant tout prélèvement.`,
    );
    // Une seule alerte non lue : la dernière.
    await settleNotifications(tx, org, { kinds: ["abonnement_non_remis"] });
    await dispatchNotification(tx, org, await ownersOf(tx, org), {
      category: "systeme",
      kind: "abonnement_non_remis",
      title: "Un e-mail de votre abonnement n'est pas arrivé",
      body: `« ${sent?.subject ?? "Abonnement"} » : ${reason} Tout est dans Réglages › Abonnement. Pour corriger l'adresse, écrivez à l'assistance.`,
      href: "/administration/abonnement",
      email: false,
    });
  }
}

const OWN_ADDRESS_TITLE = "Vos e-mails d'ALTAIR n'arrivent pas";
const OWN_ADDRESS_AGAIN_MS = 30 * 86_400_000;

/** E-mails écrits à un membre sans passer par le centre : rapport du mois, objectifs, avis, sécurité du compte… (C16-352). */
const TO_MEMBER = new Set([
  "rapport_marketing",
  "objectif_analyses",
  "avis_alerte",
  "acces_groupe",
  "alerte_securite",
  "app_install",
  "telephone_perdu",
]);
/** Le membre de la société qui a cette adresse. */
async function memberAt(tx: Tx, mail: FailedMail) {
  const U = schema.users,
    M = schema.memberships;
  const [u] = await tx
    .select({ id: U.id, email: U.email })
    .from(U)
    .innerJoin(M, and(eq(M.userId, U.id), eq(M.organizationId, mail.org)))
    .where(and(isNull(U.disabledAt), sameAddress(U.email, mail.to)))
    .limit(1);
  return u ?? null;
}

/**
 * E-mail d'une notification : vrai, et la personne apprend une fois par mois au plus que son adresse est refusée (C16-149). Avant,
 * seule la page de ses réglages le disait, et chaque alerte par e-mail se perdait sans qu'elle le sache.
 */
async function tellOwner(tx: Tx, mail: FailedMail, reason: string): Promise<boolean> {
  const D = schema.notificationDeliveries,
    U = schema.users;
  const [byCentre] = await tx
    .select({ id: U.id, email: U.email })
    .from(D)
    .innerJoin(U, eq(U.id, D.userId))
    .where(and(eq(D.organizationId, mail.org), eq(D.emailOutboxId, mail.id)))
    .limit(1);
  const who = byCentre ?? (TO_MEMBER.has(mail.kind) ? await memberAt(tx, mail) : null);
  if (!who) return false;
  const address = mail.to.trim().toLowerCase();
  // Adresse changée depuis, ou boîte pleine : rien à corriger.
  if (reason !== ADDRESS_REFUSED || who.email.trim().toLowerCase() !== address) return true;
  const [told] = await tx
    .select({ id: D.id })
    .from(D)
    .where(
      and(
        eq(D.organizationId, mail.org),
        eq(D.userId, who.id),
        eq(D.title, OWN_ADDRESS_TITLE),
        gt(D.createdAt, new Date(Date.now() - OWN_ADDRESS_AGAIN_MS)),
      ),
    )
    .limit(1);
  if (!told)
    await dispatchNotification(tx, mail.org, [who.id], {
      category: "systeme",
      kind: "adresse_refusee",
      title: OWN_ADDRESS_TITLE,
      body: `${address} : cette adresse est refusée. Corrigez-la dans votre profil pour recevoir vos e-mails.`,
      href: "/profil",
      email: false,
    });
  return true;
}

/**
 * Planning parti à l'adresse de la fiche (salarié sans accès, les autres ont la cloche) : il ne savait pas ses horaires et le
 * responsable le croyait prévenu (C16-146). Sans l'adresse : tous ceux qui tiennent le planning ne la voient pas.
 */
async function tellPlanner(tx: Tx, mail: FailedMail, reason: string) {
  const E = schema.employees,
    W = schema.planningWeeks;
  const [e] = await tx
    .select({ id: E.id, first: E.firstName, last: E.lastName, est: E.establishmentId })
    .from(E)
    .where(and(eq(E.organizationId, mail.org), isNull(E.archivedAt), sameAddress(E.email, mail.to)))
    .limit(1);
  if (!e) return;
  const [week] = await tx
    .select({ by: W.publishedBy })
    .from(W)
    .where(and(eq(W.organizationId, mail.org), eq(W.establishmentId, e.est), isNotNull(W.publishedAt)))
    .orderBy(desc(W.publishedAt))
    .limit(1);
  const managers = await membersWith(tx, mail.org, "team.manage", e.est);
  const to = await authorOrTeam(tx, mail.org, week?.by, managers);
  if (!to.length) return;
  await dispatchNotification(tx, mail.org, to, {
    category: "planning",
    kind: "planning_non_remis",
    establishmentId: e.est,
    title: `Planning non remis à ${`${e.first} ${e.last}`.trim()}`,
    body: `${reason} Corrigez l'e-mail sur sa fiche : les horaires publiés y repartent aussitôt.`,
    href: `/equipe/${e.id}`,
    emailSansTelephone: true,
  });
}

/** « : Nom, » : même forme que les autres alertes de réservation, l'effacement d'un client la retrouve (customers.ts). */
export const undeliveredTitle = (r: { name: string; covers: number }) =>
  `Réservation sans e-mail reçu : ${r.name}, ${r.covers} pers.`;

/** Le client n'a pas reçu la réponse du restaurant (confirmée, modifiée, annulée) : il faut l'appeler (C16-147). */
async function tellHost(tx: Tx, mail: FailedMail, reason: string) {
  if (mail.kind === "reservation_liste_attente") return tellWaitlist(tx, mail, reason);
  const R = schema.reservations;
  const [r] = await tx
    .select({
      est: R.establishmentId,
      day: R.day,
      time: R.time,
      name: R.name,
      covers: R.covers,
      phone: R.phone,
      status: R.status,
    })
    .from(R)
    .where(and(eq(R.organizationId, mail.org), gt(R.startsAt, new Date()), sameAddress(R.email, mail.to)))
    .orderBy(desc(R.updatedAt))
    .limit(1);
  if (!r) return;
  const hosts = await membersWith(tx, mail.org, "reservations.manage", r.est);
  if (!hosts.length) return;
  const day = r.day.split("-").reverse().join("/");
  // Encore confirmée : corriger l'adresse suffit, la confirmation y part (C16-350).
  const again = r.status === "confirmee";
  const todo = r.phone
    ? `Appelez le client pour le prévenir${again ? ", ou corrigez son adresse : la confirmation y repart" : ""}.`
    : `Aucun téléphone n'est noté : ${again ? "corrigez l'adresse, la confirmation y repart" : "vérifiez l'adresse"}.`;
  await dispatchNotification(tx, mail.org, hosts, {
    category: "reservations",
    kind: "reservation_non_remise",
    establishmentId: r.est,
    title: undeliveredTitle(r),
    body: `${day} à ${r.time.replace(":", " h ")}. ${reason} ${todo}`,
    href: reservationNoticeHref(r.est, r.day),
  });
}

/** Accusé de réception d'une demande de groupe jamais reçu : le devis partirait à la même adresse, et le client serait perdu. */
async function tellGroupHost(tx: Tx, mail: FailedMail, reason: string) {
  const L = schema.leads;
  const [l] = await tx
    .select({ id: L.id, est: L.establishmentId, guests: L.guests, phone: L.phone })
    .from(L)
    .where(and(eq(L.organizationId, mail.org), eq(L.source, "site"), sameAddress(L.email, mail.to)))
    .orderBy(desc(L.createdAt))
    .limit(1);
  if (!l) return;
  const hosts = await membersWith(tx, mail.org, ["quotes.manage", "reservations.view"], l.est);
  if (!hosts.length) return;
  await dispatchNotification(tx, mail.org, hosts, {
    category: "reservations",
    kind: "groupe_non_remise",
    establishmentId: l.est,
    // Sans le nom : l'effacement d'un client ne retouche que les titres de réservation (customers.ts).
    title: `Demande de groupe, e-mail non reçu${l.guests ? ` : ${l.guests} pers.` : ""}`,
    body: `${reason} ${l.phone ? "Appelez cette personne avant d'envoyer un devis." : "Aucun téléphone n'est noté : vérifiez l'adresse avant d'envoyer un devis."}`,
    href: leadHref(l.est, l.id),
  });
}

/** Table libérée proposée à une personne en attente qui n'a rien reçu : la place restait promise sans que personne ne vienne (C16-148). */
async function tellWaitlist(tx: Tx, mail: FailedMail, reason: string) {
  const W = schema.reservationWaitlist;
  const [w] = await tx
    .select({ est: W.establishmentId, day: W.day, time: W.offeredTime, name: W.name, covers: W.covers, phone: W.phone })
    .from(W)
    .where(
      and(
        eq(W.organizationId, mail.org),
        eq(W.status, "proposee"),
        sql`${W.day} >= (now() at time zone 'Europe/Paris')::date`,
        sameAddress(W.email, mail.to),
      ),
    )
    .orderBy(desc(W.offeredAt))
    .limit(1);
  if (!w) return;
  const hosts = await membersWith(tx, mail.org, "reservations.manage", w.est);
  if (!hosts.length) return;
  await dispatchNotification(tx, mail.org, hosts, {
    category: "reservations",
    kind: "reservation_non_remise",
    establishmentId: w.est,
    title: `Réservation proposée, e-mail non reçu : ${w.name}, ${w.covers} pers.`,
    body: `Liste d'attente du ${w.day.split("-").reverse().join("/")}${w.time ? ` à ${w.time.replace(":", " h ")}` : ""}. ${reason} ${w.phone ? "Appelez cette personne pour lui proposer la table." : "Aucun téléphone n'est noté : proposez la table à quelqu'un d'autre."}`,
    href: reservationNoticeHref(w.est, w.day),
  });
}

const sameAddress = (column: AnyPgColumn, to: string) => sql`lower(${column}) = ${to.trim().toLowerCase()}`;

/**
 * Demande d'avoir ou relance qui n'a joint aucune des boîtes du fournisseur (C16-145) : la page la disait « envoyée » et
 * l'avoir n'arrivait jamais. Rien si une autre adresse du même envoi l'a reçue, ou si la demande est soldée.
 */
async function tellBuyer(tx: Tx, mail: FailedMail, reason: string) {
  const C = schema.creditRequests,
    S = schema.suppliers,
    O = schema.emailOutbox;
  const [r] = await tx
    .select({ id: C.id, number: C.number, by: C.createdBy, est: C.establishmentId, supplier: S.name })
    .from(O)
    .innerJoin(C, and(eq(C.organizationId, O.organizationId), sql`position(${C.number} || ' ' in ${O.subject}) > 0`))
    .innerJoin(S, eq(S.id, C.supplierId))
    .where(
      and(
        eq(O.id, mail.id),
        eq(O.organizationId, mail.org),
        inArray(C.status, ["sent", "partial"]),
        sql`not exists (select 1 from ${O} o2 where o2.organization_id = ${O.organizationId} and o2.subject = ${O.subject}
          and o2.created_at = ${O.createdAt} and o2.status <> 'echec')`,
      ),
    );
  if (!r) return;
  const buyers = await membersWith(tx, mail.org, "purchases.manage", r.est);
  const to = await authorOrTeam(tx, mail.org, r.by, buyers);
  if (!to.length) return;
  await dispatchNotification(tx, mail.org, to, {
    category: "achats",
    kind: "avoir_non_remis",
    establishmentId: r.est,
    title: `Demande d'avoir ${r.number} non remise à ${r.supplier}`,
    body: `${mail.to} : ${reason} Corrigez l'e-mail du fournisseur, puis relancez-le.`,
    href: `/achats/avoirs/${r.id}`,
  });
}

const JUST_SENT_MS = 3_600_000;

/**
 * Bon de commande qui n'a joint aucune des boîtes du fournisseur (C16-253) : seule la page Achats le disait, et la marchandise
 * n'arrivait pas. Celui qui l'a envoyé, sinon les acheteurs du restaurant. Rien si une autre adresse du même envoi est encore en
 * file ou l'a reçu, ni pour une commande confirmée, livrée, annulée ou renvoyée depuis.
 */
async function tellOrderer(tx: Tx, mail: FailedMail, reason: string) {
  const P = schema.purchaseOrders,
    S = schema.suppliers,
    O = schema.emailOutbox,
    A = schema.auditLog;
  const [r] = await tx
    .select({
      id: P.id,
      number: P.number,
      est: P.establishmentId,
      day: P.expectedDate,
      at: P.emailedAt,
      supplier: S.name,
      phone: S.phone,
    })
    .from(P)
    .innerJoin(S, eq(S.id, P.supplierId))
    .where(
      and(
        eq(P.organizationId, mail.org),
        eq(P.status, "sent"),
        sql`${mail.id}::uuid = any(${P.emailOutboxIds})`,
        sql`not exists (select 1 from ${O} where ${O.id} = any(${P.emailOutboxIds}) and ${O.status} <> 'echec')`,
      ),
    );
  if (!r) return;
  const phone = formatPhone(r.phone) || r.phone;
  const [sent] = await tx
    .select({ by: A.userId })
    .from(A)
    .where(
      and(
        eq(A.organizationId, mail.org),
        eq(A.entityType, "purchase_order"),
        eq(A.entityId, r.id),
        eq(A.action, "purchase_order.email"),
      ),
    )
    .orderBy(desc(A.createdAt))
    .limit(1);
  const buyers = await membersWith(tx, mail.org, "purchases.manage", r.est);
  const to = await authorOrTeam(tx, mail.org, sent?.by, buyers);
  if (!to.length) return;
  await dispatchNotification(tx, mail.org, to, {
    category: "achats",
    kind: "commande_non_remise",
    establishmentId: r.est,
    title: `Commande ${r.number ?? ""} non remise à ${r.supplier}`.replace("  ", " "),
    body: `Livraison prévue le ${r.day.split("-").reverse().join("/")}. ${reason} ${phone ? `Appelez le fournisseur au ${phone}` : "Transmettez-lui le bon autrement"}, puis corrigez son e-mail.`,
    href: `/achats/commandes/${r.id}`,
    // Commande passée après le service pour le lendemain : la personne vient de l'envoyer, demain matin serait trop tard.
    nightOk: !!r.at && Date.now() - r.at.getTime() < JUST_SENT_MS,
  });
}

/** Celui qui a envoyé le document, sinon les responsables. Sans l'adresse ni le nom du document : certains droits ne les voient pas. */
async function tellSender(tx: Tx, org: string, requestId: string, reason: string) {
  const S = schema.signatureRequests,
    E = schema.employees;
  const [r] = await tx
    .select({
      by: S.createdBy,
      est: S.establishmentId,
      id: E.id,
      first: E.firstName,
      last: E.lastName,
      userId: E.userId,
    })
    .from(S)
    .innerJoin(E, eq(E.id, S.employeeId))
    .where(and(eq(S.id, requestId), eq(S.organizationId, org), eq(S.status, "en_attente")));
  if (!r) return;
  const managers = await membersWith(tx, org, "team.manage", r.est, r.userId);
  const to = await authorOrTeam(tx, org, r.by, managers);
  if (!to.length) return;
  await dispatchNotification(tx, org, to, {
    category: "documents_rh",
    kind: "signature_non_remise",
    title: `Document à signer non remis à ${`${r.first} ${r.last}`.trim()}`,
    body: `${reason} Corrigez l'e-mail sur sa fiche, le document y repart. S'il est juste, renvoyez le document.`,
    href: `/equipe/${r.id}?onglet=documents`,
    emailSansTelephone: true,
  });
}

/**
 * Dossier de contrôle jamais reçu par le contrôleur (C16-184) : l'écran avait dit « Lien envoyé » et personne n'apprenait le
 * refus, contrôleur en salle. Accès et e-mail naissent dans la même écriture : même heure. Rien si l'accès a été coupé.
 */
async function tellSharer(tx: Tx, mail: FailedMail, reason: string) {
  const S = schema.inspectionShares,
    O = schema.emailOutbox;
  const [s] = await tx
    .select({ by: S.createdBy, est: S.establishmentId, code: S.inspectorCode })
    .from(S)
    .innerJoin(O, and(eq(O.organizationId, S.organizationId), eq(O.createdAt, S.createdAt)))
    .where(
      and(
        eq(O.id, mail.id),
        eq(S.organizationId, mail.org),
        eq(S.scope, "administratif"),
        isNull(S.revokedAt),
        sameAddress(S.label, mail.to),
      ),
    )
    .limit(1);
  if (!s?.by) return;
  await dispatchNotification(tx, mail.org, [s.by], {
    category: "systeme",
    kind: "dossier_non_remis",
    establishmentId: s.est,
    title: "Dossier de contrôle non reçu par le contrôleur",
    body: `${mail.to} : ${reason} Donnez-lui un nouvel accès, ou montrez-lui le QR code.`,
    href: `/administratif/controles/${s.code}?e=${s.est}`,
    emailSansTelephone: true,
  });
}

async function tellInviter(tx: Tx, mail: FailedMail, reason: string) {
  const I = schema.accountInvites,
    U = schema.users,
    E = schema.employees;
  const [invite] = await tx
    .select({ by: I.createdBy, userId: U.id, name: U.displayName, employee: E.id, est: E.establishmentId })
    .from(I)
    .innerJoin(U, eq(U.id, I.userId))
    .leftJoin(E, and(eq(E.userId, U.id), eq(E.organizationId, mail.org), isNull(E.archivedAt)))
    .where(
      and(
        eq(I.organizationId, mail.org),
        eq(I.purpose, "invite"),
        isNull(I.usedAt),
        sql`lower(${U.email}) = ${mail.to.toLowerCase()}`,
      ),
    )
    .orderBy(desc(I.createdAt))
    .limit(1);
  if (!invite || invite.by === invite.userId) return;
  // Celui qui a invité, sinon ceux qui peuvent refaire l'invitation : parti depuis, plus personne ne l'apprenait (C16-270).
  const able = await membersWith(
    tx,
    mail.org,
    invite.employee ? "team.manage" : "members.manage",
    invite.est,
    invite.userId,
  );
  const to = await authorOrTeam(tx, mail.org, invite.by, able);
  if (!to.length) return;
  await dispatchNotification(tx, mail.org, to, {
    category: "systeme",
    kind: "invitation_non_remise",
    title: `Invitation non remise à ${invite.name}`,
    // L'adresse en tête : elle sert à reconnaître l'invitation une fois l'adresse corrigée (notification-settle.ts).
    body: `${mail.to.toLowerCase()} : ${reason} Vérifiez l'adresse, puis renvoyez l'invitation.`,
    href: invite.employee ? `/equipe/${invite.employee}` : "/administration/membres",
  });
}

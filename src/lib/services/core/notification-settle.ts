import { CLE_RAPPEL_FIN_JOURS } from "@/lib/pennylane/fin-de-cle";
import { inArray, sql, type SQL } from "drizzle-orm";
import { GOOGLE_ACCOUNT_PROVIDER } from "@/lib/services/account/google-account";
import { META_PROVIDER } from "@/lib/services/marketing/social-commun";
import { GOOGLE_LISTING_PROVIDER } from "@/lib/services/marketing/google-review-cleanup";
import { LISTING_PHOTO_GONE } from "@/lib/google/listing-photos";
import { REVIEW_GONE } from "@/lib/google/moderation";
import { CLUB_PROVIDER } from "@/lib/integrations/club-groupes";
import type { CorrectiveSource } from "@/lib/haccp/automation";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { awayAtStart } from "@/lib/services/team/expected-shifts";
import { rappelDe } from "@/lib/services/core/notification-rappel";
import { dropWaiting } from "@/lib/services/core/notification-waiting";

/**
 * Alertes dont le problème est réglé (audit 360°, chantier 16, tour 9) : elles passent à « lue » chez tous ceux qui les ont
 * reçues et restent dans la liste. Avant, une livraison reçue, un document signé ou un pointage fait laissait son rappel « non
 * lu » : la cloche comptait du travail déjà terminé. Passe du planificateur, avant l'envoi des push gardés pour le matin.
 *
 * Règle prudente : une alerte ne se règle que si plus rien du même genre n'attend dans son restaurant (dans toute la société
 * quand son lien ne nomme pas de restaurant). Une décision prise dans ALTAIR règle déjà la sienne tout de suite, voir
 * `settleNotifications`.
 */
const N = sql`n`;
const HREF = sql`coalesce(n.href, '')`;
/** Même société, et même restaurant quand le lien de l'alerte le nomme (`?e=`). */
const sameScope = (t: SQL) => sql`${t}.organization_id = ${N}.organization_id
  and (${HREF} !~ '[?&]e=' or ${HREF} ~ ('[?&]e=' || ${t}.establishment_id::text))`;

/** Restaurant nommé par un lien. */
const estIn = (href: SQL) => sql`substring(${href} from '[?&]e=([0-9a-f-]{36})')`;

/** Avis `x` encore présent chez Google. */
const notGone = sql`not exists (select 1 from ${schema.reviewPublications} g where g.review_id = x.id and g.last_error = ${REVIEW_GONE})`;

/** Salarié à qui l'alerte s'adresse. */
const mine = (t: SQL) => sql`${t}.organization_id = ${N}.organization_id and ${t}.user_id = ${N}.user_id`;

/** Alertes HACCP qui ouvrent un écart au registre : réglées quand plus aucun écart de cette origine n'est ouvert. */
const FROM_CORRECTIVE: readonly (readonly [kind: string, ...sources: CorrectiveSource[]])[] = [
  ["temperature_hors_plage", "releve_hors_plage", "sonde_hors_plage"],
  ["temperature_revenue", "sonde_hors_plage"],
  ["sonde_muette", "sonde_muette"],
  ["huile_non_conforme", "huile"],
  ["temperature_produit_non_conforme", "temperature_produit"],
  ["refroidissement_non_conforme", "refroidissement"],
  ["liste_controle_non_conforme", "liste_controle"],
  ["rappel_produit", "rappel_produit"],
  ["rappel_fournisseur", "rappel_fournisseur"],
  ["tiac", "tiac"],
  ["nuisibles_activite", "nuisibles"],
];

/**
 * Oubli de pointage annoncé pour un service qui n'attend plus personne (C16-284) : décalé plus tard, donné à un autre, supprimé,
 * ou absence notée depuis. L'heure de la marque relie l'alerte à son service. De même quand son arrivée, pointée à l'heure sur une
 * borne sans réseau, n'est parvenue qu'après l'alerte (C16-326) : la pointeuse a gardé l'oubli d'un salarié présent.
 */
const missedShift = (whose: SQL) => sql`exists (select 1 from ${schema.shifts}
  where ${schema.shifts.organizationId} = ${N}.organization_id and ${whose} and not ${awayAtStart()}
    and not exists (select 1 from ${schema.clockEvents} c where c.employee_id = ${schema.shifts.employeeId}
      and c.kind = 'in' and c.status <> 'annule' and c.at <= ${schema.shifts.missedClockAlertAt}
      and c.at >= ((${schema.shifts.date} + ${schema.shifts.startTime}::time) at time zone 'Europe/Paris') - interval '2 hours')
    and ${schema.shifts.missedClockAlertAt} between ${N}.created_at - interval '30 minutes' and ${N}.created_at + interval '30 minutes')`;

/** `after` pointé ce jour-là, et `missing` toujours pas ajouté depuis l'alerte, ni les heures validées à la main (tour 136). */
function toldStillMissing(after: "in" | "break_start", missing: "out" | "break_end") {
  return sql`select 1 from ${schema.clockEvents} x where x.organization_id = ${N}.organization_id and x.status <> 'annule'
      and x.kind = ${after} and ${HREF} = '/pointeuse?e=' || x.establishment_id || '&d=' || x.day || '&s=' || x.employee_id
      and not exists (select 1 from ${schema.clockEvents} o where o.organization_id = x.organization_id
        and o.employee_id = x.employee_id and o.establishment_id = x.establishment_id and o.day = x.day and o.kind = ${missing}
        and o.status <> 'annule' and o.created_at >= ${N}.created_at)
      and not exists (select 1 from ${schema.shifts} s where s.organization_id = x.organization_id and s.employee_id = x.employee_id
        and s.establishment_id = x.establishment_id and s.date = x.day and s.validated_at >= ${N}.created_at)`;
}

const STILL_OPEN: readonly { kinds: readonly string[]; open: SQL }[] = [
  ...FROM_CORRECTIVE.map(([kind, ...sources]) => ({
    kinds: [kind],
    open: sql`select 1 from ${schema.haccpCorrectiveActions} x where x.closed_at is null
      and x.source in (${sql.join(
        sources.map((c) => sql`${c}`),
        sql`, `,
      )}) and ${sameScope(sql`x`)}`,
  })),
  {
    // Planning à signer : signé depuis l'envoi, pour la semaine demandée ou pour le mois qui la contient.
    // Semaine publiée ou modifiée (tour 259) : finie, ses horaires n'ont plus rien à annoncer. Une correction faite après sa fin reste.
    kinds: ["planning"],
    open: sql`select 1 where case when ${HREF} ~ '^/mon-planning[?]date=[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      then substring(${HREF} from 'date=([0-9-]{10})')::date + 6 >= (now() at time zone 'Europe/Paris')::date
        or (${N}.created_at at time zone 'Europe/Paris')::date > substring(${HREF} from 'date=([0-9-]{10})')::date + 6
      else ${HREF} not like '/mon-planning/signer?%' or not exists (
      select 1 from ${schema.planningSignatures} x join ${schema.employees} e on e.id = x.employee_id
      where ${mine(sql`e`)} and x.signed_at >= ${N}.created_at
        and (x.period = 'mois' or ${HREF} like '%periode=' || x.period || '%')
        and substring(${HREF} from 'debut=([0-9-]{10})') between x.week_start::text and coalesce(x.period_end, x.week_start + 6)::text) end`,
  },
  {
    // Le salarié a déposé un titre de transport, ou répondu qu'il n'en a pas, depuis la demande.
    kinds: ["justificatif_transport"],
    open: sql`select 1 where not exists (select 1 from ${schema.employeeTransportPasses} x
        join ${schema.employees} e on e.id = x.employee_id where ${mine(sql`e`)} and x.created_at >= ${N}.created_at)
      and not exists (select 1 from ${schema.employeeTransportRequests} x
        join ${schema.employees} e on e.id = x.employee_id where ${mine(sql`e`)} and x.answered_at >= ${N}.created_at)`,
  },
  {
    // Retrait annulé (« Annuler » sur la grille, congé reposé) : plus aucun jour accepté ne manque au planning (C16-252).
    kinds: ["conge_retire"],
    open: sql`select 1 from ${schema.absenceRequests} r join ${schema.employees} e on e.id = r.employee_id
      cross join lateral generate_series(greatest(r.start_date, (now() at time zone 'Europe/Paris')::date), r.end_date, interval '1 day') d
      where ${mine(sql`e`)} and r.status = 'acceptee' and not exists (select 1 from ${schema.planningAbsences} x
        where x.employee_id = e.id and x.date = d::date)`,
  },
  {
    // Mauvais fichier supprimé, ou rendu invisible : l'annonce ne mène plus à rien (C16-247).
    kinds: ["document_disponible", "bulletin_disponible"],
    open: sql`select 1 from ${schema.employeeFiles} x join ${schema.employees} e on e.id = x.employee_id
      where ${mine(sql`e`)} and x.visible_to_employee and x.uploaded_by is distinct from e.user_id
        and x.created_at >= ${N}.created_at - interval '10 minutes'
        and (${N}.kind <> 'bulletin_disponible' or x.category = 'bulletin')`,
  },
  {
    // Brouillon préparé par ALTAIR : réglé une fois envoyé, annulé, ou remis à un responsable pour validation.
    kinds: ["commande_recurrente"],
    open: sql`select 1 where ${HREF} like '/achats/commandes/recurrentes%' or exists (
      select 1 from ${schema.purchaseOrders} x where x.organization_id = ${N}.organization_id and x.status = 'draft'
        and x.approval_requested_at is null and ${HREF} like '/achats/commandes/' || x.id::text || '%')`,
  },
  {
    // C16-203 : salarié parti (ses jours demandés d'après le départ ne sont plus à décider), ou fiche supprimée.
    kinds: ["absence_demande"],
    open: sql`select 1 from ${schema.absenceRequests} x join ${schema.employees} e on e.id = x.employee_id
      where x.status = 'en_attente' and ${sameScope(sql`e`)}
        and (e.archived_at is null or x.start_date <= (e.archived_at at time zone 'Europe/Paris')::date)`,
  },
  {
    kinds: ["acompte_demande"],
    open: sql`select 1 from ${schema.payrollDeductions} x where x.kind = 'acompte' and x.status = 'demande'
      and ${sameScope(sql`x`)}`,
  },
  {
    kinds: ["mercuriale_recue"],
    open: sql`select 1 from ${schema.priceListMailResults} x where x.organization_id = ${N}.organization_id
      and x.reviewed_at is null and ${HREF} like '%#r-' || x.id::text || '%'`,
  },
  {
    kinds: ["automatisation"],
    open: sql`select 1 where ${HREF} not like '/automatisations/brouillons/%' or exists (
      select 1 from ${schema.automationDrafts} x where x.organization_id = ${N}.organization_id and x.status = 'pending'
        and ${HREF} like '/automatisations/brouillons/' || x.id::text || '%')`,
  },
  {
    // Réglé quand cette personne n'a plus d'accès, ou revient dans l'équipe. Le lien donne son compte (C16-322) : reconnue au nom du
    // titre, l'alerte s'éteignait dès que ce nom était corrigé, l'accès toujours ouvert. Le titre sert pour les anciennes.
    kinds: ["acces_conserve"],
    open: sql`select 1 from ${schema.memberships} x join ${schema.employees} e
        on e.user_id = x.user_id and e.organization_id = x.organization_id
      where x.organization_id = ${N}.organization_id and ${HREF} not like '%?membre=%'
        and ${N}.title like '%' || trim(e.first_name || ' ' || coalesce(nullif(e.last_name, ''), e.birth_name))
      union all select 1 from ${schema.memberships} x where x.organization_id = ${N}.organization_id
        and ${HREF} like '%?membre=' || x.user_id::text and not exists (select 1 from ${schema.employees} e
          where e.user_id = x.user_id and e.organization_id = x.organization_id and e.archived_at is null)`,
  },
  {
    // Équipe ALTAIR : demande d'un restaurant déjà traitée (elle appartient à la société qui l'a écrite).
    kinds: ["feedback_nouveau"],
    open: sql`select 1 from ${schema.feedbackItems} x where x.first_response_at is null
      and ${HREF} like '/plateforme/demandes/' || x.id::text || '%'`,
  },
  {
    // Lien vers une seule commande : elle seule compte. Sinon, toutes celles du restaurant attendues à ce jour.
    kinds: ["livraison_du_jour", "livraison_en_retard"],
    open: sql`select 1 from ${schema.purchaseOrders} x where x.status in ('sent', 'confirmed')
      and case when ${HREF} like '/achats/commandes/%' then ${HREF} like '/achats/commandes/' || x.id::text || '%' and x.organization_id = ${N}.organization_id
        else x.expected_date <= (now() at time zone 'Europe/Paris')::date and ${sameScope(sql`x`)} end`,
  },
  {
    // C01-296 : mesure de fin prise, ou suivi annulé.
    kinds: ["refroidissement_hors_delai", "suivi_a_terminer"],
    open: sql`select 1 from ${schema.productTemperatures} x where x.organization_id = ${N}.organization_id
      and x.status = 'en_cours' and x.cancelled_at is null and ${HREF} like '%#suivi-' || x.id::text`,
  },
  {
    // C01-319 : plus aucun fichier importé à reprendre dans ce restaurant (repris ou annulé).
    kinds: ["import_a_reprendre"],
    open: sql`select 1 from ${schema.haccpImportBatches} x join ${schema.auditLog} l on l.organization_id = x.organization_id
        and l.entity_type = 'haccp_import_batch' and l.entity_id = x.id::text and l.action = 'haccp.import_recheck'
      where x.cancelled_at is null and (l.after->>'wrong')::int > 0 and ${sameScope(sql`x`)}`,
  },
  {
    kinds: ["ecart_ouvert", "ecart_en_retard"],
    open: sql`select 1 from ${schema.haccpCorrectiveActions} x where x.closed_at is null and ${sameScope(sql`x`)}`,
  },
  {
    // C01-325 : écart clos sans décision (enregistrement annulé, lot sorti du stock), ou refus auquel l'équipe a répondu.
    kinds: ["ecart_a_valider"],
    open: sql`select 1 from ${schema.haccpCorrectiveActions} x where x.closed_at is null and ${sameScope(sql`x`)}
      and ((x.proposed_at is not null and ${N}.title = left('Écart à valider : ' || x.title, 200))
        or (x.proposed_at is null and ${N}.title = left('Action refusée : ' || x.title, 200)))`,
  },
  {
    // Lien vers une seule actualité (campagne du groupe) : elle seule compte. Même règle pour les publications, en dessous.
    kinds: ["google_post_a_valider"],
    open: sql`select 1 from ${schema.googlePosts} x where x.status in ('brouillon', 'bloque') and ${sameScope(sql`x`)}
      and (${HREF} not like '/reputation/actualites/%' or ${HREF} like '/reputation/actualites/' || x.id::text || '%')`,
  },
  {
    kinds: ["social_a_valider"],
    open: sql`select 1 from ${schema.socialPosts} x where x.status = 'a_valider' and ${sameScope(sql`x`)}
      and (${HREF} not like '/reseaux-sociaux/%' or ${HREF} like '/reseaux-sociaux/' || x.id::text || '%')`,
  },
  {
    // C04-254 : « publications prêtes » n'attend aucune validation ; elle partait « lue » avant d'avoir été vue.
    kinds: ["xiaohongshu_a_valider"],
    open: sql`select 1 from ${schema.xiaohongshuPosts} x where ${sameScope(sql`x`)}
      and x.status = case when ${N}.title ~ 'Xiaohongshu prêtes?$' then 'prete' else 'a_valider' end
      and not exists (select 1 from ${schema.notifications} n2 where n2.organization_id = ${N}.organization_id
        and n2.user_id = ${N}.user_id and n2.kind = ${N}.kind and n2.href = ${N}.href and n2.created_at > ${N}.created_at
        and n2.title ~ '^[0-9]' and ${N}.title ~ '^[0-9]' and (n2.title like '%à valider') = (${N}.title like '%à valider'))`,
  },
  {
    // C16-109 : republiée, annulée ou supprimée depuis. Un lien vers la liste des échecs compte toutes celles de son restaurant.
    // Accès retiré par Facebook (tour 72) : réglé quand la page de ce restaurant est de nouveau reliée, ou déliée exprès.
    kinds: ["social_echec"],
    // Instagram détaché de la page (tour 80) : réglé une fois un compte retrouvé. Compte remplacé : une information, à lire.
    open: sql`select 1 where case
      when ${HREF} like '/administration/connexions?instagram=change%' then true
      when ${HREF} like '/administration/connexions?acces=%' then exists (
        select 1 from ${schema.integrationConnections} x where x.provider = ${META_PROVIDER}
          and x.public_config->>'renewalTold' = substring(${HREF} from 'acces=([a-z]+)') and ${sameScope(sql`x`)})
      when ${HREF} like '/administration/connexions?instagram=detache%' then exists (
        select 1 from ${schema.integrationConnections} x where x.provider = ${META_PROVIDER} and x.status = 'connected'
          and x.public_config->>'igUserId' is null and ${sameScope(sql`x`)})
      when ${HREF} like '/administration/connexions%' then exists (
        select 1 from ${schema.integrationConnections} x where x.provider = ${META_PROVIDER} and x.status = 'error' and ${sameScope(sql`x`)})
      else exists (
        select 1 from ${schema.socialPosts} x where x.organization_id = ${N}.organization_id
          and x.status in ('echec', 'partiel') and ${sameScope(sql`x`)}
          and (${HREF} not like '/reseaux-sociaux/%' or ${HREF} like '/reseaux-sociaux/' || x.id::text || '%')) end`,
  },
  {
    // « C'est l'heure de publier » : fait, ou publication annulée.
    kinds: ["xiaohongshu_publier"],
    open: sql`select 1 from ${schema.xiaohongshuPosts} x where x.organization_id = ${N}.organization_id
      and x.status = 'prete' and ${HREF} like '/xiaohongshu/publier/' || x.id::text || '%'`,
  },
  {
    kinds: ["transport_depose"],
    open: sql`select 1 from ${schema.employeeTransportPasses} p join ${schema.employees} x on x.id = p.employee_id
      where p.review = 'a_verifier' and ${sameScope(sql`x`)}`,
  },
  {
    // Délai de signature passé : le salarié ne peut plus signer, un nouvel envoi le préviendra.
    kinds: ["document_a_signer"],
    open: sql`select 1 from ${schema.signatureRequests} x join ${schema.employees} e on e.id = x.employee_id
      where x.status = 'en_attente' and x.expires_at > now() and x.organization_id = ${N}.organization_id and e.user_id = ${N}.user_id`,
  },
  {
    kinds: ["automatisation_a_valider"],
    open: sql`select 1 from ${schema.automationApprovals} x
      where x.status = 'pending' and x.organization_id = ${N}.organization_id and x.approver_id = ${N}.user_id`,
  },
  {
    // Compte Google à relier de nouveau : réglé quand plus aucune liaison Google n'est en erreur.
    // Un avis précis (C16-108) : réglé quand quelqu'un y a répondu depuis l'alerte, ou quand l'avis n'existe plus.
    // Fiche affichée fermée par Google (tour 81) : réglé dès qu'elle est de nouveau ouverte, ou déliée.
    // C04-255 : actualité corrigée, publiée ou écartée ; réglages enregistrés de nouveau ; réponses en attente reparties.
    // C04-425 : alertes groupées (anciens avis à relire, réponses annulées ou non parties, avis reçus ensemble) : réglées quand plus
    // aucun de ces avis n'attend. Avis supprimé chez Google : plus personne ne peut y répondre.
    // Photo refusée par Google (C16-297) : réglé quand elle est renvoyée ou retirée de la photothèque.
    kinds: ["avis_alerte", "avis_transmis", "avis_repris"],
    open: sql`select 1 where case
      when ${HREF} like '/administration/connexions%' then exists (
        select 1 from ${schema.integrationConnections} x where x.organization_id = ${N}.organization_id
          and x.provider in (${GOOGLE_LISTING_PROVIDER}, ${GOOGLE_ACCOUNT_PROVIDER}) and x.last_error is not null)
      when ${HREF} like '/marketing-aujourdhui%' then exists (
        select 1 from ${schema.integrationConnections} x where x.provider = ${GOOGLE_LISTING_PROVIDER} and x.status <> 'disabled'
          and x.public_config #>> '{insights,info,openStatus}' like 'CLOSED%' and ${sameScope(sql`x`)})
      when ${HREF} ~ '^/reputation/[0-9a-f-]{36}' then exists (
        select 1 from ${schema.reviews} x where x.organization_id = ${N}.organization_id
          and x.id::text = substring(${HREF} from 13 for 36) and (x.replied_at is null or x.replied_at < ${N}.created_at)
          and ${notGone})
      when ${HREF} ~ '^/reputation/actualites/[0-9a-f-]{36}' then exists (
        select 1 from ${schema.googlePosts} x where x.organization_id = ${N}.organization_id
          and x.id::text = substring(${HREF} from 24 for 36) and (x.status in ('brouillon', 'bloque', 'echec')
            or (x.status = 'expire' and (${N}.title like 'Échec de publication%' or ${N}.title like 'Actualité refusée%' or ${N}.title like '%à vérifier sur votre fiche'))))
      when ${HREF} like '/reputation/actualites/reglages%' then exists (
        select 1 from ${schema.googlePostSettings} x where x.enabled and x.updated_at < ${N}.created_at and ${sameScope(sql`x`)})
      when ${HREF} like '/reputation/photos%' then exists (
        select 1 from ${schema.googleListingPhotos} x join ${schema.mediaAssets} m on m.id = x.media_id and m.archived_at is null
          where x.status = 'echec' and x.last_error = ${LISTING_PHOTO_GONE} and ${sameScope(sql`x`)})
      when ${HREF} like '/reputation/reponses%' then exists (
        select 1 from ${schema.reviewAutopublish} x where x.paused_reason is not null and ${sameScope(sql`x`)})
      when ${N}.title like '%avis à relire :%' or ${N}.title like 'Anciens avis :%' then exists (
        select 1 from ${schema.reviewPublications} x join ${schema.reviews} v on v.id = x.review_id and v.reply_text is null
          where x.status = 'blocked' and ${sameScope(sql`x`)})
      when ${N}.title like 'Réponses aux avis en attente%' then exists (
        select 1 from ${schema.reviewPublications} x where x.status in ('scheduled', 'failed', 'publishing')
          and x.next_attempt_at is not null and x.last_error is not null and ${sameScope(sql`x`)})
      when ${N}.title like 'Réponses aux avis %' then exists (
        select 1 from ${schema.reviewPublications} p join ${schema.reviews} x on x.id = p.review_id
          where p.status = 'cancelled' and x.replied_at is null
            and p.updated_at between ${N}.created_at - interval '1 hour' and ${N}.created_at + interval '1 minute' and ${sameScope(sql`x`)} and ${notGone})
      when ${HREF} like '/reputation?%f=a_repondre%' then exists (
        select 1 from ${schema.reviews} x where x.replied_at is null and ${sameScope(sql`x`)} and ${notGone}
          and x.created_at between ${N}.created_at - interval '1 hour' and ${N}.created_at + interval '1 minute'
          and (${N}.title !~ 'avis [1-5] ★' or ${N}.title like '%avis ' || x.rating::text || ' ★%'))
      else true end`,
  },
  {
    // Formation hygiène renouvelée, ou date de rappel repoussée ou retirée.
    kinds: ["formation_hygiene"],
    open: sql`select 1 from ${schema.employeeTrainings} t join ${schema.employees} x on x.id = t.employee_id
      where t.category = 'hygiene' and t.status = 'realisee' and t.valid_until <= current_date and x.archived_at is null
        and ${sameScope(sql`x`)} and not exists (select 1 from ${schema.employeeTrainings} r where r.employee_id = t.employee_id
          and r.category = 'hygiene' and r.status = 'realisee' and r.id <> t.id and (r.done_on, r.created_at) > (t.done_on, t.created_at))`,
  },
  {
    // C16-228 : DPAE renvoyée depuis, déclarée autrement, ou salarié parti.
    kinds: ["dpae_refusee", "dpae_sans_reponse"],
    open: sql`select 1 from ${schema.employeeContracts} x join ${schema.employees} e on e.id = x.employee_id
      where x.organization_id = ${N}.organization_id and x.dpae_status is null and e.archived_at is null
        and ${HREF} like '/equipe/' || e.id::text || '?%'
        and exists (select 1 from ${schema.auditLog} a where a.organization_id = x.organization_id
          and a.action = 'dpae.send' and a.entity_id = x.id::text)
        and not exists (select 1 from ${schema.auditLog} a where a.organization_id = x.organization_id
          and a.action = 'dpae.send' and a.entity_id = x.id::text and a.created_at > ${N}.created_at)`,
  },
  {
    // C16-229 : la marque tombe dès que tout est relu (connexions-coupees.ts).
    kinds: ["lecture_incomplete"],
    open: sql`select 1 from ${schema.integrationConnections} x where x.provider = 'pennylane' and x.secret_enc is not null
      and x.public_config ? 'lectureIncomplete' and ${sameScope(sql`x`)}`,
  },
  {
    // C07-305 : clé remplacée, compte délié, ou clé toujours acceptée bien après ses 12 mois.
    kinds: ["cle_a_renouveler"],
    open: sql`select 1 from ${schema.integrationConnections} x where x.provider = 'pennylane' and x.secret_enc is not null
      and x.public_config ->> 'finDeCleSignalee' = x.public_config ->> 'tokenSavedAt'
      and (x.public_config ->> 'tokenSavedAt')::date + ${sql.raw(String(CLE_RAPPEL_FIN_JOURS))} >= current_date and ${sameScope(sql`x`)}`,
  },
  {
    // C16-235 : plus aucune clôture refusée ou incomplète (même règle que closurePending), ou caisse déconnectée.
    kinds: ["ventes_incompletes"],
    open: sql`select 1 from ${schema.integrationConnections} x where x.provider = 'cashpad' and x.secret_enc is not null
      and jsonb_path_exists(x.public_config, '$.closures[*] ? (@.result == "refused" || @.missed > 0)') and ${sameScope(sql`x`)}`,
  },
  {
    // C16-263 : compte débranché par un collègue, relié de nouveau depuis.
    kinds: ["connexion_retiree"],
    open: sql`select 1 where not exists (select 1 from ${schema.integrationConnections} x
      where x.secret_enc is not null and ${sameScope(sql`x`)} and x.provider = case substring(${HREF} from '#cx-([a-z]+)')
        when 'google' then ${GOOGLE_ACCOUNT_PROVIDER} when 'club' then 'club_groupes' else substring(${HREF} from '#cx-([a-z]+)') end)`,
  },
  {
    // Connexion coupée : réglée dès que ce service est relié de nouveau (ou délié exprès).
    kinds: ["connexion_coupee"],
    open: sql`select 1 from ${schema.integrationConnections} x where (x.status = 'error' or x.consecutive_failures > 0) and ${sameScope(sql`x`)}
      and x.provider = case when ${HREF} like '/equipe/emails%' then 'gmail' when ${HREF} like '/ventes/caisse%' then 'cashpad'
        when ${HREF} like '/groupes%' then 'club_groupes' when ${HREF} like '/marketing-aujourdhui%' then 'meta_ads' else 'pennylane' end`,
  },
  {
    // Page de réservation coupée (C21-129) : réglée dès que ses réglages sont enregistrés de nouveau, ou la page fermée exprès.
    kinds: ["page_reservation_coupee"],
    open: sql`select 1 from ${schema.reservationSettings} x where x.organization_id = ${N}.organization_id and x.online_enabled
      and x.updated_at < ${N}.created_at and ${HREF} = '/reservations-google?e=' || x.establishment_id::text`,
  },
  {
    // C16-134 : demande de groupe déjà rappelée, chiffrée, gagnée ou perdue.
    kinds: ["groupe_en_ligne", "groupe_non_remise"],
    open: sql`select 1 from ${schema.leads} x where x.organization_id = ${N}.organization_id and x.stage = 'nouveau'
      and ${HREF} like '%demande=' || x.id::text || '%'`,
  },
  {
    // C04-250 : groupe du Club ouvert par un responsable, ou passé.
    kinds: ["groupe_club"],
    // Lecture du Club arrêtée (C04-409) : réglé quand le compte est de nouveau relié, ou délié exprès.
    open: sql`select 1 from ${schema.integrationConnections} x where x.provider = ${CLUB_PROVIDER} and x.status = 'error'
        and ${HREF} like '/administration/connexions%' and ${sameScope(sql`x`)}
      union all select 1 from ${schema.groupBookings} x where x.unseen and x.day >= to_char(now() at time zone 'Europe/Paris', 'YYYY-MM-DD')::date
      and x.organization_id = ${N}.organization_id
      and (${HREF} = '/groupes/' || x.id::text or ${HREF} = '/groupes?e=' || x.establishment_id::text)`,
  },
  {
    // Lecture de la publicité arrêtée (C04-410) : réglé une fois reliée. Une alerte de budget, elle, reste à lire.
    kinds: ["publicite_budget"],
    open: sql`select 1 where ${N}.title not like '%lecture arrêtée' or exists (
      select 1 from ${schema.integrationConnections} x where x.provider = 'meta_ads' and x.status = 'error' and ${sameScope(sql`x`)})`,
  },
  {
    // C16-134 : jour de la réservation passé (sa date est dans le lien), ou plus aucune réservation à confirmer ce jour-là.
    kinds: ["reservation_en_ligne", "reservation_annulee_client", "reservation_non_remise"],
    open: sql`select 1 where coalesce(substring(${HREF} from '[?&][dj]=([0-9]{4}-[0-9]{2}-[0-9]{2})'), '9999')
        >= to_char(now() at time zone 'Europe/Paris', 'YYYY-MM-DD')
      and (${N}.title not like '%Réservation en ligne à confirmer%' or exists (
        select 1 from ${schema.reservations} x where x.status = 'en_attente' and x.starts_at > now() and ${sameScope(sql`x`)}
          and ${HREF} ~ ('[?&][dj]=' || x.day::text)))
      -- C04-473 : annulée par le client, puis remise ou reprise par le restaurant.
      and (${N}.title not like 'Réservation annulée par le client : %' or exists (
        select 1 from ${schema.reservations} x where x.status = 'annulee' and ${sameScope(sql`x`)}
          and ${HREF} ~ ('[?&][dj]=' || x.day::text)
          and ${N}.title = left('Réservation annulée par le client : ' || x.name || ', ' || x.covers::text || ' pers.', 200)))`,
  },
  {
    // C16-134 : demande de prix attribuée ou annulée, ses réponses n'attendent plus personne.
    kinds: ["demande_prix_reponse"],
    open: sql`select 1 from ${schema.priceRequests} x where x.organization_id = ${N}.organization_id
      and x.status in ('brouillon', 'envoyee') and ${HREF} like '/achats/demandes-de-prix/' || x.id::text || '%'`,
  },
  {
    // C16-134 : commentaires regardés (« C'est vu »), ou publication annulée.
    kinds: ["xiaohongshu_commentaires"],
    open: sql`select 1 from ${schema.xiaohongshuPosts} x where x.comments_due and x.status in ('publiee', 'programmee')
      and ${sameScope(sql`x`)}`,
  },
  {
    // C16-134 : fermeture du compte annulée, plus rien ne sera effacé.
    kinds: ["fermeture_demandee", "fermeture_rappel", "fermeture_equipe"],
    open: sql`select 1 from ${schema.organizations} x where x.id = ${N}.organization_id and x.closure_requested_at is not null`,
  },
  {
    // C16-337 : contrat prolongé, renouvelé, ou date de fin corrigée. Le titre porte le dernier jour annoncé.
    kinds: ["fin_acces"],
    open: sql`select 1 from ${schema.employees} e join ${schema.employeeContracts} x on x.employee_id = e.id
      where ${mine(sql`e`)} and (e.archived_at is not null or (${N}.title like '%' || to_char(x.end_date, 'DD/MM/YYYY')
        and not exists (select 1 from ${schema.employeeContracts} y where y.employee_id = e.id
          and coalesce(y.end_date, '9999-12-31') > x.end_date)))`,
  },
  {
    // C16-142 : invitation renvoyée, adresse corrigée, ou accès retiré.
    kinds: ["invitation_non_remise"],
    open: sql`select 1 from ${schema.accountInvites} x join ${schema.users} u on u.id = x.user_id
      where x.organization_id = ${N}.organization_id and x.used_at is null and x.created_at <= ${N}.created_at
        and starts_with(${N}.body, lower(u.email) || ' : ')
        and exists (select 1 from ${schema.emailOutbox} o where o.organization_id = x.organization_id
          and o.kind = 'invitation' and o.status = 'echec' and lower(o.to_email) = lower(u.email))`,
  },
  {
    // C16-184 : nouvel accès donné pour ce contrôle, ou accès coupé. Trois jours au plus : aucun accès ne dure davantage.
    kinds: ["dossier_non_remis"],
    open: sql`select 1 from ${schema.inspectionShares} x where x.organization_id = ${N}.organization_id
      and x.scope = 'administratif' and x.revoked_at is null and x.created_at <= ${N}.created_at
      and ${N}.created_at > now() - interval '3 days'
      and ${HREF} = '/administratif/controles/' || x.inspector_code || '?e=' || x.establishment_id::text
      and not exists (select 1 from ${schema.inspectionShares} y where y.establishment_id = x.establishment_id
        and y.scope = x.scope and y.inspector_code = x.inspector_code and y.created_at > x.created_at)`,
  },
  {
    // C16-149 : adresse corrigée (elle ouvre le texte de l'alerte).
    kinds: ["adresse_refusee"],
    open: sql`select 1 from ${schema.users} x where x.id = ${N}.user_id and starts_with(${N}.body, lower(x.email) || ' : ')`,
  },
  {
    // C16-146 : adresse corrigée, salarié parti, planning reçu depuis, ou nouvelle alerte pour la même personne.
    kinds: ["planning_non_remis"],
    open: sql`select 1 from ${schema.employees} x join ${schema.emailOutbox} o
        on o.organization_id = x.organization_id and lower(o.to_email) = lower(x.email)
      where x.organization_id = ${N}.organization_id and x.archived_at is null and ${HREF} like '/equipe/' || x.id::text || '%'
        and o.kind = 'planning' and o.status = 'echec' and o.created_at <= ${N}.created_at
        and not exists (select 1 from ${schema.emailOutbox} o2 where o2.organization_id = o.organization_id
          and o2.kind = 'planning' and o2.status = 'envoye' and lower(o2.to_email) = lower(o.to_email)
          and o2.created_at > o.created_at)
        and not exists (select 1 from ${schema.notifications} n2 where n2.organization_id = ${N}.organization_id
          and n2.user_id = ${N}.user_id and n2.kind = ${N}.kind and n2.href = ${N}.href
          and n2.created_at > ${N}.created_at)`,
  },
  {
    // C16-195 : semaine terminée, ou nouvelle alerte pour la même semaine.
    kinds: ["planning_non_prevenu"],
    open: sql`select 1 where substring(${HREF} from 'semaine=([0-9-]{10})')::date + 7 > (now() at time zone 'Europe/Paris')::date
        and not exists (select 1 from ${schema.notifications} n2 where n2.organization_id = ${N}.organization_id
          and n2.user_id = ${N}.user_id and n2.kind = ${N}.kind and n2.href = ${N}.href and n2.created_at > ${N}.created_at)`,
  },
  {
    // C16-145 : demande soldée ou annulée, ou fournisseur relancé depuis.
    kinds: ["avoir_non_remis"],
    open: sql`select 1 from ${schema.creditRequests} x where x.organization_id = ${N}.organization_id
      and x.status in ('sent', 'partial') and ${HREF} like '/achats/avoirs/' || x.id::text || '%'
      and (x.last_reminded_at is null or x.last_reminded_at <= ${N}.created_at)`,
  },
  {
    // C16-259 : commande corrigée et redemandée, supprimée ou annulée ; validée puis livrée. Son lien pouvait mener à « Page introuvable ».
    kinds: ["commande_refusee", "commande_validee"],
    open: sql`select 1 from ${schema.purchaseOrders} x where x.organization_id = ${N}.organization_id
      and ${HREF} like '/achats/commandes/' || x.id::text || '%'
      and case when ${N}.kind = 'commande_refusee' then x.status = 'draft' and x.rejected_at is not null
        else x.status in ('sent', 'confirmed') end`,
  },
  {
    // C16-259 : fiche créée par erreur puis supprimée.
    kinds: ["fiche_completee", "fiche_correction"],
    open: sql`select 1 from ${schema.employees} x where x.organization_id = ${N}.organization_id
      and ${HREF} like '/equipe/' || x.id::text || '%'`,
  },
  {
    // C16-259 : document déposé par le salarié, supprimé depuis par un autre responsable.
    kinds: ["document_salarie"],
    open: sql`select 1 from ${schema.employeeFiles} x join ${schema.employees} e on e.id = x.employee_id
      where e.organization_id = ${N}.organization_id and ${HREF} like '/equipe/' || e.id::text || '%'
        and x.uploaded_by = e.user_id and x.created_at >= ${N}.created_at - interval '10 minutes'`,
  },
  {
    // C16-253 : commande renvoyée, confirmée, livrée ou annulée depuis.
    kinds: ["commande_non_remise"],
    open: sql`select 1 from ${schema.purchaseOrders} x where x.organization_id = ${N}.organization_id
      and x.status = 'sent' and ${HREF} like '/achats/commandes/' || x.id::text || '%'
      and not exists (select 1 from ${schema.emailOutbox} o where o.id = any(x.email_outbox_ids) and o.status <> 'echec')`,
  },
  {
    // C16-223 : document renvoyé, annulé ou signé autrement.
    kinds: ["signature_expiree"],
    open: sql`select 1 from ${schema.signatureRequests} x where x.organization_id = ${N}.organization_id
      and x.status = 'en_attente' and x.expires_at <= now() and ${HREF} like '/equipe/' || x.employee_id::text || '?%'`,
  },
  {
    // C16-143 : document signé, annulé ou expiré, renvoyé, ou relancé à une autre adresse.
    kinds: ["signature_non_remise"],
    open: sql`select 1 from ${schema.signatureRequests} x join ${schema.emailOutbox} o on o.signature_request_id = x.id
      where x.organization_id = ${N}.organization_id and x.status = 'en_attente' and x.expires_at > now()
        and ${HREF} like '/equipe/' || x.employee_id::text || '?%' and o.kind = 'signature_demande' and o.status = 'echec'
        and o.created_at <= ${N}.created_at and not exists (select 1 from ${schema.emailOutbox} o2
          where o2.signature_request_id = x.id and o2.created_at > o.created_at
            and (o2.kind = 'signature_demande' or (o2.kind = 'signature_relance' and o2.to_email <> o.to_email)))`,
  },
  {
    // Rappels de la semaine : le nouveau dit tout ce que disait l'ancien, un seul reste « non lu ». Jamais celui d'un autre
    // restaurant du même nom (C16-320).
    kinds: ["emails_abandonnes", "entretien_a_suivre", "securite_a_jour", "thermometre_a_verifier"],
    open: sql`select 1 where not exists (select 1 from ${schema.notifications} x where x.organization_id = ${N}.organization_id
      and x.user_id = ${N}.user_id and x.kind = ${N}.kind and x.created_at > ${N}.created_at
      and coalesce(${rappelDe(sql`x.id`)} = ${rappelDe(sql`${N}.id`)}, ${estIn(sql`x.href`)} = ${estIn(sql`${N}.href`)}, true)
      and (x.title = ${N}.title or (x.href = ${N}.href and x.title like '%à vérifier' and ${N}.title like '%à vérifier')))`,
  },
  {
    // Préavis d'effacement : même règle de conservation, seul le nombre de fiches change dans le titre.
    kinds: ["conservation_preavis"],
    open: sql`select 1 where not exists (select 1 from ${schema.notifications} x where x.organization_id = ${N}.organization_id
      and x.user_id = ${N}.user_id and x.kind = ${N}.kind and x.href = ${N}.href and x.created_at > ${N}.created_at)`,
  },
  {
    // Rappel au salarié seulement : le responsable garde l'information d'une arrivée non pointée à l'heure.
    // Un jour après l'envoi, le service est fini : « Pensez à pointer » ne peut plus se faire, l'alerte ne compte plus.
    kinds: ["oubli_pointage"],
    open: sql`select 1 where case when ${HREF} not like '/mon-planning%'
      then ${missedShift(sql`${HREF} like '%e=' || ${schema.shifts.establishmentId}::text || '%'`)}
      else ${N}.created_at > now() - interval '1 day'
        and ${missedShift(sql`${schema.shifts.employeeId} in (select e.id from ${schema.employees} e where ${mine(sql`e`)})`)}
        and not exists (select 1 from ${schema.clockEvents} x join ${schema.employees} e on e.id = x.employee_id
          where x.organization_id = ${N}.organization_id and e.user_id = ${N}.user_id and x.kind = 'in'
            and x.status <> 'annule' and x.created_at >= ${N}.created_at) end`,
  },
  {
    // Le jour du service est passé, ou il a pointé son arrivée : le rappel ne sert plus. De même quand aucun service ne commence
    // plus à l'heure dite (décalé, donné à un autre, absence posée, planning retiré) : « Demain, à 8 h » restait faux (tour 259).
    kinds: ["rappel_service"],
    open: sql`select 1 where substring(${HREF} from 'date=([0-9-]{10})')::date >= (now() at time zone 'Europe/Paris')::date
      and not exists (select 1 from ${schema.clockEvents} x join ${schema.employees} e on e.id = x.employee_id
        where x.organization_id = ${N}.organization_id and e.user_id = ${N}.user_id and x.kind = 'in'
          and x.status <> 'annule' and x.day::text = substring(${HREF} from 'date=([0-9-]{10})'))
      and exists (select 1 from ${schema.shifts} join ${schema.employees} e on e.id = ${schema.shifts.employeeId}
        join ${schema.planningWeeks} w on w.establishment_id = ${schema.shifts.establishmentId}
          and w.week_start = date_trunc('week', ${schema.shifts.date})::date and w.published_at is not null
        where ${mine(sql`e`)} and ${schema.shifts.date}::text = substring(${HREF} from 'date=([0-9-]{10})') and not ${awayAtStart()}
          and ${N}.title like '% commence à ' || split_part(${schema.shifts.startTime}, ':', 1)::int || ' h'
            || case split_part(${schema.shifts.startTime}, ':', 2) when '00' then '' else ' ' || split_part(${schema.shifts.startTime}, ':', 2) end)`,
  },
  {
    // Départ pointé ou ajouté par le responsable depuis, ou service trop ancien pour s'en occuper encore.
    kinds: ["depart_oublie"],
    open: sql`select 1 where ${N}.created_at > now() - interval '2 days' and not exists (
      select 1 from ${schema.clockEvents} x join ${schema.employees} e on e.id = x.employee_id
      where x.organization_id = ${N}.organization_id and e.user_id = ${N}.user_id and x.kind = 'out'
        and x.status <> 'annule' and x.created_at >= ${N}.created_at)`,
  },
  {
    // Retard annoncé (tour 219) : le salarié est arrivé, ou le service est loin.
    kinds: ["retard_annonce"],
    open: sql`select 1 where ${N}.created_at > now() - interval '12 hours' and not exists (
      select 1 from ${schema.clockEvents} x where x.organization_id = ${N}.organization_id
        and x.employee_id::text = substring(${HREF} from '[?&]s=([0-9a-f-]{36})') and x.kind = 'in'
        and x.status <> 'annule' and x.created_at >= ${N}.created_at)`,
  },
  {
    // Pause reprise, départ pointé, ou service fini depuis (tour 220).
    kinds: ["pause_longue"],
    open: sql`select 1 where ${N}.created_at > now() - interval '12 hours' and not exists (
      select 1 from ${schema.clockEvents} x join ${schema.employees} e on e.id = x.employee_id
      where x.organization_id = ${N}.organization_id and e.user_id = ${N}.user_id
        and x.status <> 'annule' and x.created_at >= ${N}.created_at)`,
  },
  // Heure dite par le salarié (tours 125 et 135) : pointage ajouté ce jour-là, ou plus rien à compléter.
  { kinds: ["depart_indique", "mineur_tard"], open: toldStillMissing("in", "out") },
  { kinds: ["reprise_indiquee"], open: toldStillMissing("break_start", "break_end") },
  {
    // Report du matin repris par quelqu'un ou coupé depuis (tour 29) : plus rien à faire.
    kinds: ["report_pointages_arrete"],
    open: sql`select 1 from ${schema.clockQrSettings} x where x.organization_id = ${N}.organization_id and x.auto_apply
      and ${HREF} like '%e=' || x.establishment_id::text || '%' and not exists (select 1 from ${schema.auditLog} a
        where a.organization_id = x.organization_id and a.entity_type = 'establishment'
          and a.entity_id = x.establishment_id::text and a.action = 'clock.auto_report' and a.created_at > ${N}.created_at)`,
  },
];

/**
 * Restaurant supprimé, ou auquel la personne n'a plus accès (C16-121) : le lien ouvrait un autre restaurant et l'alerte restait
 * « non lue » pour toujours. Elle garde sa place dans la liste.
 */
const PLACE = sql`substring(n.href from '[?&]e=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})')::uuid`;
const PLACE_GONE = sql`(${PLACE} is not null and (
  not exists (select 1 from ${schema.establishments} x where x.id = ${PLACE} and x.organization_id = n.organization_id)
  or exists (select 1 from ${schema.memberships} m where m.organization_id = n.organization_id and m.user_id = n.user_id
    and not m.all_establishments and not exists (select 1 from ${schema.membershipEstablishments} me
      where me.membership_id = m.id and me.establishment_id = ${PLACE}))))`;

/**
 * Personne partie (C16-340) : elle ne voit plus sa cloche. Revenue l'été suivant, elle y retrouvait en « non lues » les plannings et
 * les demandes d'avant son départ.
 */
const MEMBER_GONE = sql`not exists (select 1 from ${schema.memberships} m
  where m.organization_id = n.organization_id and m.user_id = n.user_id)`;

/** Une seule lecture de la table pour tous les cas : la passe tourne toutes les 15 minutes. */
export async function settleSolvedAlerts(dbx: DB = defaultDb): Promise<number> {
  const solved = STILL_OPEN.map((r) => {
    const kinds = sql.join(
      r.kinds.map((k) => sql`${k}`),
      sql`, `,
    );
    return sql`(n.kind in (${kinds}) and not exists (${r.open}))`;
  });
  // Heure de lecture = heure d'arrivée : « réglée sans être lue » (même repère que `settleNotifications`).
  const res = await dbx.execute(sql`update ${schema.notifications} n set read_at = n.created_at
    where n.read_at is null and ((n.created_at > now() - interval '60 days' and (${sql.join([...solved, PLACE_GONE], sql` or `)}))
      or ${MEMBER_GONE})`);
  // Cloche coupée par la personne (C16-123) : mêmes règles, lues sur l'envoi qui attend.
  const waiting = await dbx.execute<{ id: string }>(sql`with n as (
      select d.id, d.organization_id, d.user_id, d.title, d.created_at, d.payload ->> 'kind' as kind,
        d.payload ->> 'href' as href, d.payload ->> 'body' as body
      from ${schema.notificationDeliveries} d
      where d.channel in ('push', 'email') and d.status = 'en_attente' and d.notification_id is null
        and d.payload ->> 'kind' is not null and d.created_at > now() - interval '1 day'
    ) select n.id from n where (${sql.join([...solved, PLACE_GONE], sql` or `)})`);
  if (waiting.rows.length)
    await dbx.transaction((tx) =>
      dropWaiting(
        tx,
        null,
        inArray(
          schema.notificationDeliveries.id,
          waiting.rows.map((r) => r.id),
        ),
        "Réglée avant l'envoi.",
      ),
    );
  return res.rowCount ?? 0;
}

/** Rien dans ALTAIR ne prouve que la personne a appelé le client ou l'équipe : l'alerte ouverte vaut « fait ». */
export const FAIT_UNE_FOIS_LUE: readonly string[] = [
  "planning_non_prevenu",
  "reservation_non_remise",
  "emails_abandonnes",
];

/**
 * Alertes de cette personne dont le problème dure encore, même lues : dites une seule fois dans la cloche, elles étaient oubliées
 * (C08-259). Mêmes règles que la passe qui les règle, donc une ligne de l'accueil part dès que le geste est fait. Une seule par
 * lien : la dernière.
 */
export async function alertesEncoreOuvertes(
  ctx: { organizationId: string; userId: string },
  kinds: readonly string[],
  dbx: DB = defaultDb,
): Promise<{ id: string; kind: string; title: string; href: string; at: Date }[]> {
  const list = (ks: readonly string[]) =>
    sql.join(
      ks.map((k) => sql`${k}`),
      sql`, `,
    );
  const open = STILL_OPEN.filter((r) => r.kinds.some((k) => kinds.includes(k))).map(
    (r) => sql`(n.kind in (${list(r.kinds)}) and exists (${r.open}))`,
  );
  if (!open.length) return [];
  const { rows } = await dbx.execute<{ id: string; kind: string; title: string; href: string; at: string }>(sql`
    select distinct on (n.kind, n.href) n.id, n.kind, n.title, n.href, n.created_at as at from ${schema.notifications} n
    where n.organization_id = ${ctx.organizationId} and n.user_id = ${ctx.userId} and n.href is not null
      and n.created_at > now() - interval '60 days' and n.kind in (${list(kinds)})
      and (n.read_at is null or n.kind not in (${list(FAIT_UNE_FOIS_LUE)}))
      and (${sql.join(open, sql` or `)}) and not ${PLACE_GONE}
    order by n.kind, n.href, n.created_at desc limit 200`);
  return rows.map((r) => ({ ...r, at: new Date(r.at) }));
}

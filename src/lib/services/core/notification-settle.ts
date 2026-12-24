import { sql, type SQL } from "drizzle-orm";
import { GOOGLE_ACCOUNT_PROVIDER } from "@/lib/services/account/google-account";
import { GOOGLE_LISTING_PROVIDER } from "@/lib/services/marketing/google-review-cleanup";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";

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

const STILL_OPEN: readonly { kinds: readonly string[]; open: SQL }[] = [
  {
    // Lien vers une seule commande : elle seule compte. Sinon, toutes celles du restaurant attendues à ce jour.
    kinds: ["livraison_du_jour", "livraison_en_retard"],
    open: sql`select 1 from ${schema.purchaseOrders} x where x.status in ('sent', 'confirmed')
      and case when ${HREF} like '/achats/commandes/%' then ${HREF} like '/achats/commandes/' || x.id::text || '%' and x.organization_id = ${N}.organization_id
        else x.expected_date <= (now() at time zone 'Europe/Paris')::date and ${sameScope(sql`x`)} end`,
  },
  {
    kinds: ["ecart_ouvert", "ecart_en_retard"],
    open: sql`select 1 from ${schema.haccpCorrectiveActions} x where x.closed_at is null and ${sameScope(sql`x`)}`,
  },
  {
    kinds: ["google_post_a_valider"],
    open: sql`select 1 from ${schema.googlePosts} x where x.status in ('brouillon', 'bloque') and ${sameScope(sql`x`)}`,
  },
  {
    kinds: ["social_a_valider"],
    open: sql`select 1 from ${schema.socialPosts} x where x.status = 'a_valider' and ${sameScope(sql`x`)}`,
  },
  {
    kinds: ["xiaohongshu_a_valider"],
    open: sql`select 1 from ${schema.xiaohongshuPosts} x where x.status = 'a_valider' and ${sameScope(sql`x`)}`,
  },
  {
    kinds: ["transport_depose"],
    open: sql`select 1 from ${schema.employeeTransportPasses} p join ${schema.employees} x on x.id = p.employee_id
      where p.review = 'a_verifier' and ${sameScope(sql`x`)}`,
  },
  {
    kinds: ["document_a_signer"],
    open: sql`select 1 from ${schema.signatureRequests} x join ${schema.employees} e on e.id = x.employee_id
      where x.status = 'en_attente' and x.organization_id = ${N}.organization_id and e.user_id = ${N}.user_id`,
  },
  {
    kinds: ["automatisation_a_valider"],
    open: sql`select 1 from ${schema.automationApprovals} x
      where x.status = 'pending' and x.organization_id = ${N}.organization_id and x.approver_id = ${N}.user_id`,
  },
  {
    // Compte Google à relier de nouveau : réglé quand plus aucune liaison Google n'est en erreur. Les avis eux-mêmes restent.
    kinds: ["avis_alerte"],
    open: sql`select 1 where ${HREF} not like '/administration/connexions%' or exists (
      select 1 from ${schema.integrationConnections} x where x.organization_id = ${N}.organization_id
        and x.provider in (${GOOGLE_LISTING_PROVIDER}, ${GOOGLE_ACCOUNT_PROVIDER}) and x.last_error is not null)`,
  },
  {
    // Connexion coupée : réglée dès que ce service est relié de nouveau (ou délié exprès).
    kinds: ["connexion_coupee"],
    open: sql`select 1 from ${schema.integrationConnections} x where x.status = 'error' and ${sameScope(sql`x`)}
      and x.provider = case when ${HREF} like '/equipe/emails%' then 'gmail' when ${HREF} like '/ventes/caisse%' then 'cashpad' else 'pennylane' end`,
  },
  {
    // Rappels de la semaine : le nouveau dit tout ce que disait l'ancien, un seul reste « non lu ».
    kinds: ["entretien_a_suivre", "securite_a_jour", "thermometre_a_verifier"],
    open: sql`select 1 where not exists (select 1 from ${schema.notifications} x where x.organization_id = ${N}.organization_id
      and x.user_id = ${N}.user_id and x.kind = ${N}.kind and x.title = ${N}.title and x.created_at > ${N}.created_at)`,
  },
  {
    // Rappel au salarié seulement : le responsable garde l'information d'une arrivée non pointée à l'heure.
    kinds: ["oubli_pointage"],
    open: sql`select 1 where ${HREF} not like '/mon-planning%' or not exists (
      select 1 from ${schema.clockEvents} x join ${schema.employees} e on e.id = x.employee_id
      where x.organization_id = ${N}.organization_id and e.user_id = ${N}.user_id and x.kind = 'in'
        and x.status <> 'annule' and x.created_at >= ${N}.created_at)`,
  },
];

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
    where n.read_at is null and n.created_at > now() - interval '60 days' and (${sql.join(solved, sql` or `)})`);
  return res.rowCount ?? 0;
}

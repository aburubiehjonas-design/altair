/**
 * Durées de conservation appliquées chaque nuit (lot 3 Base de données, ADR-302). Règles : `src/lib/privacy/retention.ts`.
 *
 * Pour chaque organisation et chaque règle :
 * 1. préavis : les fiches qui atteindront leur durée dans les 37 jours sont comptées ; s'il y en a, les membres qui ont
 *    « Données personnelles : gérer » sont prévenus (au plus une fois par semaine) ;
 * 2. effacement : seulement si le premier préavis de cette règle a 30 jours au moins ; une fiche gardée avec un motif
 *    (`retention_holds`) n'est jamais touchée. Un préavis ne compte que si quelqu'un l'a reçu, et il est redonné après
 *    plus de 37 jours sans rappel. Accès arrêté ou société suspendue : rien n'est annoncé ni effacé (C16-163) ;
 * 3. chaque passage qui efface est inscrit au journal (règle, nombre, identifiants), jamais les données elles-mêmes.
 * Les gardes « ajout seul » des pointages et des téléchargements ne sont levées que dans la transaction de la règle
 * (`altair.purge_organization`, comme la suppression d'un compte). Le journal d'audit n'est jamais effacé : seule son adresse IP part après 1 an (`altair_audit_erase_ips`, v0.498).
 */
import { pluriel } from "@/lib/format/pluriel";
import { sealPlainHealthData } from "@/lib/db/sealed-text-backfill";
import { and, eq, sql, type SQL } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { coversAllEstablishments, requireAllEstablishments } from "@/lib/services/core/scope";
import {
  AUDIT_IP_BATCH,
  CONVERSATION_DAYS,
  DEVICE_MONTHS,
  EXPIRED_SESSION_DAYS,
  ORPHAN_ATTACHMENT_DAYS,
  PAYSLIP_MONTHS,
  NOTICE_DAYS,
  NOTICE_REPEAT_DAYS,
  NOTICE_WINDOW_DAYS,
  RETENTION_RULES,
  THROTTLE_HOURS,
  durationLabel,
  ruleOf,
  type RetentionRuleKey,
} from "@/lib/privacy/retention";
import { LINK_KEY_MASK, LINK_KEY_SQL } from "@/lib/mail/liens";
import { STALE_DAYS } from "@/lib/services/core/mail";
import { TEXTES_CLIENT, TEXTES_SALARIE } from "@/lib/privacy/textes-libres";
import { effacerTextesTx, viderTextesTx } from "@/lib/services/compliance/textes-effaces";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { ifSomeoneTold, membersWith, mustReach } from "@/lib/services/core/notification-commun";
import { organisationOuverte } from "@/lib/services/core/access";
import { addMonthsClamped } from "@/lib/finance/recurrence";
import { DomainError } from "@/lib/errors";
import { ENVOI_GARDE_MS } from "@/lib/web/envoi-garde";
import { forgetTabletPeople } from "@/lib/services/account/tablet-people";
import { anonymizeAccounts } from "@/lib/services/account/account-erasure";
import { oublierDansConversations } from "@/lib/services/steering/ialtair-oubli";
import { frDate } from "@/lib/format/date-heure";
import { GOOGLE_ACCOUNT_PROVIDER } from "@/lib/services/account/google-account";
import { closeGoogleCards } from "@/lib/services/marketing/wallet-close";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const DAY = 86_400_000;
const ANON = "Client anonymisé";
/** Même quantième, borné à la fin du mois : le 31 mars, « 31 février » devenait le 3 mars et effaçait trois jours trop tôt (C16-293). */
export const monthsAgo = (now: Date, months: number) =>
  new Date(`${addMonthsClamped(now.toISOString().slice(0, 10), -months)}${now.toISOString().slice(10)}`);

const BULLETIN = sql`f.organization_id = e.organization_id AND f.category = 'bulletin'`;
/** Le salarié `e` a un bulletin à garder. `cutoff` : date limite de la règle « Fiche d'un salarié parti ». */
const bulletinGarde = (cutoff: string) =>
  sql`EXISTS (SELECT 1 FROM employee_files f WHERE f.employee_id = e.id AND ${BULLETIN}
    AND f.created_at >= ${cutoff}::timestamptz - ${PAYSLIP_MONTHS - ruleOf("salarie_identite")!.months} * interval '1 month')`;

/** Identifiants des fiches de l'organisation arrivées à échéance à `cutoff` (date limite de la règle). */
function dueQuery(key: RetentionRuleKey, org: string, cutoff: Date): SQL {
  const c = cutoff.toISOString();
  switch (key) {
    case "salarie_identite":
      // Une fiche déjà anonymisée revient une fois : quand son dernier bulletin a fait son temps (C13-147).
      return sql`SELECT e.id FROM employees e WHERE e.organization_id = ${org} AND e.archived_at < ${c}
      AND (e.anonymized_at IS NULL OR (EXISTS (SELECT 1 FROM employee_files f WHERE f.employee_id = e.id AND ${BULLETIN})
        AND NOT ${bulletinGarde(c)}))`;
    case "salarie_banque":
      return sql`SELECT id FROM employees WHERE organization_id = ${org} AND archived_at < ${c}
      AND (iban_enc IS NOT NULL OR social_security_enc IS NOT NULL OR bic IS NOT NULL OR account_holder IS NOT NULL)`;
    case "pointages":
      return sql`SELECT id FROM clock_events WHERE organization_id = ${org} AND at < ${c}`;
    case "signatures":
      return sql`SELECT id FROM planning_signatures WHERE organization_id = ${org} AND signed_at < ${c}
      UNION ALL SELECT id FROM hygiene_rule_signatures WHERE organization_id = ${org} AND signed_at < ${c}`;
    case "candidats":
      return sql`SELECT id FROM candidates WHERE organization_id = ${org} AND stage <> 'embauche' AND last_contact_at < ${c}`;
    case "clients":
      // Une fiche créée ou modifiée depuis est écartée avant de chercher ses visites (C10-056). Une demande commerciale ou un
      // devis récent compte comme un contact : la fiche du client partait pendant qu'on lui préparait son repas (C12-359).
      return sql`SELECT cu.id FROM customers cu WHERE cu.organization_id = ${org} AND cu.anonymized_at IS NULL
      AND cu.created_at < ${c} AND cu.updated_at < ${c}
      AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.customer_id = cu.id AND r.starts_at >= ${c})
      AND NOT EXISTS (SELECT 1 FROM loyalty_events le WHERE le.customer_id = cu.id AND le.created_at >= ${c})
      AND NOT EXISTS (SELECT 1 FROM loyalty_cards lc WHERE lc.customer_id = cu.id AND lc.last_stamp_at >= ${c})
      AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.customer_id = cu.id AND greatest(l.created_at, l.updated_at, l.closed_at) >= ${c})
      AND NOT EXISTS (SELECT 1 FROM quotes d WHERE d.customer_id = cu.id AND (d.issued_on >= ${c}::date OR d.created_at >= ${c}))`;
    case "prospects":
      return sql`SELECT id FROM leads WHERE organization_id = ${org} AND greatest(created_at, updated_at, closed_at) < ${c}`;
    case "devis_acceptes":
      return sql`SELECT id FROM quotes WHERE organization_id = ${org} AND status = 'accepte' AND issued_on < ${c}::date AND client_name <> ${ANON}`;
    case "devis_autres":
      return sql`SELECT id FROM quotes WHERE organization_id = ${org} AND status <> 'accepte' AND issued_on < ${c}::date AND client_name <> ${ANON}`;
    case "reservations":
      return sql`SELECT id FROM reservations WHERE organization_id = ${org} AND starts_at < ${c} AND name <> ${ANON}`;
    case "liste_attente":
      return sql`SELECT id FROM reservation_waitlist WHERE organization_id = ${org} AND day < ${c}::date`;
    case "marketing":
      return sql`SELECT id FROM campaign_recipients WHERE organization_id = ${org} AND created_at < ${c}
      UNION ALL SELECT id FROM whatsapp_sends WHERE organization_id = ${org} AND created_at < ${c}`;
    case "telechargements":
      return sql`SELECT id FROM file_downloads WHERE organization_id = ${org} AND created_at < ${c}`;
    case "emails":
      return sql`SELECT id FROM email_outbox WHERE organization_id = ${org} AND status <> 'en_attente' AND created_at < ${c}`;
    case "photos_haccp":
      return sql`SELECT control_id AS id FROM reception_control_photos WHERE organization_id = ${org} AND created_at < ${c}
      UNION ALL SELECT record_id AS id FROM cleaning_record_photos WHERE organization_id = ${org} AND created_at < ${c}`;
  }
}

/** Fiches qu'une personne peut encore changer. Les autres règles portent sur des traces qui ne bougent plus. */
const TABLE_VIVANTE: Partial<Record<RetentionRuleKey, string>> = {
  salarie_identite: "employees",
  salarie_banque: "employees",
  candidats: "candidates",
  clients: "customers",
  prospects: "leads",
  devis_acceptes: "quotes",
  devis_autres: "quotes",
  reservations: "reservations",
  liste_attente: "reservation_waitlist",
};

/** « Garder cette fiche » et l'effacement de la nuit passent l'un après l'autre. */
const tenirRegle = (tx: Tx, org: string, key: RetentionRuleKey) => unSeulGeste(tx, `conservation:${org}:${key}`);

/**
 * Fiches à effacer maintenant, tenues jusqu'à la fin (C12-375). Relues une fois tenues : un salarié repris, un client qui réserve ou
 * une fiche « gardée » à cet instant étaient effacés quand même, sans retour possible.
 */
async function dueIdsTenus(tx: Tx, key: RetentionRuleKey, org: string, cutoff: Date): Promise<string[]> {
  await tenirRegle(tx, org, key);
  const ids = await dueIds(tx, key, org, cutoff);
  const table = TABLE_VIVANTE[key];
  if (!table || !ids.length) return ids;
  await tx.execute(
    sql`SELECT id FROM ${sql.identifier(table)} WHERE organization_id = ${org} AND id = ANY(${sql.param(ids)}::uuid[]) ORDER BY id FOR UPDATE`,
  );
  return dueIds(tx, key, org, cutoff, ids);
}

async function dueIds(
  dbx: DB | Tx,
  key: RetentionRuleKey,
  org: string,
  cutoff: Date,
  parmi?: string[],
): Promise<string[]> {
  const rows = await dbx.execute<{ id: string }>(sql`SELECT d.id FROM (${dueQuery(key, org, cutoff)}) d
    WHERE NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.organization_id = ${org} AND h.rule_key = ${key} AND h.entity_id = d.id)
      ${parmi ? sql`AND d.id = ANY(${sql.param(parmi)}::uuid[])` : sql``} LIMIT 5000`);
  return rows.rows.map((r) => r.id);
}

/** Compte de connexion des salariés anonymisés : seulement s'il n'appartient plus à aucune société et n'a aucune autre fiche nominative. */
async function eraseFormerAccounts(tx: Tx, org: string, list: SQL, now: Date): Promise<void> {
  const { rows } = await tx.execute<{
    id: string;
  }>(sql`SELECT DISTINCT u.id FROM employees e JOIN users u ON u.id = e.user_id
    WHERE e.organization_id = ${org} AND e.id IN (${list}) AND u.platform_admin = false AND u.platform_purchasing = false
      AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id)
      AND NOT EXISTS (SELECT 1 FROM establishment_group_managers g WHERE g.user_id = u.id)
      AND NOT EXISTS (SELECT 1 FROM employees o WHERE o.user_id = u.id AND o.anonymized_at IS NULL)`);
  await anonymizeAccounts(
    tx,
    rows.map((r) => r.id),
    now,
  );
}

/** Conversations avec IA.LTAIR qui citent ces personnes : lues avant que leur nom ne soit remplacé. */
async function forgetInChats(tx: Tx, table: "employees" | "customers", org: string, list: SQL): Promise<void> {
  const { rows } = await tx.execute<{ name: string }>(
    sql`SELECT concat_ws(' ', first_name, last_name) AS name FROM ${sql.identifier(table)} WHERE organization_id = ${org} AND id IN (${list})`,
  );
  await oublierDansConversations(
    tx,
    org,
    rows.map((r) => r.name),
  );
}

/**
 * Effacement ou anonymisation d'une liste de fiches (déjà filtrées par organisation et par les fiches gardées).
 * Rend les cartes de fidélité à vider aussi chez Google, une fois la transaction finie.
 */
async function apply(tx: Tx, key: RetentionRuleKey, org: string, ids: string[], now: Date): Promise<string[] | void> {
  const list = sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const n = now.toISOString();
  switch (key) {
    case "salarie_identite": {
      await forgetInChats(tx, "employees", org, list);
      // Bulletins de paie (Code du travail D3243-8, C13-147) : tant qu'il en reste à garder, le nom et la date de naissance restent
      // aussi, sinon personne ne pourrait les retrouver pour les rendre au salarié.
      const garde = bulletinGarde(monthsAgo(now, ruleOf(key)!.months).toISOString());
      await tx.execute(sql`UPDATE employees e SET first_name = CASE WHEN ${garde} THEN first_name ELSE 'Ancien' END,
        last_name = CASE WHEN ${garde} THEN last_name ELSE 'salarié n° ' || registry_number END,
        birth_name = CASE WHEN ${garde} THEN birth_name ELSE 'salarié n° ' || registry_number END,
        birth_date = CASE WHEN ${garde} THEN birth_date END,
        gender = NULL, birth_place = NULL, nationality = NULL, birth_country = NULL, birth_department = NULL, family_situation = NULL,
        work_permit_type = NULL, work_permit_number = NULL, work_permit_expiry = NULL, work_permits = '[]'::jsonb, email = NULL, phone = NULL,
        address_line = NULL, postal_code = NULL, city = NULL, emergency_contact = NULL, emergency_phone = NULL, disability = false,
        medical_visit_date = NULL, medical_visit_next_due = NULL, reinforced_medical = false, notes = NULL, anonymized_at = ${n}, updated_at = ${n}
        WHERE organization_id = ${org} AND id IN (${list})`);
      // Lignes et textes des tables rattachées à la fiche : liste dans src/lib/privacy/textes-libres.ts (C12-358).
      await effacerTextesTx(tx, org, TEXTES_SALARIE, "employee_id", list);
      await tx.execute(sql`DELETE FROM employee_files x USING employees e WHERE e.id = x.employee_id
        AND x.organization_id = ${org} AND x.employee_id IN (${list}) AND (x.category <> 'bulletin' OR NOT ${garde})`);
      await eraseFormerAccounts(tx, org, list, now);
      await forgetTabletPeople(tx, org, { employeeIds: ids });
      return;
    }
    case "salarie_banque":
      await tx.execute(sql`UPDATE employees SET iban_enc = NULL, social_security_enc = NULL, bic = NULL, account_holder = NULL, updated_at = ${n}
        WHERE organization_id = ${org} AND id IN (${list})`);
      return;
    case "pointages":
      await tx.execute(sql`SELECT set_config('altair.purge_organization', ${org}, true)`);
      await tx.execute(sql`DELETE FROM clock_events WHERE organization_id = ${org} AND id IN (${list})`);
      await tx.execute(sql`SELECT set_config('altair.purge_organization', '', true)`);
      return;
    case "signatures":
      await tx.execute(sql`DELETE FROM planning_signatures WHERE organization_id = ${org} AND id IN (${list})`);
      await tx.execute(sql`DELETE FROM hygiene_rule_signatures WHERE organization_id = ${org} AND id IN (${list})`);
      return;
    case "candidats":
      await tx.execute(
        sql`DELETE FROM candidates WHERE organization_id = ${org} AND stage <> 'embauche' AND id IN (${list})`,
      );
      return;
    case "clients": {
      await forgetInChats(tx, "customers", org, list);
      await tx.execute(sql`UPDATE customers SET first_name = NULL, last_name = ${ANON}, phone = NULL, email = NULL, notes = NULL, allergies = NULL,
        preferences = NULL, birthday = NULL, vip = false, tags = '{}', consent_email = false, consent_sms = false, consent_whatsapp = false, consent_email_tracking = false,
        consent_at = ${n}, consent_source = 'effacement', anonymized_at = ${n}, updated_at = ${n} WHERE organization_id = ${org} AND id IN (${list})`);
      // Comme l'effacement demandé par le client : la carte de fidélité part aussi. Rangée dans Google Wallet, elle gardait son
      // prénom chez Google après l'anonymisation (C12-356).
      // Demandes RGPD et ajustements de points ; réservations, devis, demandes et envois ont leur propre règle.
      await effacerTextesTx(tx, org, TEXTES_CLIENT, "customer_id", list, ["loyalty_cards", "reservations", "quotes"]);
      const { rows } = await tx.execute<{ id: string; google: boolean }>(
        sql`DELETE FROM loyalty_cards WHERE organization_id = ${org} AND customer_id IN (${list}) RETURNING id, google_wallet_at IS NOT NULL AS google`,
      );
      return rows.filter((r) => r.google).map((r) => r.id);
    }
    case "prospects":
      await tx.execute(sql`DELETE FROM leads WHERE organization_id = ${org} AND id IN (${list})`);
      return;
    case "devis_acceptes":
    case "devis_autres":
      await viderTextesTx(tx, org, "quotes", TEXTES_CLIENT.quotes!, sql`id IN (${list})`, [sql`updated_at = ${n}`]);
      return;
    case "reservations":
      await viderTextesTx(tx, org, "reservations", TEXTES_CLIENT.reservations!, sql`id IN (${list})`, [
        sql`updated_at = ${n}`,
      ]);
      return;
    case "liste_attente":
      await tx.execute(sql`DELETE FROM reservation_waitlist WHERE organization_id = ${org} AND id IN (${list})`);
      return;
    case "marketing":
      await tx.execute(sql`DELETE FROM campaign_recipients WHERE organization_id = ${org} AND id IN (${list})`);
      await tx.execute(sql`DELETE FROM whatsapp_sends WHERE organization_id = ${org} AND id IN (${list})`);
      return;
    case "telechargements":
      await tx.execute(sql`SELECT set_config('altair.purge_organization', ${org}, true)`);
      await tx.execute(sql`DELETE FROM file_downloads WHERE organization_id = ${org} AND id IN (${list})`);
      await tx.execute(sql`SELECT set_config('altair.purge_organization', '', true)`);
      return;
    case "emails":
      await tx.execute(
        sql`DELETE FROM email_outbox WHERE organization_id = ${org} AND status <> 'en_attente' AND id IN (${list})`,
      );
      return;
    case "photos_haccp":
      // Photos en ajout seul (déclencheurs) : levée seulement dans cette transaction, comme pour les pointages.
      await tx.execute(sql`SELECT set_config('altair.purge_organization', ${org}, true)`);
      await tx.execute(
        sql`DELETE FROM reception_control_photos WHERE organization_id = ${org} AND control_id IN (${list})`,
      );
      await tx.execute(
        sql`DELETE FROM cleaning_record_photos WHERE organization_id = ${org} AND record_id IN (${list})`,
      );
      await tx.execute(sql`SELECT set_config('altair.purge_organization', '', true)`);
      return;
  }
}

async function stateOf(dbx: DB | Tx, org: string, key: RetentionRuleKey) {
  const S = schema.retentionStates;
  await dbx.insert(S).values({ organizationId: org, ruleKey: key }).onConflictDoNothing();
  const [s] = await dbx
    .select()
    .from(S)
    .where(and(eq(S.organizationId, org), eq(S.ruleKey, key)));
  return s!;
}

/**
 * Règles d'une organisation qui ont une fiche arrivée à échéance ou proche de l'être (préavis compris), lues en une seule
 * requête (C12-030). Pour les autres, il n'y a rien à annoncer ni à effacer : `markQuiet` note seulement le passage.
 */
async function busyRules(dbx: DB, org: string, now: Date): Promise<Set<RetentionRuleKey>> {
  const parts = RETENTION_RULES.map((r) => {
    const soon = new Date(monthsAgo(now, r.months).getTime() + NOTICE_WINDOW_DAYS * DAY);
    return sql`SELECT ${r.key}::text AS k WHERE EXISTS (SELECT 1 FROM (${dueQuery(r.key, org, soon)}) d
      WHERE NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.organization_id = ${org} AND h.rule_key = ${r.key} AND h.entity_id = d.id))`;
  });
  const { rows } = await dbx.execute<{ k: RetentionRuleKey }>(sql.join(parts, sql` UNION ALL `));
  return new Set(rows.map((r) => r.k));
}

/** Règles sans rien à faire : même trace qu'un passage de `runRetentionRule` qui n'a rien trouvé. */
async function markQuiet(dbx: DB, org: string, keys: RetentionRuleKey[], now: Date): Promise<void> {
  if (!keys.length) return;
  const S = schema.retentionStates;
  const noticeOld = new Date(now.getTime() - NOTICE_DAYS * DAY).toISOString();
  await dbx
    .insert(S)
    .values(keys.map((ruleKey) => ({ organizationId: org, ruleKey, lastRunAt: now })))
    .onConflictDoUpdate({
      target: [S.organizationId, S.ruleKey],
      set: {
        lastRunAt: now,
        lastApplied: sql`CASE WHEN ${S.firstNoticeAt} <= ${noticeOld} THEN 0 ELSE ${S.lastApplied} END`,
      },
    });
}

/** Règles à dérouler une par une. Une lecture groupée refusée ne fait rien sauter : toutes sont alors déroulées. */
async function rulesToRun(dbx: DB, org: string, now: Date) {
  try {
    const busy = await busyRules(dbx, org, now);
    await markQuiet(
      dbx,
      org,
      RETENTION_RULES.filter((r) => !busy.has(r.key)).map((r) => r.key),
      now,
    );
    return RETENTION_RULES.filter((r) => busy.has(r.key));
  } catch (e) {
    console.error(`[conservation] lecture groupée en échec pour ${org}, règles déroulées une par une`, e);
    return RETENTION_RULES;
  }
}

/**
 * Premier jour où une fiche annoncée peut disparaître (C16-317) : 30 jours après le premier préavis, et jamais avant son propre terme.
 * Le rappel de chaque semaine redisait « dans 30 jours », même deux jours avant l'effacement.
 */
async function firstErasure(
  dbx: DB | Tx,
  key: RetentionRuleKey,
  org: string,
  cutoff: Date,
  firstNoticeAt: Date,
  now: Date,
) {
  let low = 0,
    high = NOTICE_WINDOW_DAYS;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((await dueIds(dbx, key, org, new Date(cutoff.getTime() + mid * DAY))).length) high = mid;
    else low = mid + 1;
  }
  return new Date(Math.max(firstNoticeAt.getTime() + NOTICE_DAYS * DAY, now.getTime() + low * DAY));
}

/** Une règle pour une organisation : préavis, puis effacement si le préavis a 30 jours. */
export async function runRetentionRule(org: string, key: RetentionRuleKey, now: Date, dbx: DB = defaultDb) {
  const rule = ruleOf(key)!;
  const S = schema.retentionStates;
  const cutoff = monthsAgo(now, rule.months);
  const st = await stateOf(dbx, org, key);
  let notified = 0,
    applied = 0;
  // Au-delà de la fenêtre sans rappel (accès arrêté, personne à prévenir), une fiche a pu arriver à échéance sans avoir
  // jamais été annoncée : les 30 jours repartent (C16-163).
  const followed = !!st.lastNoticeAt && now.getTime() - st.lastNoticeAt.getTime() <= NOTICE_WINDOW_DAYS * DAY;
  const firstNoticeAt = followed ? st.firstNoticeAt : null;
  const upcoming = await dueIds(dbx, key, org, new Date(cutoff.getTime() + NOTICE_WINDOW_DAYS * DAY));
  if (
    upcoming.length &&
    (!st.lastNoticeAt ||
      now.getTime() - st.lastNoticeAt.getTime() >= NOTICE_REPEAT_DAYS * DAY ||
      upcoming.length > st.lastNoticeCount)
  ) {
    // Le préavis et sa date d'un seul tenant (C16-233) : une panne entre les deux le renvoyait à chaque passe, sans que les 30
    // jours partent.
    const from = await firstErasure(dbx, key, org, cutoff, firstNoticeAt ?? now, now);
    const href = `/administration/donnees/conservation#${key}`;
    const told = await ifSomeoneTold(dbx, async (tx) => {
      // Le rappel de la semaine remplace le précédent : une seule ligne non lue par règle.
      await settleNotifications(tx, org, { kinds: ["conservation_preavis"], href });
      const r = await dispatchNotification(tx, org, await membersWith(tx, org, "privacy.manage"), {
        category: "securite",
        kind: "conservation_preavis",
        title: `Données personnelles : ${pluriel(upcoming.length, "fiche arrive", "fiches arrivent")} au bout de ${upcoming.length > 1 ? "leur" : "sa"} durée de conservation`,
        body: `${rule.label} : ${rule.action === "effacer" ? "effacement" : "anonymisation"} après ${durationLabel(rule.months)} (${rule.start.toLowerCase().replace(/ \((.+)\)$/, " : $1")}) à partir du ${frDate(from)}. Gardez une fiche avec un motif si besoin.`,
        href,
      });
      mustReach(r);
      await tx
        .update(S)
        .set({ firstNoticeAt: firstNoticeAt ?? now, lastNoticeAt: now, lastNoticeCount: upcoming.length })
        .where(eq(S.id, st.id));
      return true;
    });
    if (told) notified = upcoming.length;
  }
  const elapsed = (d: Date | null) => !!d && now.getTime() - d.getTime() >= NOTICE_DAYS * DAY;
  const noticeOld = elapsed(firstNoticeAt);
  if (noticeOld) {
    let google: string[] = [];
    applied = await dbx.transaction(async (tx) => {
      const ids = await dueIdsTenus(tx, key, org, cutoff);
      if (!ids.length) return 0;
      google = (await apply(tx, key, org, ids, now)) ?? [];
      await writeAudit(tx, {
        organizationId: org,
        userId: null,
        action: "retention.apply",
        entityType: "retention_rule",
        source: "systeme",
        after: { rule: key, action: rule.action, months: rule.months, count: ids.length, ids: ids.slice(0, 500) },
      });
      return ids.length;
    });
    await closeGoogleCards({ organizationId: org, userId: null }, google, dbx);
  }
  await dbx
    .update(S)
    .set({ lastRunAt: now, ...(elapsed(st.firstNoticeAt) ? { lastApplied: applied } : {}) })
    .where(eq(S.id, st.id));
  return { notified, applied };
}

/** Passe de la nuit (à partir de 2 h), une fois par jour et par organisation. Ne lève jamais. */
export async function runRetention(
  now = new Date(),
  opts: { hour?: number; force?: boolean } = {},
  dbx: DB = defaultDb,
) {
  const out = {
    organizations: 0,
    notified: 0,
    applied: 0,
    technical: 0,
    auditIps: 0,
    healthSealed: 0,
    failed: [] as string[],
  };
  if (!opts.force && (opts.hour ?? 2) < 2) return out;
  const S = schema.retentionStates;
  const orgs = await dbx
    .select({ id: schema.organizations.id })
    .from(schema.organizations)
    .where(
      and(
        eq(schema.organizations.isDemo, false),
        organisationOuverte(schema.organizations.id),
        sql`NOT EXISTS (SELECT 1 FROM ${S} s WHERE s.organization_id = ${schema.organizations.id} AND s.last_run_at > ${new Date(now.getTime() - 20 * 3600_000)})`,
      ),
    );
  for (const o of orgs) {
    out.organizations++;
    for (const r of await rulesToRun(dbx, o.id, now)) {
      try {
        const x = await runRetentionRule(o.id, r.key, now, dbx);
        out.notified += x.notified;
        out.applied += x.applied;
      } catch (e) {
        out.failed.push(r.label);
        console.error(`[conservation] règle ${r.key} en échec pour ${o.id}`, e);
      }
    }
  }
  // Traces techniques hors organisation, sans préavis. Chacune à part (C12-028) : une qui échoue n'empêche pas les suivantes.
  const avant = (ms: number) => new Date(now.getTime() - ms).toISOString();
  // Une session expirée ne sert plus à rien, mais gardait l'adresse IP et l'appareil sans limite (audit du 23/12/2026).
  const old = avant(EXPIRED_SESSION_DAYS * DAY);
  const traces: [label: string, counted: boolean, query: SQL][] = [
    [
      "appareils connus",
      true,
      sql`DELETE FROM known_devices WHERE last_seen_at < ${monthsAgo(now, DEVICE_MONTHS).toISOString()}`,
    ],
    [
      "essais de connexion",
      true,
      sql`DELETE FROM auth_throttle WHERE created_at < ${avant(THROTTLE_HOURS * 3600_000)}`,
    ],
    ["sessions expirées", true, sql`DELETE FROM sessions WHERE expires_at < ${old}`],
    ["codes expirés", true, sql`DELETE FROM mfa_challenges WHERE expires_at < ${old}`],
    // Conversations avec IA.LTAIR : un an sans question (v0.907). Leur auteur peut les effacer avant.
    [
      "conversations IA.LTAIR",
      true,
      sql`DELETE FROM ai_conversations WHERE updated_at < ${avant(CONVERSATION_DAYS * DAY)}`,
    ],
    // Réponses des envois de formulaire (15 minutes utiles) : elles peuvent citer un nom.
    ["envois de formulaire", false, sql`DELETE FROM envois_uniques WHERE created_at < ${avant(ENVOI_GARDE_MS)}`],
    // Notes lues chez Google par un restaurant qui a déconnecté son compte avant la v0.4520 (C13-188).
    [
      "notes Google sans compte relié",
      true,
      sql`DELETE FROM review_platform_ratings r WHERE r.origin = 'google' AND NOT EXISTS (
        SELECT 1 FROM integration_connections c WHERE c.organization_id = r.organization_id AND c.provider = ${GOOGLE_ACCOUNT_PROVIDER})`,
    ],
    // Pièces jointes dont l'e-mail a été effacé (C12-019) : plus personne ne peut les ouvrir, mais elles portaient des noms.
    [
      "pièces jointes sans e-mail",
      true,
      sql`DELETE FROM email_attachments a WHERE a.created_at < ${avant(ORPHAN_ATTACHMENT_DAYS * DAY)}
        AND NOT EXISTS (SELECT 1 FROM email_outbox o WHERE o.attachment_id = a.id)`,
    ],
    // Liens personnels des e-mails partis, ou en échec et trop anciens pour être renvoyés (C13-041) : le message reste, sans la clé.
    [
      "liens des e-mails partis",
      false,
      sql`UPDATE email_outbox SET text = regexp_replace(text, ${LINK_KEY_SQL}, ${`\\1${LINK_KEY_MASK}`}, 'g')
        WHERE (status = 'envoye' OR (status = 'echec' AND created_at < ${avant(STALE_DAYS * DAY)})) AND text ~ ${LINK_KEY_SQL}`,
    ],
  ];
  for (const [label, counted, query] of traces) {
    try {
      const r = await dbx.execute(query);
      if (counted) out.technical += r.rowCount ?? 0;
    } catch (e) {
      out.failed.push(label);
      console.error(`[conservation] ${label}`, e);
    }
  }
  // Adresse IP du journal « qui a fait quoi » après 1 an (AUDIT_IP_MONTHS, durée tenue par la base) ; le reste de la ligne reste.
  try {
    const r = await dbx.execute<{ erased: number; skipped: number }>(
      sql`SELECT erased, skipped FROM altair_audit_erase_ips(${AUDIT_IP_BATCH})`,
    );
    out.auditIps = Number(r.rows[0]?.erased ?? 0);
    if (Number(r.rows[0]?.skipped ?? 0) > 0)
      console.error(`[conservation] ${pluriel(r.rows[0]?.skipped, "ligne")} du journal non intactes : IP gardée`);
  } catch (e) {
    out.failed.push("adresses IP du journal");
    console.error("[conservation] IP du journal", e);
  }
  // Données de santé écrites en clair avant leur chiffrement (allergies, audit sécurité tour 1) : scellées par lots.
  try {
    out.healthSealed = await sealPlainHealthData(dbx);
  } catch (e) {
    out.failed.push("chiffrement des données de santé");
    console.error("[conservation] chiffrement des données de santé", e);
  }
  return out;
}

/** Écran « Durées de conservation » : chaque règle, ses prochains effacements et les fiches gardées. */
export async function retentionOverview(ctx: AccessContext, now = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "privacy.view");
  const org = ctx.organizationId;
  // Les fiches gardées portent un motif écrit (litige…) sur une personne : jamais montrées à qui ne voit pas tous les établissements.
  const wholeAccount = await coversAllEstablishments(ctx, dbx);
  const S = schema.retentionStates,
    H = schema.retentionHolds;
  const [states, holds] = await Promise.all([
    dbx.select().from(S).where(eq(S.organizationId, org)),
    dbx.select().from(H).where(eq(H.organizationId, org)),
  ]);
  const names = new Map<string, string>();
  if (wholeAccount)
    for (const r of RETENTION_RULES) {
      const ids = holds.filter((h) => h.ruleKey === r.key).map((h) => h.entityId);
      for (const x of await recordLabels(dbx, r.key, org, ids)) names.set(`${r.key}:${x.id}`, x.label);
    }
  const rules = [];
  for (const r of RETENTION_RULES) {
    const cutoff = monthsAgo(now, r.months);
    const [due, soon] = await Promise.all([
      dueIds(dbx, r.key, org, cutoff),
      dueIds(dbx, r.key, org, new Date(cutoff.getTime() + NOTICE_WINDOW_DAYS * DAY)),
    ]);
    const st = states.find((s) => s.ruleKey === r.key) ?? null;
    rules.push({
      ...r,
      due: due.length,
      soon: soon.length,
      firstNoticeAt: st?.firstNoticeAt ?? null,
      lastRunAt: st?.lastRunAt ?? null,
      lastApplied: st?.lastApplied ?? 0,
      // Le nom de la fiche gardée (C07-061) : sans lui, deux litiges ne se distinguaient pas au moment d'en libérer un.
      holds: wholeAccount
        ? holds
            .filter((h) => h.ruleKey === r.key)
            .map((h) => ({ ...h, label: names.get(`${r.key}:${h.entityId}`) ?? null }))
        : [],
    });
  }
  return { rules, wholeAccount, canManage: wholeAccount && hasPermission(ctx, "privacy.manage") };
}

/** Garder une fiche au-delà de sa durée, avec un motif écrit (litige en cours…). Tracé. */
export async function holdRecord(
  ctx: AccessContext,
  input: { ruleKey: string; entityId: string; reason: string },
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "privacy.manage");
  await requireAllEstablishments(ctx, dbx);
  const rule = ruleOf(input.ruleKey);
  const reason = input.reason.trim();
  if (!rule || !HOLDABLE.includes(rule.key)) throw new RetentionError("Règle inconnue.");
  if (!/^[0-9a-f-]{36}$/i.test(input.entityId)) throw new RetentionError("Fiche inconnue.");
  if (reason.length < 3 || reason.length > 500) throw new RetentionError("Écrivez le motif (3 à 500 caractères).");
  return dbx.transaction(async (tx) => {
    // Après l'effacement en cours s'il y en a un : « gardée » s'affichait pour une fiche effacée au même moment (C12-375).
    await tenirRegle(tx, ctx.organizationId, rule.key);
    const soon = await dueIds(
      tx,
      rule.key,
      ctx.organizationId,
      new Date(monthsAgo(now, rule.months).getTime() + NOTICE_WINDOW_DAYS * DAY),
    );
    if (!soon.includes(input.entityId))
      throw new RetentionError("Cette fiche n'arrive pas au bout de sa durée de conservation.");
    const [h] = await tx
      .insert(schema.retentionHolds)
      .values({
        organizationId: ctx.organizationId,
        ruleKey: rule.key,
        entityId: input.entityId,
        reason,
        createdBy: ctx.userId,
      })
      .onConflictDoNothing()
      .returning();
    if (h)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "retention.hold",
        entityType: "retention_hold",
        entityId: h.id,
        reason,
        after: { rule: rule.key, entityId: input.entityId },
      });
    return h ?? null;
  });
}

/** Ne plus garder une fiche : elle repart avec la règle (au prochain passage, après le préavis déjà donné). */
export async function releaseHold(ctx: AccessContext, holdId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "privacy.manage");
  await requireAllEstablishments(ctx, dbx);
  const H = schema.retentionHolds;
  return dbx.transaction(async (tx) => {
    const [h] = await tx
      .delete(H)
      .where(and(eq(H.id, holdId), eq(H.organizationId, ctx.organizationId)))
      .returning();
    if (!h) throw new RetentionError("Fiche gardée introuvable.", { code: "introuvable" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "retention.release",
      entityType: "retention_hold",
      entityId: h.id,
      before: { rule: h.ruleKey, entityId: h.entityId, reason: h.reason },
    });
  });
}

/** Règles dont une fiche peut être gardée une par une (les autres sont des traces : pointages, signatures, envois, téléchargements). */
export const HOLDABLE: readonly RetentionRuleKey[] = [
  "salarie_identite",
  "salarie_banque",
  "candidats",
  "clients",
  "prospects",
  "devis_acceptes",
  "devis_autres",
  "reservations",
];

function labelQuery(key: RetentionRuleKey, ids: SQL): SQL | null {
  switch (key) {
    case "salarie_identite":
    case "salarie_banque":
      return sql`SELECT id, first_name || ' ' || last_name || ' (matricule ' || registry_number || ')' AS label FROM employees WHERE id IN (${ids})`;
    case "candidats":
      return sql`SELECT id, first_name || ' ' || last_name AS label FROM candidates WHERE id IN (${ids})`;
    case "clients":
      return sql`SELECT id, coalesce(first_name || ' ', '') || last_name AS label FROM customers WHERE id IN (${ids})`;
    case "prospects":
      return sql`SELECT id, contact_name || ' · ' || title AS label FROM leads WHERE id IN (${ids})`;
    case "devis_acceptes":
    case "devis_autres":
      return sql`SELECT id, 'Devis ' || number || ' · ' || client_name AS label FROM quotes WHERE id IN (${ids})`;
    case "reservations":
      return sql`SELECT id, name || ' · ' || to_char(day, 'DD/MM/YYYY') AS label FROM reservations WHERE id IN (${ids})`;
    default:
      return null;
  }
}

/** Fiches d'une règle qui arrivent au bout de leur durée dans les 37 jours, avec un libellé court (pour en garder une). */
export async function upcomingRecords(
  ctx: AccessContext,
  key: RetentionRuleKey,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<{ id: string; label: string }[]> {
  assertPermission(ctx, "privacy.view");
  const rule = ruleOf(key);
  if (!rule || !HOLDABLE.includes(rule.key)) return [];
  if (!(await coversAllEstablishments(ctx, dbx))) return [];
  const ids = (
    await dueIds(
      dbx,
      rule.key,
      ctx.organizationId,
      new Date(monthsAgo(now, rule.months).getTime() + NOTICE_WINDOW_DAYS * DAY),
    )
  ).slice(0, 1000);
  return (await recordLabels(dbx, rule.key, ctx.organizationId, ids)).sort((a, b) =>
    a.label.localeCompare(b.label, "fr"),
  );
}

/** Libellé court des fiches d'une règle, dans l'organisation seulement. */
async function recordLabels(dbx: DB, key: RetentionRuleKey, org: string, ids: readonly string[]) {
  if (!ids.length) return [];
  const q = labelQuery(
    key,
    sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    ),
  );
  if (!q) return [];
  return (await dbx.execute<{ id: string; label: string }>(sql`${q} AND organization_id = ${org}`)).rows;
}

export class RetentionError extends DomainError {}

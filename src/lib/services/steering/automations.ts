/**
 * Automatisations : « SI une situation apparaît ALORS prévenir ces personnes » (cloche, et e-mail si la boîte d'envoi est configurée),
 * ou « ALORS préparer un brouillon » (v0.88 : bon de commande, demande d'avoir, demande d'intervention, voir automation-drafts.ts).
 * Les situations viennent des alertes d'ALTAIR, des relances commerciales et des déclencheurs calculés (finances, pointage :
 * automation-triggers.ts), recalculées avec les droits de chaque destinataire : personne ne reçoit ce qu'il ne pourrait pas voir.
 * Un brouillon est préparé avec les droits du créateur de la règle et n'existe dans son module qu'après validation humaine.
 * Arrêt d'urgence : tout s'arrête (signalements, brouillons, rapports programmés).
 * Droits : `automations.manage` (propriétaire, administrateur, direction).
 */
import { pluriel } from "@/lib/format/pluriel";
import { and, eq, gte, inArray, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  ACTIONS,
  ACTION_PERMISSION,
  EVENT_WINDOW_HOURS,
  GROUP_COVERS,
  MAX_ITEMS_PER_PASS,
  RuleParamsError,
  SEVERITIES,
  TRIGGERS,
  inRunWindow,
  isActionAllowed,
  isComputedTrigger,
  isDraftAction,
  isEventTrigger,
  isOnceTrigger,
  matches,
  parseRuleParams,
  mergeSituations,
  situationKey,
  triggerLabel,
  type DraftAction,
  type RuleParams,
  type Situation,
} from "@/lib/automations/rules";
import { computedSituations } from "@/lib/services/steering/automation-triggers";
import { IMMEDIATE_WINDOW_DAYS, reviewAlertsEnabled, sourceLabel as reviewSourceLabel } from "@/lib/reputation/rules";
import { prepareDrafts } from "@/lib/services/steering/automation-drafts";
import { listAlerts } from "@/lib/services/core/alerts";
import { dueFollowUps } from "@/lib/services/marketing/commercial";
import { leadHref } from "@/lib/commercial/rules";
import { loadAccessContext } from "@/lib/services/core/access";
import { activeMailConfig, enqueueMail } from "@/lib/services/core/mail";
import { dispatchNotification, leavePlan, settleNotifications } from "@/lib/services/core/notification-center";
import { writeAudit } from "@/lib/services/core/audit";
import { requireAllEstablishments, requireEstablishment } from "@/lib/services/core/scope";
import {
  RuleConditionsError,
  conditionsAllowNow,
  delayElapsed,
  keywordMatches,
  parseConditions,
  parseDelay,
  type RuleConditions,
} from "@/lib/automations/advanced";
import { isoWeekday } from "@/lib/ops/rules";
import { parisHHMM } from "@/lib/team/clock";

import { AutomationError } from "@/lib/automations/errors";
const R = schema.automationRules;

export const ruleSchema = z
  .object({
    name: z.string().trim().min(2, "Nom de la règle obligatoire").max(120),
    trigger: z.enum(TRIGGERS.map((t) => t.code) as [string, ...string[]], { message: "Situation invalide" }),
    minSeverity: z.enum(SEVERITIES.map((s) => s.code) as [string, ...string[]]).default("warning"),
    establishmentId: z
      .string()
      .uuid()
      .optional()
      .nullable()
      .or(z.literal(""))
      .transform((v) => v || null),
    recipientIds: z.array(z.string().uuid()).min(1, "Choisissez au moins une personne à prévenir").max(30),
    byEmail: z.boolean().default(false),
    /** ALORS : prévenir (défaut) ou préparer un brouillon (v0.88). */
    action: z
      .enum(ACTIONS.map((a) => a.code) as [string, ...string[]], { message: "Action invalide" })
      .default("notify"),
    /** Seuils (chaînes décimales ; minutes entières), validés selon la situation (PARAMS_SPEC). */
    params: z.record(z.string(), z.unknown()).optional().nullable(),
    /** Éditeur avancé (v0.167, AUTO-ADV-001 à 003) : conditions, délai, personne qui valide avant envoi. */
    conditions: z
      .object({
        weekdays: z.unknown().optional(),
        hourFrom: z.unknown().optional(),
        hourTo: z.unknown().optional(),
        keyword: z.unknown().optional(),
      })
      .optional()
      .nullable(),
    delayMinutes: z.union([z.number(), z.string()]).optional().nullable(),
    approverId: z
      .string()
      .uuid("Personne qui valide invalide")
      .optional()
      .nullable()
      .or(z.literal(""))
      .transform((v) => v || null),
  })
  .transform((v, c) => {
    if (!isActionAllowed(v.action, v.trigger)) {
      c.addIssue({
        code: "custom",
        message: "Cette action n'est pas possible pour cette situation.",
        path: ["action"],
      });
      return z.NEVER;
    }
    let conditions: RuleConditions, delayMinutes: number;
    try {
      conditions = parseConditions(v.conditions);
      delayMinutes = parseDelay(v.delayMinutes);
    } catch (e) {
      c.addIssue({
        code: "custom",
        message: e instanceof RuleConditionsError ? e.message : "Condition invalide.",
        path: ["conditions"],
      });
      return z.NEVER;
    }
    // Une règle « préparer un brouillon » a déjà sa validation humaine (le brouillon) : pas de double validation.
    if (v.approverId && isDraftAction(v.action)) {
      c.addIssue({
        code: "custom",
        message: "Validation avant envoi : réservée aux règles qui préviennent.",
        path: ["approverId"],
      });
      return z.NEVER;
    }
    try {
      return { ...v, conditions, delayMinutes, params: parseRuleParams(v.trigger, v.params) as RuleParams };
    } catch (e) {
      c.addIssue({
        code: "custom",
        message: e instanceof RuleParamsError ? e.message : "Seuil invalide.",
        path: ["params"],
      });
      return z.NEVER;
    }
  });
export type RuleInput = z.input<typeof ruleSchema>;

async function checkInput(ctx: AccessContext, v: z.output<typeof ruleSchema>, dbx: DB) {
  // Règle qui prépare un brouillon : son auteur doit lui-même pouvoir créer ce brouillon (aucune élévation de droits).
  if (isDraftAction(v.action)) assertPermission(ctx, ACTION_PERMISSION[v.action as DraftAction]);
  if (v.establishmentId) await requireEstablishment(ctx, v.establishmentId, dbx);
  else await requireAllEstablishments(ctx, dbx);
  const ids = [...new Set(v.recipientIds)];
  const ok = await dbx
    .select({ id: schema.memberships.userId })
    .from(schema.memberships)
    .where(and(eq(schema.memberships.organizationId, ctx.organizationId), inArray(schema.memberships.userId, ids)));
  if (ok.length !== ids.length) throw new AutomationError("Une personne choisie n'est pas membre de l'organisation.");
  if (v.approverId) {
    const [a] = await dbx
      .select({ id: schema.memberships.userId })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(
        and(
          eq(schema.memberships.organizationId, ctx.organizationId),
          eq(schema.memberships.userId, v.approverId),
          isNull(schema.users.disabledAt),
        ),
      );
    if (!a) throw new AutomationError("La personne qui valide doit être un membre actif de l'organisation.");
  }
  return ids;
}

export async function createRule(ctx: AccessContext, input: RuleInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "automations.manage");
  const v = ruleSchema.parse(input);
  const recipientIds = await checkInput(ctx, v, dbx);
  return dbx.transaction(async (tx) => {
    const [r] = await tx
      .insert(R)
      .values({ organizationId: ctx.organizationId, ...v, recipientIds, createdBy: ctx.userId })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "automation.create",
      entityType: "automation_rule",
      entityId: r!.id,
      after: r,
    });
    return r!;
  });
}

/** Arrêt d'urgence (motif obligatoire) ou reprise. */
export async function setPaused(
  ctx: AccessContext,
  paused: boolean,
  reason: string | null,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "automations.manage");
  const why = reason?.trim() || null;
  if (paused && (!why || why.length < 3))
    throw new AutomationError("Indiquez en quelques mots pourquoi vous arrêtez tout.");
  await requireAllEstablishments(ctx, dbx);
  const values = {
    paused,
    pausedReason: paused ? why : null,
    pausedBy: paused ? ctx.userId : null,
    pausedAt: paused ? now : null,
  };
  await dbx.transaction(async (tx) => {
    await tx
      .insert(schema.automationSettings)
      .values({ organizationId: ctx.organizationId, ...values })
      .onConflictDoUpdate({ target: schema.automationSettings.organizationId, set: values });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: paused ? "automation.emergency_stop" : "automation.resume",
      entityType: "automation_settings",
      entityId: ctx.organizationId,
      after: { paused, reason: why },
    });
  });
}

export async function automationState(organizationId: string, dbx: DB = defaultDb) {
  const [s] = await dbx
    .select()
    .from(schema.automationSettings)
    .where(eq(schema.automationSettings.organizationId, organizationId));
  return s ?? { organizationId, paused: false, pausedReason: null, pausedBy: null, pausedAt: null };
}

/** Situations visibles par une personne, pour un type donné, sur les établissements de la règle. */
const frDay = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const plusDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Événements récents (annulation, groupe, devis accepté), dans les établissements de la personne et selon ses droits. */
async function eventsFor(
  person: AccessContext,
  trigger: string,
  ests: string[],
  today: string,
  now: Date,
  dbx: DB,
): Promise<Situation[]> {
  const since = new Date(now.getTime() - EVENT_WINDOW_HOURS * 3_600_000);
  const Rv = schema.reservations;
  if (trigger === "resa_annulee" || trigger === "groupe") {
    if (!hasPermission(person, "reservations.view")) return [];
    const base = [eq(Rv.organizationId, person.organizationId), inArray(Rv.establishmentId, ests), gte(Rv.day, today)];
    if (trigger === "resa_annulee") {
      const rows = await dbx
        .select()
        .from(Rv)
        .where(
          and(
            ...base,
            eq(Rv.status, "annulee"),
            isNotNull(Rv.cancelledAt),
            gte(Rv.cancelledAt, since),
            lte(Rv.day, plusDays(today, 1)),
          ),
        );
      return rows.map((r) => ({
        kind: "resa_annulee",
        severity: r.day === today ? "danger" : "warning",
        title: `Réservation annulée : ${r.name} (${r.covers} couv.)`,
        detail: `${r.day === today ? "Aujourd'hui" : "Demain"} à ${r.time}${r.cancelReason ? ` · ${r.cancelReason}` : ""} : la table se libère`,
        href: `/reservations/${r.id}`,
      }));
    }
    const rows = await dbx
      .select()
      .from(Rv)
      .where(and(...base, ne(Rv.status, "annulee"), gte(Rv.covers, GROUP_COVERS), gte(Rv.createdAt, since)));
    return rows.map((r) => ({
      kind: "groupe",
      severity: "warning",
      title: `Réservation de groupe : ${r.name} (${r.covers} couv.)`,
      detail: `Le ${frDay(r.day)} à ${r.time}${r.request ? ` · ${r.request}` : ""}`,
      href: `/reservations/${r.id}`,
    }));
  }
  if (trigger === "devis_accepte") {
    if (!hasPermission(person, "quotes.view")) return [];
    const Q = schema.quotes;
    const rows = await dbx
      .select()
      .from(Q)
      .where(
        and(
          eq(Q.organizationId, person.organizationId),
          inArray(Q.establishmentId, ests),
          eq(Q.status, "accepte"),
          isNotNull(Q.acceptedAt),
          gte(Q.acceptedAt, since),
        ),
      );
    return rows.map((q) => ({
      kind: "devis_accepte",
      severity: "warning",
      title: `Devis accepté : ${q.number} (${q.clientName})`,
      detail: `${q.title}${q.eventDate ? ` · le ${frDay(q.eventDate)}` : ""}${q.acceptedVia === "lien" ? " · accepté en ligne" : ""}`,
      href: `/devis/${q.id}`,
    }));
  }
  if (trigger === "avis_negatif") {
    // Alertes d'avis retirées (v0.329, reviewAlertsEnabled).
    if (!reviewAlertsEnabled() || !hasPermission(person, "reviews.view")) return [];
    const V = schema.reviews;
    const rows = await dbx
      .select()
      .from(V)
      .where(
        and(
          eq(V.organizationId, person.organizationId),
          inArray(V.establishmentId, ests),
          gte(V.createdAt, since),
          // Même fenêtre que l'alerte immédiate (applyReviewRules) : un import d'historique ne réveille personne.
          gte(V.reviewedOn, plusDays(today, -IMMEDIATE_WINDOW_DAYS)),
          lte(V.reviewedOn, today),
          inArray(V.ruleAction, ["alerte", "transmettre"]),
          isNull(V.repliedAt),
        ),
      );
    return rows.map((r) => ({
      kind: "avis_negatif",
      severity: r.ruleAction === "alerte" ? "danger" : "warning",
      title: `Nouvel avis ${r.rating} ★ : ${r.author ?? "anonyme"}`,
      detail: `${reviewSourceLabel(r.source)} · reçu le ${frDay(r.reviewedOn)} · ${r.ruleAction === "alerte" ? "alerte immédiate" : "à transmettre"} (règles de réponse)`,
      href: `/reputation/${r.id}`,
      occurrenceKey: `avis_negatif|${r.id}`,
    }));
  }

  return [];
}

async function situationsFor(
  person: AccessContext,
  rule: { trigger: string; establishmentId: string | null; params?: RuleParams },
  today: string,
  dbx: DB,
  now: Date = new Date(),
  notes?: string[],
): Promise<Situation[]> {
  let ests: string[];
  if (rule.establishmentId) ests = canAccessEstablishment(person, rule.establishmentId) ? [rule.establishmentId] : [];
  else if (person.establishmentIds) ests = [...person.establishmentIds];
  else
    ests = (
      await dbx
        .select({ id: schema.establishments.id })
        .from(schema.establishments)
        .where(eq(schema.establishments.organizationId, person.organizationId))
    ).map((e) => e.id);
  if (!ests.length) return [];
  if (isEventTrigger(rule.trigger)) return eventsFor(person, rule.trigger, ests, today, now, dbx);
  // Finances et pointage (v0.88) : calculés avec les droits de la personne (automation-triggers.ts).
  if (isComputedTrigger(rule.trigger, rule.params ?? {})) {
    const r = await computedSituations(
      person,
      { trigger: rule.trigger, params: rule.params ?? {} },
      ests,
      today,
      now,
      dbx,
    );
    notes?.push(...r.notes);
    return r.items;
  }
  if (rule.trigger === "relance") {
    if (!hasPermission(person, "quotes.view")) return [];
    const due = await dueFollowUps(person, ests, today, dbx);
    return due.map((d) => ({
      kind: "relance",
      severity: d.nextActionOn! < today ? "danger" : "warning",
      title: `Relance : ${d.title}`,
      detail: `${d.contactName}${d.nextAction ? ` · ${d.nextAction}` : ""}`,
      href: leadHref(d.establishmentId, d.id),
    }));
  }
  return (await listAlerts(person, ests, today, dbx)).map((a) => ({
    kind: a.kind,
    severity: a.severity,
    title: a.title,
    detail: a.detail,
    href: a.href,
  }));
}

/**
 * Une passe pour une organisation : chaque règle active, pour chaque destinataire, signale les situations nouvelles du jour
 * (cloche ; e-mail récapitulatif si demandé, boîte configurée et organisation réelle). Rien pendant l'arrêt d'urgence.
 */
export async function runAutomations(
  organizationId: string,
  today: string,
  parisHour: number,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  const res = { rules: 0, notified: 0, emailed: 0, drafts: 0, paused: false, outsideHours: false };
  if (!inRunWindow(parisHour)) {
    res.outsideHours = true;
    return res;
  }
  if ((await automationState(organizationId, dbx)).paused) {
    res.paused = true;
    return res;
  }
  const [org] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId));
  if (!org) return res;
  const rules = await dbx
    .select()
    .from(R)
    .where(and(eq(R.organizationId, organizationId), eq(R.enabled, true)));
  const cfg = org.isDemo ? null : await activeMailConfig(organizationId, dbx);
  for (const rule of rules) {
    res.rules++;
    if (isDraftAction(rule.action)) {
      // Règle « préparer » : droits du créateur, idempotence par occurrence, arrêt d'urgence relu dans chaque transaction.
      try {
        const d = await prepareDrafts(rule, today, now, dbx, { cfg });
        res.drafts += d.drafts;
        res.notified += d.notified;
        res.emailed += d.emailed;
      } catch (e) {
        console.error("[automatisations] brouillons", rule.id, e);
      }
      continue;
    }
    let fired = false;
    // AUTO-ADV-001 : jours et plage horaire (Paris) ; hors condition, la règle se tait.
    const cond = (rule.conditions ?? {}) as RuleConditions;
    if (!conditionsAllowNow(cond, isoWeekday(today), parisHHMM(now))) continue;
    if (rule.approverId) {
      // AUTO-ADV-003 : la situation attend la validation (vue avec les droits de la personne qui valide).
      try {
        const q = await queueForApproval(rule, organizationId, today, dbx, now);
        res.notified += q;
        fired = q > 0;
      } catch (e) {
        console.error("[automatisations] validation", rule.id, e);
      }
      if (fired) await dbx.update(R).set({ lastTriggeredAt: new Date() }).where(eq(R.id, rule.id));
      continue;
    }
    // Personne en congé : cloche seulement pour ce qu'un destinataire présent et joignable reçoit aussi (présents d'abord).
    const plan = await leavePlan(
      dbx,
      organizationId,
      rule.recipientIds,
      "automatisations",
      !!(rule.byEmail && cfg),
      now,
    );
    const handled = new Set<string>();
    const recipients = [...rule.recipientIds].sort((a, b) => +plan.resting.has(a) - +plan.resting.has(b));
    // Une personne dont la lecture échoue n'empêche ni les autres personnes ni les règles suivantes (C19-193).
    for (const uid of recipients) {
      try {
        const person = await loadAccessContext(uid, organizationId, dbx);
        if (!person) continue;
        let found = mergeSituations(
          (await situationsFor(person, rule, today, dbx, now)).filter(
            (s) => matches(rule, s) && keywordMatches(cond, s),
          ),
        );
        // AUTO-ADV-002 : seulement les situations qui durent depuis le délai choisi.
        found = await afterDelay(rule, uid, found, dbx, now);
        if (plan.covering.has(uid)) for (const s of found) handled.add(situationKey(s));
        const quiet = (s: Situation) => plan.resting.has(uid) && handled.has(situationKey(s));
        if (found.length && isOnceTrigger(rule.trigger)) {
          // Un événement déjà signalé (un autre jour) ne revient pas.
          const seen = new Set(
            (
              await dbx
                .select({ k: schema.automationRuns.itemKey })
                .from(schema.automationRuns)
                .where(
                  and(
                    eq(schema.automationRuns.ruleId, rule.id),
                    eq(schema.automationRuns.userId, uid),
                    inArray(schema.automationRuns.itemKey, found.map(situationKey)),
                  ),
                )
            ).map((x) => x.k),
          );
          found = found.filter((s) => !seen.has(situationKey(s)));
        }
        if (!found.length) continue;
        const fresh: Situation[] = [];
        await dbx.transaction(async (tx) => {
          // Arrêt d'urgence déclenché pendant la passe : on s'arrête net.
          const [st] = await tx
            .select({ paused: schema.automationSettings.paused })
            .from(schema.automationSettings)
            .where(eq(schema.automationSettings.organizationId, organizationId));
          if (st?.paused) return;
          for (const s of found) {
            const ins = await tx
              .insert(schema.automationRuns)
              .values({
                organizationId,
                ruleId: rule.id,
                userId: uid,
                day: today,
                itemKey: situationKey(s),
                title: s.title.slice(0, 200),
                href: s.href,
                emailed: !!(rule.byEmail && cfg) && !quiet(s),
              })
              .onConflictDoNothing()
              .returning({ id: schema.automationRuns.id });
            if (ins.length) fresh.push(s);
          }
          if (!fresh.length) return;
          const shown = fresh.slice(0, MAX_ITEMS_PER_PASS);
          for (const s of shown)
            await dispatchNotification(tx, organizationId, [uid], {
              category: "automatisations",
              kind: "automatisation",
              title: s.title,
              body: `${rule.name} · ${s.detail}`,
              href: s.href,
              bellOnly: quiet(s) ? [uid] : [],
            });
          if (fresh.length > shown.length)
            await dispatchNotification(tx, organizationId, [uid], {
              category: "automatisations",
              kind: "automatisation",
              title: `${rule.name} : ${pluriel(fresh.length - shown.length, "autre situation")}`,
              body: triggerLabel(rule.trigger),
              href: "/alertes",
              bellOnly: fresh.slice(shown.length).every(quiet) ? [uid] : [],
            });
          res.notified += fresh.length;
          const toMail = fresh.filter((s) => !quiet(s));
          if (rule.byEmail && cfg && toMail.length) {
            const [u] = await tx
              .select({ email: schema.users.email, name: schema.users.displayName })
              .from(schema.users)
              .where(eq(schema.users.id, uid));
            if (u) {
              // Pointage : l'e-mail ne nomme personne (K-139) ; les noms restent dans la cloche, réservée à « clock.view ».
              const clock = TRIGGERS.find((t) => t.code === rule.trigger)?.group === "pointage";
              // Un lien par établissement et par journée (l'URL ne contient ni nom ni salarié, seulement l'établissement et la date).
              const clockLinks = [...new Map(toMail.map((s) => [s.href, 0])).keys()].slice(0, 10);
              const lines = clock
                ? `• ${pluriel(toMail.length, "pointage")} à vérifier\n${clockLinks.map((h) => `  ${cfg.appUrl}${h}`).join("\n")}`
                : toMail.map((s) => `• ${s.title}\n  ${s.detail}\n  ${cfg.appUrl}${s.href}`).join("\n\n");
              const sent = await enqueueMail(
                tx,
                organizationId,
                {
                  kind: "automatisation",
                  to: u.email,
                  subject: clock
                    ? `${rule.name} : ${pluriel(toMail.length, "pointage")} à vérifier`
                    : `${rule.name} : ${pluriel(toMail.length, "situation")} à regarder`,
                  text: `Bonjour ${u.name.split(" ")[0] ?? u.name},\n\nLa règle « ${rule.name} » a repéré :\n\n${lines}\n\nCet e-mail est envoyé par une automatisation d'ALTAIR. Pour la modifier ou tout arrêter : ${cfg.appUrl}/automatisations\n\n${cfg.senderName}`,
                },
                cfg,
              );
              if (sent) res.emailed++;
            }
          }
          fired = true;
        });
      } catch (e) {
        console.error("[automatisations] règle", rule.id, e);
      }
    }
    if (fired) await dbx.update(R).set({ lastTriggeredAt: new Date() }).where(eq(R.id, rule.id));
  }
  return res;
}

type Rule = typeof R.$inferSelect;

/**
 * AUTO-ADV-002 : mémorise la première apparition de chaque situation (règle, personne) et ne garde que celles qui durent
 * depuis le délai. Une situation disparue est oubliée (son délai repartira de zéro si elle revient).
 */
async function afterDelay(rule: Rule, uid: string, found: Situation[], dbx: DB, now: Date): Promise<Situation[]> {
  if (!rule.delayMinutes) return found;
  const P = schema.automationPending;
  const keys = found.map(situationKey);
  return dbx.transaction(async (tx) => {
    await tx.delete(P).where(
      and(
        eq(P.ruleId, rule.id),
        eq(P.userId, uid),
        keys.length
          ? sql`${P.itemKey} NOT IN (${sql.join(
              keys.map((k) => sql`${k}`),
              sql`, `,
            )})`
          : sql`true`,
      ),
    );
    if (!keys.length) return [];
    await tx
      .insert(P)
      .values(
        keys.map((itemKey) => ({
          organizationId: rule.organizationId,
          ruleId: rule.id,
          userId: uid,
          itemKey,
          firstSeenAt: now,
          lastSeenAt: now,
        })),
      )
      .onConflictDoUpdate({ target: [P.ruleId, P.userId, P.itemKey], set: { lastSeenAt: now } });
    const rows = await tx
      .select({ k: P.itemKey, first: P.firstSeenAt })
      .from(P)
      .where(and(eq(P.ruleId, rule.id), eq(P.userId, uid), inArray(P.itemKey, keys)));
    const ready = new Set(rows.filter((r) => delayElapsed(r.first, now, rule.delayMinutes)).map((r) => r.k));
    return found.filter((s) => ready.has(situationKey(s)));
  });
}

/** AUTO-ADV-003 : dépose les situations nouvelles chez la personne qui valide et la prévient (catégorie « validations »). */
async function queueForApproval(
  rule: Rule,
  organizationId: string,
  today: string,
  dbx: DB,
  now: Date,
): Promise<number> {
  const approver = await loadAccessContext(rule.approverId!, organizationId, dbx);
  if (!approver) return 0;
  const cond = (rule.conditions ?? {}) as RuleConditions;
  let found = mergeSituations(
    (await situationsFor(approver, rule, today, dbx, now)).filter((s) => matches(rule, s) && keywordMatches(cond, s)),
  );
  found = await afterDelay(rule, approver.userId, found, dbx, now);
  if (found.length && isOnceTrigger(rule.trigger)) {
    const A = schema.automationApprovals;
    const seen = new Set(
      (
        await dbx
          .select({ k: A.itemKey })
          .from(A)
          .where(and(eq(A.ruleId, rule.id), inArray(A.itemKey, found.map(situationKey))))
      ).map((x) => x.k),
    );
    found = found.filter((s) => !seen.has(situationKey(s)));
  }
  if (!found.length) return 0;
  return dbx.transaction(async (tx) => {
    const [st] = await tx
      .select({ paused: schema.automationSettings.paused })
      .from(schema.automationSettings)
      .where(eq(schema.automationSettings.organizationId, organizationId));
    if (st?.paused) return 0;
    let added = 0;
    for (const s of found) {
      const ins = await tx
        .insert(schema.automationApprovals)
        .values({
          organizationId,
          ruleId: rule.id,
          approverId: approver.userId,
          day: today,
          itemKey: situationKey(s),
          title: s.title.slice(0, 200),
          detail: s.detail?.slice(0, 500) ?? null,
          href: s.href,
        })
        .onConflictDoNothing()
        .returning({ id: schema.automationApprovals.id });
      added += ins.length;
    }
    if (added) {
      // Le nouveau message compte tout ce qui attend pour cette règle et remplace le précédent, encore non lu (C16-216).
      const A = schema.automationApprovals;
      const mine = and(eq(A.ruleId, rule.id), eq(A.approverId, approver.userId), eq(A.status, "pending"));
      const waiting = await tx.$count(A, mine);
      const title = (n: number) => `${rule.name} : ${pluriel(n, "situation")} à valider`;
      const before = await tx
        .selectDistinct({ title: schema.notifications.title })
        .from(schema.notifications)
        .where(
          and(
            eq(schema.notifications.organizationId, organizationId),
            eq(schema.notifications.userId, approver.userId),
            eq(schema.notifications.kind, "automatisation_a_valider"),
            isNull(schema.notifications.readAt),
          ),
        );
      for (const b of before)
        if (b.title.startsWith(`${rule.name} : `.slice(0, 200)))
          await settleNotifications(tx, organizationId, {
            kinds: ["automatisation_a_valider"],
            title: b.title,
            userIds: [approver.userId],
          });
      await dispatchNotification(tx, organizationId, [approver.userId], {
        category: "validations",
        kind: "automatisation_a_valider",
        title: title(waiting),
        body: `Validez pour prévenir ${pluriel(rule.recipientIds.length, "personne")}, ou refusez avec un motif.`,
        href: "/automatisations/validations",
      });
    }
    return added;
  });
}

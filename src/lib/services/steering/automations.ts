/**
 * Automatisations : « SI une situation apparaît ALORS prévenir ces personnes » (cloche, et e-mail si la boîte d'envoi est configurée),
 * ou « ALORS préparer un brouillon » (v0.88 : bon de commande, demande d'avoir, demande d'intervention, voir automation-drafts.ts).
 * Les situations viennent des alertes d'ALTAIR, des relances commerciales et des déclencheurs calculés (finances, pointage :
 * automation-triggers.ts), recalculées avec les droits de chaque destinataire : personne ne reçoit ce qu'il ne pourrait pas voir.
 * Un brouillon est préparé avec les droits du créateur de la règle et n'existe dans son module qu'après validation humaine.
 * Arrêt d'urgence : tout s'arrête (signalements, brouillons, rapports programmés).
 * Droits : `automations.manage` (propriétaire, administrateur, direction).
 */
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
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
  situationKey,
  triggerLabel,
  type DraftAction,
  type RuleParams,
  type Situation,
} from "@/lib/automations/rules";
import { computedSituations } from "@/lib/services/steering/automation-triggers";
import { IMMEDIATE_WINDOW_DAYS, reviewAlertsEnabled, sourceLabel as reviewSourceLabel } from "@/lib/reputation/rules";
import { countPendingDrafts, prepareDrafts, previewDrafts } from "@/lib/services/steering/automation-drafts";
import { listAlerts } from "@/lib/services/core/alerts";
import { dueFollowUps } from "@/lib/services/marketing/commercial";
import { loadAccessContext } from "@/lib/services/core/access";
import { activeMailConfig, enqueueMail } from "@/lib/services/core/mail";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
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

export { AutomationError } from "@/lib/automations/errors";
import { AutomationError } from "@/lib/automations/errors";
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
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

/** Membres pouvant être prévenus. */
export async function members(ctx: AccessContext, dbx: DB = defaultDb) {
  return dbx
    .select({
      id: schema.users.id,
      name: schema.users.displayName,
      email: schema.users.email,
      role: schema.memberships.role,
    })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(eq(schema.memberships.organizationId, ctx.organizationId))
    .orderBy(schema.users.displayName);
}

async function checkInput(ctx: AccessContext, v: z.output<typeof ruleSchema>, dbx: DB) {
  // Règle qui prépare un brouillon : son auteur doit lui-même pouvoir créer ce brouillon (aucune élévation de droits).
  if (isDraftAction(v.action)) assertPermission(ctx, ACTION_PERMISSION[v.action as DraftAction]);
  if (v.establishmentId) await requireEstablishment(ctx, v.establishmentId, dbx);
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

async function load(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new AutomationError("Règle introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(R)
    .where(and(eq(R.id, id), eq(R.organizationId, ctx.organizationId)));
  if (!r) throw new AutomationError("Règle introuvable.", { code: "introuvable" });
  if (r.establishmentId) await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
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

export async function updateRule(ctx: AccessContext, id: string, input: RuleInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "automations.manage");
  const before = await load(ctx, id, dbx);
  const v = ruleSchema.parse(input);
  const recipientIds = await checkInput(ctx, v, dbx);
  return dbx.transaction(async (tx) => {
    // Règle « préparer un brouillon » modifiée par une autre personne : elle en devient l'auteur et la règle tourne désormais
    // avec SES droits (établissements compris). Sinon, une personne limitée à un établissement pourrait faire préparer des
    // brouillons ailleurs en empruntant les droits plus larges du créateur (aucune élévation).
    const owner = isDraftAction(v.action) && before.createdBy !== ctx.userId ? { createdBy: ctx.userId } : {};
    const [r] = await tx
      .update(R)
      .set({ ...v, recipientIds, ...owner, updatedAt: new Date() })
      .where(eq(R.id, id))
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "automation.update",
      entityType: "automation_rule",
      entityId: id,
      before,
      after: r,
    });
    return r!;
  });
}

export async function setRuleEnabled(ctx: AccessContext, id: string, enabled: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "automations.manage");
  const before = await load(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.update(R).set({ enabled, updatedAt: new Date() }).where(eq(R.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: enabled ? "automation.enable" : "automation.disable",
      entityType: "automation_rule",
      entityId: id,
      before: { enabled: before.enabled },
      after: { enabled },
    });
  });
}

export async function deleteRule(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "automations.manage");
  const before = await load(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(R).where(eq(R.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "automation.delete",
      entityType: "automation_rule",
      entityId: id,
      before,
    });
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

/** Règles, état de l'arrêt d'urgence et derniers déclenchements. */
export async function automationsOverview(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "automations.manage");
  const rules = (
    await dbx
      .select({ r: R, est: schema.establishments.name })
      .from(R)
      .leftJoin(schema.establishments, eq(schema.establishments.id, R.establishmentId))
      .where(eq(R.organizationId, ctx.organizationId))
      .orderBy(desc(R.createdAt))
  ).filter((x) => !x.r.establishmentId || canAccessEstablishment(ctx, x.r.establishmentId));
  // Accès limité à certains établissements : seulement les déclenchements des règles de ces établissements,
  // et pour les règles sans établissement, seulement les siens (ceux des autres peuvent viser d'autres établissements).
  const visibleRuns =
    ctx.establishmentIds === null
      ? undefined
      : or(
          ctx.establishmentIds.length ? inArray(R.establishmentId, [...ctx.establishmentIds]) : sql`false`,
          and(isNull(R.establishmentId), eq(schema.automationRuns.userId, ctx.userId)),
        );
  const runs = await dbx
    .select({ run: schema.automationRuns, rule: R.name, who: schema.users.displayName })
    .from(schema.automationRuns)
    .innerJoin(R, eq(R.id, schema.automationRuns.ruleId))
    .innerJoin(schema.users, eq(schema.users.id, schema.automationRuns.userId))
    .where(and(eq(schema.automationRuns.organizationId, ctx.organizationId), visibleRuns))
    .orderBy(desc(schema.automationRuns.createdAt))
    .limit(50);
  const [counts] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.automationRuns)
    .innerJoin(R, eq(R.id, schema.automationRuns.ruleId))
    .where(
      and(
        eq(schema.automationRuns.organizationId, ctx.organizationId),
        sql`${schema.automationRuns.createdAt} > now() - interval '7 days'`,
        visibleRuns,
      ),
    );
  return {
    rules: rules.map((x) => ({ ...x.r, establishmentName: x.est })),
    runs,
    last7Days: Number(counts?.n ?? 0),
    state: await automationState(ctx.organizationId, dbx),
    pendingDrafts: await countPendingDrafts(ctx, dbx),
  };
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
      href: `/commercial/${d.id}`,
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

/** Ce qu'une règle signalerait maintenant (sans rien envoyer) : pour vérifier une règle avant de compter dessus. */
export async function previewRule(
  ctx: AccessContext,
  id: string,
  today: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "automations.manage");
  const rule = await load(ctx, id, dbx);
  const out: { name: string; items: Situation[]; notes?: string[] }[] = [];
  if (isDraftAction(rule.action)) {
    // Règle qui prépare : ce qui serait préparé (rien n'est écrit), avec les droits du créateur limités à ceux qui regardent.
    const p = await previewDrafts(ctx, rule, today, now, dbx);
    return [
      {
        name: "Brouillons qui seraient préparés",
        dryRun: true,
        notes: p.note ? [p.note] : [],
        items: p.items.map((x): Situation => ({
          kind: x.kind,
          severity: "warning",
          title: x.title,
          detail: x.summary,
          href: "/automatisations/brouillons",
        })),
      },
    ];
  }
  for (const uid of rule.recipientIds) {
    const person = await loadAccessContext(uid, ctx.organizationId, dbx);
    const [u] = await dbx.select({ name: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, uid));
    if (!person || !u) continue;
    // L'aperçu est lu par l'auteur de la règle : on ne lui montre que ce qui touche ses propres établissements.
    const seen: AccessContext =
      ctx.establishmentIds === null
        ? person
        : {
            ...person,
            establishmentIds:
              person.establishmentIds === null
                ? [...ctx.establishmentIds]
                : person.establishmentIds.filter((e) => ctx.establishmentIds!.includes(e)),
          };
    const notes: string[] = [];
    out.push({
      name: u.name,
      items: (await situationsFor(seen, rule, today, dbx, now, notes)).filter(
        (s) => matches(rule, s) && keywordMatches((rule.conditions ?? {}) as RuleConditions, s),
      ),
      notes,
    });
  }
  return out;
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
    for (const uid of rule.recipientIds) {
      const person = await loadAccessContext(uid, organizationId, dbx);
      if (!person) continue;
      let found = (await situationsFor(person, rule, today, dbx, now)).filter(
        (s) => matches(rule, s) && keywordMatches(cond, s),
      );
      // AUTO-ADV-002 : seulement les situations qui durent depuis le délai choisi.
      found = await afterDelay(rule, uid, found, dbx, now);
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
              emailed: !!(rule.byEmail && cfg),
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
          });
        if (fresh.length > shown.length)
          await dispatchNotification(tx, organizationId, [uid], {
            category: "automatisations",
            kind: "automatisation",
            title: `${rule.name} : ${fresh.length - shown.length} autre(s) situation(s)`,
            body: triggerLabel(rule.trigger),
            href: "/alertes",
          });
        res.notified += fresh.length;
        if (rule.byEmail && cfg) {
          const [u] = await tx
            .select({ email: schema.users.email, name: schema.users.displayName })
            .from(schema.users)
            .where(eq(schema.users.id, uid));
          if (u) {
            // Pointage : l'e-mail ne nomme personne (K-139) ; les noms restent dans la cloche, réservée à « clock.view ».
            const clock = TRIGGERS.find((t) => t.code === rule.trigger)?.group === "pointage";
            // Un lien par établissement et par journée (l'URL ne contient ni nom ni salarié, seulement l'établissement et la date).
            const clockLinks = [...new Map(fresh.map((s) => [s.href, 0])).keys()].slice(0, 10);
            const lines = clock
              ? `• ${fresh.length} pointage(s) à vérifier\n${clockLinks.map((h) => `  ${cfg.appUrl}${h}`).join("\n")}`
              : fresh.map((s) => `• ${s.title}\n  ${s.detail}\n  ${cfg.appUrl}${s.href}`).join("\n\n");
            const sent = await enqueueMail(
              tx,
              organizationId,
              {
                kind: "automatisation",
                to: u.email,
                subject: clock
                  ? `${rule.name} : ${fresh.length} pointage(s) à vérifier`
                  : `${rule.name} : ${fresh.length} situation(s) à regarder`,
                text: `Bonjour ${u.name.split(" ")[0] ?? u.name},\n\nLa règle « ${rule.name} » a repéré :\n\n${lines}\n\nCet e-mail est envoyé par une automatisation d'ALTAIR. Pour la modifier ou tout arrêter : ${cfg.appUrl}/automatisations\n\n${cfg.senderName}`,
              },
              cfg,
            );
            if (sent) res.emailed++;
          }
        }
        fired = true;
      });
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
  let found = (await situationsFor(approver, rule, today, dbx, now)).filter(
    (s) => matches(rule, s) && keywordMatches(cond, s),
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
    if (added)
      await dispatchNotification(tx, organizationId, [approver.userId], {
        category: "validations",
        kind: "automatisation_a_valider",
        title: `${rule.name} : ${added} situation(s) à valider`,
        body: `Validez pour prévenir ${rule.recipientIds.length} personne(s), ou refusez avec un motif.`,
        href: "/automatisations/validations",
      });
    return added;
  });
}

const AP = schema.automationApprovals;

/** Situations en attente de validation (et historique récent) de la personne connectée. */
export async function listApprovals(ctx: AccessContext, dbx: DB = defaultDb) {
  const rows = await dbx
    .select({ a: AP, rule: R.name, trigger: R.trigger, recipients: R.recipientIds })
    .from(AP)
    .innerJoin(R, eq(R.id, AP.ruleId))
    .where(and(eq(AP.organizationId, ctx.organizationId), eq(AP.approverId, ctx.userId)))
    .orderBy(desc(AP.createdAt))
    .limit(200);
  return {
    pending: rows.filter((r) => r.a.status === "pending"),
    done: rows.filter((r) => r.a.status !== "pending").slice(0, 30),
  };
}

export async function countPendingApprovals(ctx: AccessContext, dbx: DB = defaultDb) {
  const [r] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(AP)
    .where(and(eq(AP.organizationId, ctx.organizationId), eq(AP.approverId, ctx.userId), eq(AP.status, "pending")));
  return r?.n ?? 0;
}

/**
 * Validation ou refus (motif obligatoire) par la personne désignée. Validée : chaque destinataire est prévenu si la situation
 * existe encore et qu'il peut la voir (recalcul avec ses droits) ; jamais pendant l'arrêt d'urgence.
 */
export async function decideApproval(
  ctx: AccessContext,
  id: string,
  decision: "approve" | "reject",
  reason: string | null,
  today: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  if (!isUuid(id)) throw new AutomationError("Situation introuvable.", { code: "introuvable" });
  const [row] = await dbx
    .select({ a: AP, rule: R })
    .from(AP)
    .innerJoin(R, eq(R.id, AP.ruleId))
    .where(and(eq(AP.id, id), eq(AP.organizationId, ctx.organizationId)));
  if (!row || row.a.approverId !== ctx.userId)
    throw new AutomationError("Situation introuvable.", { code: "introuvable" });
  if (row.a.status !== "pending") throw new AutomationError("Cette situation a déjà été traitée.");
  const why = reason?.trim() || null;
  if (decision === "reject") {
    if (!why || why.length < 3) throw new AutomationError("Indiquez en quelques mots pourquoi vous refusez.");
    await dbx.transaction(async (tx) => {
      const done = await tx
        .update(AP)
        .set({ status: "rejected", reason: why.slice(0, 300), decidedBy: ctx.userId, decidedAt: now })
        .where(and(eq(AP.id, id), eq(AP.status, "pending")))
        .returning({ id: AP.id });
      if (!done.length) throw new AutomationError("Cette situation a déjà été traitée.");
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "automation.reject",
        entityType: "automation_approval",
        entityId: id,
        after: { rule: row.rule.id, itemKey: row.a.itemKey, reason: why },
      });
    });
    return { delivered: 0 };
  }
  if ((await automationState(ctx.organizationId, dbx)).paused)
    throw new AutomationError("Arrêt d'urgence en cours : rien n'est envoyé. Reprenez les automatisations d'abord.");
  // Situation recalculée pour chaque destinataire, avec SES droits (personne ne reçoit ce qu'il ne pourrait pas voir).
  const deliveries: { uid: string; s: Situation }[] = [];
  for (const uid of row.rule.recipientIds) {
    const person = await loadAccessContext(uid, ctx.organizationId, dbx);
    if (!person) continue;
    const s = (await situationsFor(person, row.rule, today, dbx, now)).find(
      (x) => matches(row.rule, x) && situationKey(x) === row.a.itemKey,
    );
    if (s) deliveries.push({ uid, s });
  }
  return dbx.transaction(async (tx) => {
    const [st] = await tx
      .select({ paused: schema.automationSettings.paused })
      .from(schema.automationSettings)
      .where(eq(schema.automationSettings.organizationId, ctx.organizationId))
      .for("share");
    if (st?.paused) throw new AutomationError("Arrêt d'urgence en cours : rien n'est envoyé.");
    const done = await tx
      .update(AP)
      .set({
        status: "approved",
        reason: why?.slice(0, 300) ?? null,
        decidedBy: ctx.userId,
        decidedAt: now,
        delivered: deliveries.length,
      })
      .where(and(eq(AP.id, id), eq(AP.status, "pending")))
      .returning({ id: AP.id });
    if (!done.length) throw new AutomationError("Cette situation a déjà été traitée.");
    for (const d of deliveries) {
      await tx
        .insert(schema.automationRuns)
        .values({
          organizationId: ctx.organizationId,
          ruleId: row.rule.id,
          userId: d.uid,
          day: today,
          itemKey: row.a.itemKey,
          title: d.s.title.slice(0, 200),
          href: d.s.href,
          emailed: false,
        })
        .onConflictDoNothing();
      await dispatchNotification(tx, ctx.organizationId, [d.uid], {
        category: "automatisations",
        kind: "automatisation",
        title: d.s.title,
        body: `${row.rule.name} · ${d.s.detail}`,
        href: d.s.href,
      });
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "automation.approve",
      entityType: "automation_approval",
      entityId: id,
      after: {
        rule: row.rule.id,
        itemKey: row.a.itemKey,
        delivered: deliveries.length,
        recipients: row.rule.recipientIds.length,
      },
    });
    return { delivered: deliveries.length };
  });
}

/** Passe du planificateur sur toutes les organisations qui ont au moins une règle active. */
export async function runAllAutomations(today: string, parisHour: number, dbx: DB = defaultDb, now: Date = new Date()) {
  const orgs = await dbx.selectDistinct({ id: R.organizationId }).from(R).where(eq(R.enabled, true));
  let notified = 0,
    emailed = 0,
    drafts = 0;
  for (const o of orgs) {
    try {
      const r = await runAutomations(o.id, today, parisHour, dbx, now);
      notified += r.notified;
      emailed += r.emailed;
      drafts += r.drafts;
    } catch (e) {
      console.error("[automatisations]", o.id, e);
    }
  }
  return { notified, emailed, drafts };
}

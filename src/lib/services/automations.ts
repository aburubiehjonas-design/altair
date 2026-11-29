/**
 * Automatisations : « SI une situation apparaît ALORS prévenir ces personnes » (cloche, et e-mail si la boîte d'envoi est configurée).
 * Les situations viennent des alertes d'ALTAIR et des relances commerciales, recalculées avec les droits de chaque destinataire :
 * personne ne reçoit ce qu'il ne pourrait pas voir. Aucune règle ne modifie de données. Arrêt d'urgence : tout s'arrête.
 * Droits : `automations.manage` (propriétaire, administrateur, direction).
 */
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { EVENT_WINDOW_HOURS, GROUP_COVERS, MAX_ITEMS_PER_PASS, SEVERITIES, TRIGGERS, inRunWindow, isEventTrigger, matches, situationKey, triggerLabel, type Situation } from "@/lib/automations/rules";
import { listAlerts } from "./alerts";
import { dueFollowUps } from "./commercial";
import { loadAccessContext } from "./access";
import { activeMailConfig, enqueueMail } from "./mail";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";

export class AutomationError extends Error {}
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const R = schema.automationRules;

export const ruleSchema = z.object({
  name: z.string().trim().min(2, "Nom de la règle obligatoire").max(120),
  trigger: z.enum(TRIGGERS.map((t) => t.code) as [string, ...string[]], { message: "Situation invalide" }),
  minSeverity: z.enum(SEVERITIES.map((s) => s.code) as [string, ...string[]]).default("warning"),
  establishmentId: z.string().uuid().optional().nullable().or(z.literal("")).transform((v) => v || null),
  recipientIds: z.array(z.string().uuid()).min(1, "Choisissez au moins une personne à prévenir").max(30),
  byEmail: z.boolean().default(false),
});
export type RuleInput = z.input<typeof ruleSchema>;

/** Membres pouvant être prévenus. */
export async function members(ctx: AccessContext, dbx: DB = defaultDb) {
  return dbx.select({ id: schema.users.id, name: schema.users.displayName, email: schema.users.email, role: schema.memberships.role })
    .from(schema.memberships).innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(eq(schema.memberships.organizationId, ctx.organizationId)).orderBy(schema.users.displayName);
}

async function checkInput(ctx: AccessContext, v: z.output<typeof ruleSchema>, dbx: DB) {
  if (v.establishmentId) await requireEstablishment(ctx, v.establishmentId, dbx);
  const ids = [...new Set(v.recipientIds)];
  const ok = await dbx.select({ id: schema.memberships.userId }).from(schema.memberships)
    .where(and(eq(schema.memberships.organizationId, ctx.organizationId), inArray(schema.memberships.userId, ids)));
  if (ok.length !== ids.length) throw new AutomationError("Une personne choisie n'est pas membre de l'organisation.");
  return ids;
}

async function load(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new AutomationError("Règle introuvable.");
  const [r] = await dbx.select().from(R).where(and(eq(R.id, id), eq(R.organizationId, ctx.organizationId)));
  if (!r) throw new AutomationError("Règle introuvable.");
  if (r.establishmentId) await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

export async function createRule(ctx: AccessContext, input: RuleInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "automations.manage");
  const v = ruleSchema.parse(input);
  const recipientIds = await checkInput(ctx, v, dbx);
  return dbx.transaction(async (tx) => {
    const [r] = await tx.insert(R).values({ organizationId: ctx.organizationId, ...v, recipientIds, createdBy: ctx.userId }).returning();
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "automation.create", entityType: "automation_rule", entityId: r!.id, after: r });
    return r!;
  });
}

export async function updateRule(ctx: AccessContext, id: string, input: RuleInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "automations.manage");
  const before = await load(ctx, id, dbx);
  const v = ruleSchema.parse(input);
  const recipientIds = await checkInput(ctx, v, dbx);
  return dbx.transaction(async (tx) => {
    const [r] = await tx.update(R).set({ ...v, recipientIds, updatedAt: new Date() }).where(eq(R.id, id)).returning();
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "automation.update", entityType: "automation_rule", entityId: id, before, after: r });
    return r!;
  });
}

export async function setRuleEnabled(ctx: AccessContext, id: string, enabled: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "automations.manage");
  const before = await load(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.update(R).set({ enabled, updatedAt: new Date() }).where(eq(R.id, id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: enabled ? "automation.enable" : "automation.disable", entityType: "automation_rule", entityId: id, before: { enabled: before.enabled }, after: { enabled } });
  });
}

export async function deleteRule(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "automations.manage");
  const before = await load(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(R).where(eq(R.id, id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "automation.delete", entityType: "automation_rule", entityId: id, before });
  });
}

/** Arrêt d'urgence (motif obligatoire) ou reprise. */
export async function setPaused(ctx: AccessContext, paused: boolean, reason: string | null, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "automations.manage");
  const why = reason?.trim() || null;
  if (paused && (!why || why.length < 3)) throw new AutomationError("Indiquez en quelques mots pourquoi vous arrêtez tout.");
  const values = { paused, pausedReason: paused ? why : null, pausedBy: paused ? ctx.userId : null, pausedAt: paused ? now : null };
  await dbx.transaction(async (tx) => {
    await tx.insert(schema.automationSettings).values({ organizationId: ctx.organizationId, ...values })
      .onConflictDoUpdate({ target: schema.automationSettings.organizationId, set: values });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: paused ? "automation.emergency_stop" : "automation.resume", entityType: "automation_settings", entityId: ctx.organizationId, after: { paused, reason: why } });
  });
}

export async function automationState(organizationId: string, dbx: DB = defaultDb) {
  const [s] = await dbx.select().from(schema.automationSettings).where(eq(schema.automationSettings.organizationId, organizationId));
  return s ?? { organizationId, paused: false, pausedReason: null, pausedBy: null, pausedAt: null };
}

/** Règles, état de l'arrêt d'urgence et derniers déclenchements. */
export async function automationsOverview(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "automations.manage");
  const rules = (await dbx.select({ r: R, est: schema.establishments.name }).from(R).leftJoin(schema.establishments, eq(schema.establishments.id, R.establishmentId))
    .where(eq(R.organizationId, ctx.organizationId)).orderBy(desc(R.createdAt)))
    .filter((x) => !x.r.establishmentId || canAccessEstablishment(ctx, x.r.establishmentId));
  // Accès limité à certains établissements : seulement les déclenchements des règles de ces établissements,
  // et pour les règles sans établissement, seulement les siens (ceux des autres peuvent viser d'autres établissements).
  const visibleRuns = ctx.establishmentIds === null ? undefined
    : or(ctx.establishmentIds.length ? inArray(R.establishmentId, [...ctx.establishmentIds]) : sql`false`,
      and(isNull(R.establishmentId), eq(schema.automationRuns.userId, ctx.userId)));
  const runs = await dbx.select({ run: schema.automationRuns, rule: R.name, who: schema.users.displayName }).from(schema.automationRuns)
    .innerJoin(R, eq(R.id, schema.automationRuns.ruleId)).innerJoin(schema.users, eq(schema.users.id, schema.automationRuns.userId))
    .where(and(eq(schema.automationRuns.organizationId, ctx.organizationId), visibleRuns)).orderBy(desc(schema.automationRuns.createdAt)).limit(50);
  const [counts] = await dbx.select({ n: sql<number>`count(*)::int` }).from(schema.automationRuns)
    .innerJoin(R, eq(R.id, schema.automationRuns.ruleId))
    .where(and(eq(schema.automationRuns.organizationId, ctx.organizationId), sql`${schema.automationRuns.createdAt} > now() - interval '7 days'`, visibleRuns));
  return { rules: rules.map((x) => ({ ...x.r, establishmentName: x.est })), runs, last7Days: Number(counts?.n ?? 0), state: await automationState(ctx.organizationId, dbx) };
}

/** Situations visibles par une personne, pour un type donné, sur les établissements de la règle. */
const frDay = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const plusDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Événements récents (annulation, groupe, devis accepté), dans les établissements de la personne et selon ses droits. */
async function eventsFor(person: AccessContext, trigger: string, ests: string[], today: string, now: Date, dbx: DB): Promise<Situation[]> {
  const since = new Date(now.getTime() - EVENT_WINDOW_HOURS * 3_600_000);
  const Rv = schema.reservations;
  if (trigger === "resa_annulee" || trigger === "groupe") {
    if (!hasPermission(person.role, "reservations.view")) return [];
    const base = [eq(Rv.organizationId, person.organizationId), inArray(Rv.establishmentId, ests), gte(Rv.day, today)];
    if (trigger === "resa_annulee") {
      const rows = await dbx.select().from(Rv).where(and(...base, eq(Rv.status, "annulee"), isNotNull(Rv.cancelledAt), gte(Rv.cancelledAt, since), lte(Rv.day, plusDays(today, 1))));
      return rows.map((r) => ({ kind: "resa_annulee", severity: r.day === today ? "danger" : "warning", title: `Réservation annulée : ${r.name} (${r.covers} couv.)`, detail: `${r.day === today ? "Aujourd'hui" : "Demain"} à ${r.time}${r.cancelReason ? ` · ${r.cancelReason}` : ""} : la table se libère`, href: `/reservations/${r.id}` }));
    }
    const rows = await dbx.select().from(Rv).where(and(...base, ne(Rv.status, "annulee"), gte(Rv.covers, GROUP_COVERS), gte(Rv.createdAt, since)));
    return rows.map((r) => ({ kind: "groupe", severity: "warning", title: `Réservation de groupe : ${r.name} (${r.covers} couv.)`, detail: `Le ${frDay(r.day)} à ${r.time}${r.request ? ` · ${r.request}` : ""}`, href: `/reservations/${r.id}` }));
  }
  if (trigger === "devis_accepte") {
    if (!hasPermission(person.role, "quotes.view")) return [];
    const Q = schema.quotes;
    const rows = await dbx.select().from(Q).where(and(eq(Q.organizationId, person.organizationId), inArray(Q.establishmentId, ests), eq(Q.status, "accepte"), isNotNull(Q.acceptedAt), gte(Q.acceptedAt, since)));
    return rows.map((q) => ({ kind: "devis_accepte", severity: "warning", title: `Devis accepté : ${q.number} (${q.clientName})`, detail: `${q.title}${q.eventDate ? ` · le ${frDay(q.eventDate)}` : ""}${q.acceptedVia === "lien" ? " · accepté en ligne" : ""}`, href: `/devis/${q.id}` }));
  }
  return [];
}

async function situationsFor(person: AccessContext, rule: { trigger: string; establishmentId: string | null }, today: string, dbx: DB, now: Date = new Date()): Promise<Situation[]> {
  let ests: string[];
  if (rule.establishmentId) ests = canAccessEstablishment(person, rule.establishmentId) ? [rule.establishmentId] : [];
  else if (person.establishmentIds) ests = [...person.establishmentIds];
  else ests = (await dbx.select({ id: schema.establishments.id }).from(schema.establishments).where(eq(schema.establishments.organizationId, person.organizationId))).map((e) => e.id);
  if (!ests.length) return [];
  if (isEventTrigger(rule.trigger)) return eventsFor(person, rule.trigger, ests, today, now, dbx);
  if (rule.trigger === "relance") {
    if (!hasPermission(person.role, "quotes.view")) return [];
    const due = await dueFollowUps(person, ests, today, dbx);
    return due.map((d) => ({ kind: "relance", severity: d.nextActionOn! < today ? "danger" : "warning", title: `Relance : ${d.title}`, detail: `${d.contactName}${d.nextAction ? ` · ${d.nextAction}` : ""}`, href: `/commercial/${d.id}` }));
  }
  return (await listAlerts(person, ests, today, dbx)).map((a) => ({ kind: a.kind, severity: a.severity, title: a.title, detail: a.detail, href: a.href }));
}

/** Ce qu'une règle signalerait maintenant (sans rien envoyer) : pour vérifier une règle avant de compter dessus. */
export async function previewRule(ctx: AccessContext, id: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "automations.manage");
  const rule = await load(ctx, id, dbx);
  const out: { name: string; items: Situation[] }[] = [];
  for (const uid of rule.recipientIds) {
    const person = await loadAccessContext(uid, ctx.organizationId, dbx);
    const [u] = await dbx.select({ name: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, uid));
    if (!person || !u) continue;
    // L'aperçu est lu par l'auteur de la règle : on ne lui montre que ce qui touche ses propres établissements.
    const seen: AccessContext = ctx.establishmentIds === null ? person
      : { ...person, establishmentIds: person.establishmentIds === null ? [...ctx.establishmentIds] : person.establishmentIds.filter((e) => ctx.establishmentIds!.includes(e)) };
    out.push({ name: u.name, items: (await situationsFor(seen, rule, today, dbx)).filter((s) => matches(rule, s)) });
  }
  return out;
}

/**
 * Une passe pour une organisation : chaque règle active, pour chaque destinataire, signale les situations nouvelles du jour
 * (cloche ; e-mail récapitulatif si demandé, boîte configurée et organisation réelle). Rien pendant l'arrêt d'urgence.
 */
export async function runAutomations(organizationId: string, today: string, parisHour: number, dbx: DB = defaultDb, now: Date = new Date()) {
  const res = { rules: 0, notified: 0, emailed: 0, paused: false, outsideHours: false };
  if (!inRunWindow(parisHour)) { res.outsideHours = true; return res; }
  if ((await automationState(organizationId, dbx)).paused) { res.paused = true; return res; }
  const [org] = await dbx.select({ isDemo: schema.organizations.isDemo }).from(schema.organizations).where(eq(schema.organizations.id, organizationId));
  if (!org) return res;
  const rules = await dbx.select().from(R).where(and(eq(R.organizationId, organizationId), eq(R.enabled, true)));
  const cfg = org.isDemo ? null : await activeMailConfig(organizationId, dbx);
  for (const rule of rules) {
    res.rules++;
    let fired = false;
    for (const uid of rule.recipientIds) {
      const person = await loadAccessContext(uid, organizationId, dbx);
      if (!person) continue;
      let found = (await situationsFor(person, rule, today, dbx, now)).filter((s) => matches(rule, s));
      if (found.length && isEventTrigger(rule.trigger)) {
        // Un événement déjà signalé (un autre jour) ne revient pas.
        const seen = new Set((await dbx.select({ k: schema.automationRuns.itemKey }).from(schema.automationRuns)
          .where(and(eq(schema.automationRuns.ruleId, rule.id), eq(schema.automationRuns.userId, uid), inArray(schema.automationRuns.itemKey, found.map(situationKey))))).map((x) => x.k));
        found = found.filter((s) => !seen.has(situationKey(s)));
      }
      if (!found.length) continue;
      const fresh: Situation[] = [];
      await dbx.transaction(async (tx) => {
        // Arrêt d'urgence déclenché pendant la passe : on s'arrête net.
        const [st] = await tx.select({ paused: schema.automationSettings.paused }).from(schema.automationSettings).where(eq(schema.automationSettings.organizationId, organizationId));
        if (st?.paused) return;
        for (const s of found) {
          const ins = await tx.insert(schema.automationRuns).values({ organizationId, ruleId: rule.id, userId: uid, day: today, itemKey: situationKey(s), title: s.title.slice(0, 200), href: s.href, emailed: !!(rule.byEmail && cfg) })
            .onConflictDoNothing().returning({ id: schema.automationRuns.id });
          if (ins.length) fresh.push(s);
        }
        if (!fresh.length) return;
        const shown = fresh.slice(0, MAX_ITEMS_PER_PASS);
        await tx.insert(schema.notifications).values(shown.map((s) => ({ organizationId, userId: uid, kind: "automatisation", title: s.title.slice(0, 200), body: `${rule.name} · ${s.detail}`.slice(0, 500), href: s.href })));
        if (fresh.length > shown.length) await tx.insert(schema.notifications).values({ organizationId, userId: uid, kind: "automatisation", title: `${rule.name} : ${fresh.length - shown.length} autre(s) situation(s)`, body: triggerLabel(rule.trigger), href: "/alertes" });
        res.notified += fresh.length;
        if (rule.byEmail && cfg) {
          const [u] = await tx.select({ email: schema.users.email, name: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, uid));
          if (u) {
            const lines = fresh.map((s) => `• ${s.title}\n  ${s.detail}\n  ${cfg.appUrl}${s.href}`).join("\n\n");
            const sent = await enqueueMail(tx, organizationId, { kind: "automatisation", to: u.email,
              subject: `${rule.name} : ${fresh.length} situation(s) à regarder`,
              text: `Bonjour ${u.name.split(" ")[0] ?? u.name},\n\nLa règle « ${rule.name} » a repéré :\n\n${lines}\n\nCet e-mail est envoyé par une automatisation d'ALTAIR. Pour la modifier ou tout arrêter : ${cfg.appUrl}/automatisations\n\n${cfg.senderName}` }, cfg);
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

/** Passe du planificateur sur toutes les organisations qui ont au moins une règle active. */
export async function runAllAutomations(today: string, parisHour: number, dbx: DB = defaultDb) {
  const orgs = await dbx.selectDistinct({ id: R.organizationId }).from(R).where(eq(R.enabled, true));
  let notified = 0, emailed = 0;
  for (const o of orgs) {
    try { const r = await runAutomations(o.id, today, parisHour, dbx); notified += r.notified; emailed += r.emailed; }
    catch (e) { console.error("[automatisations]", o.id, e); }
  }
  return { notified, emailed };
}

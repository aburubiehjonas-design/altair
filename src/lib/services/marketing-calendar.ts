/**
 * Calendrier marketing (v0.384) : un événement daté prépare tout seul, quelques jours avant :
 * - l'affiche à imprimer (A4, module Affichage), avec le fond ALTAIR du thème s'il y en a un ;
 * - l'image Instagram et Facebook (1080 × 1350) et sa légende prête à copier : la publication directe attend l'accès Meta,
 *   rien n'est publié ni simulé ;
 * - l'actualité Google « Événement » (à valider, ou planifiée si la publication automatique Google est active) ;
 * - la carte prévue pendant l'événement, lue par les cartes de l'année (`scheduledMenuCard`).
 * Les moments de l'année (Saint-Valentin, fête des mères…) peuvent s'ajouter tout seuls (un interrupteur par établissement).
 * Droits : `marketing.view` (voir), `marketing.manage` (ajouter, retirer, préparer) ; l'actualité Google demande aussi `reviews.manage`.
 */
import { and, asc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { EVENT_KINDS, eventKind, eventTexts, fillPosterFields, isDue, isEventKind, prepareDay, upcomingMoments } from "@/lib/marketing-calendar/rules";
import { addDaysIso, parisDay, parisInstant } from "@/lib/social/rules";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";
import { loadAccessContext } from "./access";
import { automationState } from "./automations";
import { createPoster, getPoster, savePoster } from "./posters";
import { backgroundsFor } from "./poster-backgrounds";
import { accessState, createCalendarGooglePost, publishReadiness } from "./google-posts";

export class CalendarError extends Error {}
const E = schema.marketingEvents, ST = schema.marketingCalendarSettings, C = schema.menuCards;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const txt = (v: string | null | undefined, max: number) => (v ?? "").replace(/\s+/g, " ").trim().slice(0, max) || null;

export type EventRow = typeof E.$inferSelect;

/* ──────────────── Lecture ──────────────── */

/** Événements à venir (et ceux finis depuis moins de 7 jours), par date, avec le nom de la carte prévue. */
export async function listEvents(ctx: AccessContext, establishmentIds: string[], today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const rows = await dbx.select({ e: E, cardTitle: C.title, establishmentName: schema.establishments.name }).from(E)
    .innerJoin(schema.establishments, eq(schema.establishments.id, E.establishmentId))
    .leftJoin(C, and(eq(C.id, E.menuCardId), isNull(C.archivedAt)))
    .where(and(eq(E.organizationId, ctx.organizationId), inArray(E.establishmentId, establishmentIds), isNull(E.archivedAt),
      gte(sql`coalesce(${E.endDate}, ${E.eventDate})`, addDaysIso(today, -7))))
    .orderBy(asc(E.eventDate), asc(E.createdAt)).limit(300);
  return rows.map((r) => ({ ...r.e, cardTitle: r.cardTitle ?? null, establishmentName: r.establishmentName, prepareOn: prepareDay(r.e.eventDate, r.e.leadDays) }));
}

export async function getEvent(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<EventRow> {
  assertPermission(ctx, "marketing.view");
  if (!isUuid(id)) throw new CalendarError("Événement introuvable.");
  const [r] = await dbx.select().from(E).where(and(eq(E.id, id), eq(E.organizationId, ctx.organizationId), isNull(E.archivedAt)));
  if (!r) throw new CalendarError("Événement introuvable.");
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

export async function calendarSettings(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [r] = await dbx.select({ autoMoments: ST.autoMoments }).from(ST).where(and(eq(ST.establishmentId, establishmentId), eq(ST.organizationId, ctx.organizationId)));
  return { autoMoments: !!r?.autoMoments };
}

/**
 * Carte prévue par le calendrier ce jour-là (crochet pour les cartes de l'année) : l'événement en cours le plus récent
 * qui a une carte. Sans contrôle de droits : appelé par le planificateur ou un service qui a déjà vérifié l'accès.
 */
export async function scheduledMenuCard(organizationId: string, establishmentId: string, day: string, dbx: DB = defaultDb) {
  const [r] = await dbx.select({ menuCardId: E.menuCardId, eventId: E.id, title: E.title, from: E.eventDate, to: sql<string>`coalesce(${E.endDate}, ${E.eventDate})` }).from(E)
    .innerJoin(C, and(eq(C.id, E.menuCardId), isNull(C.archivedAt)))
    .where(and(eq(E.organizationId, organizationId), eq(E.establishmentId, establishmentId), isNull(E.archivedAt),
      lte(E.eventDate, day), gte(sql`coalesce(${E.endDate}, ${E.eventDate})`, day)))
    .orderBy(sql`${E.eventDate} DESC`).limit(1);
  return r?.menuCardId ? { ...r, menuCardId: r.menuCardId } : null;
}

/* ──────────────── Écriture ──────────────── */

export type EventInput = {
  establishmentId: string; kind: string; date: string; time?: string | null; endDate?: string | null; title?: string | null;
  detail?: string | null; offer?: string | null; leadDays?: number | string | null; menuCardId?: string | null;
  poster?: boolean; social?: boolean; google?: boolean;
};

/** Ajoute un événement ; s'il est déjà dans sa période de préparation, tout est préparé tout de suite. */
export async function createEvent(ctx: AccessContext, input: EventInput, now = new Date(), dbx: DB = defaultDb): Promise<string> {
  assertPermission(ctx, "marketing.manage");
  const e = await requireEstablishment(ctx, input.establishmentId, dbx);
  if (!isEventKind(input.kind)) throw new CalendarError("Type d'événement inconnu.");
  const k = eventKind(input.kind)!;
  const date = (input.date ?? "").trim();
  if (!isDate(date)) throw new CalendarError("Date invalide.");
  const today = parisDay(now);
  const endDate = input.endDate?.trim() || null;
  if (endDate && (!isDate(endDate) || endDate < date)) throw new CalendarError("La fin doit être après le début.");
  if ((endDate ?? date) < today) throw new CalendarError("Cette date est passée.");
  const time = input.time?.trim() || k.time || null;
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new CalendarError("Heure invalide (ex. 21:00).");
  const lead = input.leadDays === undefined || input.leadDays === null || input.leadDays === "" ? k.lead : Number(input.leadDays);
  if (!Number.isInteger(lead) || lead < 0 || lead > 60) throw new CalendarError("Préparation : entre 0 et 60 jours avant.");
  const menuCardId = input.menuCardId?.trim() || null;
  if (menuCardId) {
    const [c] = isUuid(menuCardId) ? await dbx.select({ id: C.id }).from(C).where(and(eq(C.id, menuCardId), eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, e.id), isNull(C.archivedAt))) : [];
    if (!c) throw new CalendarError("Carte introuvable pour cet établissement.");
  }
  const want = { wantPoster: input.poster ?? true, wantSocial: input.social ?? true, wantGoogle: input.google ?? true };
  const id = await dbx.transaction(async (tx) => {
    const [r] = await tx.insert(E).values({
      organizationId: ctx.organizationId, establishmentId: e.id, kind: k.code, title: txt(input.title, 80) ?? k.label, eventDate: date, endDate, eventTime: time,
      detail: txt(input.detail, 200), offer: txt(input.offer, 200), leadDays: lead, menuCardId, ...want, createdBy: ctx.userId, updatedBy: ctx.userId,
    }).returning({ id: E.id });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "marketing_event.create", entityType: "marketing_event", entityId: r!.id,
      after: { kind: k.code, date, endDate, lead, menuCardId, ...want } });
    return r!.id;
  });
  if (isDue({ date, endDate, lead }, today)) await prepareEvent(ctx, id, now, dbx);
  return id;
}

/** Retire un événement du calendrier (les affiches et l'actualité déjà préparées restent dans leurs modules). */
export async function archiveEvent(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<void> {
  assertPermission(ctx, "marketing.manage");
  const ev = await getEvent(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.update(E).set({ archivedAt: new Date(), updatedBy: ctx.userId, updatedAt: new Date() }).where(and(eq(E.id, ev.id), eq(E.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "marketing_event.archive", entityType: "marketing_event", entityId: ev.id, before: { kind: ev.kind, date: ev.eventDate } });
  });
}

/** Moments de l'année ajoutés tout seuls (ou plus). */
export async function setAutoMoments(ctx: AccessContext, establishmentId: string, on: boolean, now = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    await tx.insert(ST).values({ establishmentId: e.id, organizationId: ctx.organizationId, autoMoments: on, updatedBy: ctx.userId, updatedAt: now })
      .onConflictDoUpdate({ target: ST.establishmentId, set: { autoMoments: on, updatedBy: ctx.userId, updatedAt: now } });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: on ? "marketing_calendar.auto_on" : "marketing_calendar.auto_off", entityType: "establishment", entityId: e.id, after: { autoMoments: on } });
  });
  if (on) await addMomentsFor(ctx, e.id, now, dbx);
}

/** Ajoute les moments des 60 prochains jours pas encore au calendrier (jamais un moment retiré par l'équipe). */
async function addMomentsFor(ctx: AccessContext, establishmentId: string, now: Date, dbx: DB): Promise<number> {
  const today = parisDay(now);
  let added = 0;
  for (const m of upcomingMoments(today, 60)) {
    const [seen] = await dbx.select({ id: E.id }).from(E).where(and(eq(E.establishmentId, establishmentId), eq(E.kind, m.kind.code), eq(E.eventDate, m.date))).limit(1);
    if (seen) continue;
    const inserted = await dbx.transaction(async (tx) => {
      const [r] = await tx.insert(E).values({
        organizationId: ctx.organizationId, establishmentId, kind: m.kind.code, title: m.kind.label, eventDate: m.date, eventTime: m.kind.time ?? null, leadDays: m.kind.lead,
        auto: true, createdBy: ctx.userId, updatedBy: ctx.userId,
      }).onConflictDoNothing().returning({ id: E.id });
      if (r) await writeAudit(tx, { organizationId: ctx.organizationId, userId: null, action: "marketing_event.auto_add", entityType: "marketing_event", entityId: r.id, after: { kind: m.kind.code, date: m.date } });
      return r?.id ?? null;
    });
    if (!inserted) continue;
    added++;
    if (isDue({ date: m.date, lead: m.kind.lead }, today)) await prepareEvent(ctx, inserted, now, dbx).catch((err) => console.error("[calendrier marketing] préparation", err));
  }
  return added;
}

/**
 * Prépare tout ce qui manque pour l'événement (affiche, image et légende Instagram/Facebook, actualité Google).
 * Ce qui existe déjà n'est pas refait ; une étape qui échoue est notée en clair, les autres continuent.
 */
export async function prepareEvent(ctx: AccessContext, id: string, now = new Date(), dbx: DB = defaultDb): Promise<EventRow> {
  assertPermission(ctx, "marketing.manage");
  const ev = await getEvent(ctx, id, dbx);
  const est = await requireEstablishment(ctx, ev.establishmentId, dbx);
  const k = eventKind(ev.kind) ?? EVENT_KINDS[0]!;
  const today = parisDay(now);
  const input = { kind: ev.kind, title: ev.title, date: ev.eventDate, time: ev.eventTime, detail: ev.detail, offer: ev.offer };
  const texts = eventTexts(input, { name: est.name, city: est.city });
  const notes: string[] = [];
  const set: Partial<typeof E.$inferInsert> = {};

  const makePoster = async (format: "a4" | "insta_portrait") => {
    const bg = (await backgroundsFor(ctx, est.id, dbx)).find((b) => b.theme === k.poster);
    const pid = await createPoster(ctx, { establishmentId: est.id, template: k.poster, date: ev.eventDate, time: ev.eventTime, format, backgroundId: bg?.id ?? null, today }, dbx);
    const p = await getPoster(ctx, pid, dbx);
    await savePoster(ctx, pid, { fields: fillPosterFields(p.fields, input), style: p.style, photoMediaId: p.photoMediaId, format: p.format, orientation: p.orientation }, dbx);
    return pid;
  };
  if (ev.wantPoster && !ev.posterId) {
    try { set.posterId = await makePoster("a4"); } catch (e) { notes.push(`Affiche : ${(e as Error).message}`); }
  }
  if (ev.wantSocial) {
    if (!ev.socialPosterId) {
      try { set.socialPosterId = await makePoster("insta_portrait"); } catch (e) { notes.push(`Image Instagram : ${(e as Error).message}`); }
    }
    set.caption = texts.caption;
  }
  if (ev.wantGoogle && !ev.googlePostId) {
    if (!hasPermission(ctx, "reviews.manage")) notes.push("Google : il faut le droit de gérer les avis.");
    else {
      try {
        const at = new Date(Math.max(now.getTime() + 15 * 60_000, parisInstant(prepareDay(ev.eventDate, ev.leadDays), "10:00").getTime()));
        const g = await createCalendarGooglePost(dbx, {
          organizationId: ctx.organizationId, establishmentId: est.id, eventId: ev.id, summary: texts.google, eventTitle: texts.googleTitle,
          startDate: ev.eventDate, startTime: ev.eventTime, endDate: ev.endDate ?? ev.eventDate, scheduledFor: at,
        });
        if (g) set.googlePostId = g.id;
        const ready = publishReadiness(await accessState(ctx.organizationId, est.id, dbx));
        if (!ready.ready) notes.push("Google pas relié : l'actualité attend.");
      } catch (e) { notes.push(`Google : ${(e as Error).message}`); }
    }
  }
  const after = await dbx.transaction(async (tx) => {
    const [r] = await tx.update(E).set({ ...set, status: "pret", preparedAt: now, notes, updatedAt: now }).where(and(eq(E.id, ev.id), eq(E.organizationId, ctx.organizationId))).returning();
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "marketing_event.prepare", entityType: "marketing_event", entityId: ev.id,
      after: { posterId: set.posterId ?? ev.posterId, socialPosterId: set.socialPosterId ?? ev.socialPosterId, googlePostId: set.googlePostId ?? ev.googlePostId, notes } });
    return r!;
  });
  return after;
}

/* ──────────────── Planificateur ──────────────── */

async function activeCtx(userId: string | null, organizationId: string, establishmentId: string, dbx: DB): Promise<AccessContext | null> {
  if (!userId) return null;
  const [u] = await dbx.select({ disabledAt: schema.users.disabledAt }).from(schema.users).where(eq(schema.users.id, userId));
  if (!u || u.disabledAt) return null;
  const ctx = await loadAccessContext(userId, organizationId, dbx);
  return ctx && hasPermission(ctx, "marketing.manage") && canAccessEstablishment(ctx, establishmentId) ? ctx : null;
}

/**
 * Passe du planificateur (à partir de 6 h, Paris) : moments de l'année ajoutés (interrupteur actif), puis événements
 * arrivés à leur jour de préparation. Jamais en démonstration ni pour une organisation suspendue ; arrêt d'urgence respecté.
 */
export async function runMarketingCalendar(now = new Date(), dbx: DB = defaultDb): Promise<{ added: number; prepared: number }> {
  const O = schema.organizations;
  const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "numeric", hourCycle: "h23" }).format(now));
  if (h < 6) return { added: 0, prepared: 0 };
  const today = parisDay(now);
  let added = 0, prepared = 0;
  const live = and(eq(O.isDemo, false), isNull(O.suspendedAt));
  const settings = await dbx.select({ s: ST }).from(ST).innerJoin(O, eq(O.id, ST.organizationId)).where(and(eq(ST.autoMoments, true), live));
  for (const { s } of settings) {
    try {
      if ((await automationState(s.organizationId, dbx)).paused) continue;
      const ctx = await activeCtx(s.updatedBy, s.organizationId, s.establishmentId, dbx);
      if (ctx) added += await addMomentsFor(ctx, s.establishmentId, now, dbx);
    } catch (e) { console.error("[calendrier marketing] moments", s.establishmentId, e); }
  }
  const due = await dbx.select({ e: E }).from(E).innerJoin(O, eq(O.id, E.organizationId))
    .where(and(eq(E.status, "a_venir"), isNull(E.archivedAt), live, gte(sql`coalesce(${E.endDate}, ${E.eventDate})`, today),
      lte(sql`${E.eventDate} - ${E.leadDays}`, sql`${today}::date`))).limit(200);
  for (const { e } of due) {
    try {
      if ((await automationState(e.organizationId, dbx)).paused) continue;
      const ctx = await activeCtx(e.updatedBy ?? e.createdBy, e.organizationId, e.establishmentId, dbx) ?? await activeCtx(e.createdBy, e.organizationId, e.establishmentId, dbx);
      if (!ctx) {
        await dbx.update(E).set({ notes: ["Personne avec le droit marketing pour préparer : préparez-le à la main."], updatedAt: now }).where(eq(E.id, e.id));
        continue;
      }
      await prepareEvent(ctx, e.id, now, dbx);
      prepared++;
    } catch (err) { console.error("[calendrier marketing] préparation", e.id, err); }
  }
  return { added, prepared };
}


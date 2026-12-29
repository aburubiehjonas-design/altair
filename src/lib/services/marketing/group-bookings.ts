/**
 * Marketing › Groupes : réservations de groupe apportées par le Club des restaurants.
 *
 * - Lecture du compte du restaurant sur le site du Club toutes les 15 minutes (planificateur), au nom de la personne qui
 *   l'a relié. Lecture seule : la validation « OK » sous 48 h reste sur le site du Club (ALTAIR la signale).
 * - Rapprochement par la référence du Club (index unique) : une nouvelle lecture met à jour le groupe et note ce qui a
 *   changé (historique) ; une annulation chez le Club annule le groupe dans ALTAIR (jamais supprimé).
 * - Tarifs confidentiels : prix, TVA et totaux renvoyés seulement avec reservations.manage.
 * - Planning RH : couverts de groupe de chaque jour (team.view suffit, sans aucun prix).
 */
import { noticeDisconnected } from "@/lib/services/account/owner-notices";
import { and, asc, desc, eq, gt, gte, isNotNull, lt, lte, ne, notInArray, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { organisationOuverte } from "@/lib/services/core/access";
import { assertPermission, hasPermission, memberSubject, type AccessContext } from "@/lib/auth/permissions";
import { encryptionAvailable, open, seal } from "@/lib/auth/secret-box";
import {
  CLUB_PROVIDER,
  CLUB_SYNC_MINUTES,
  ClubLoginError,
  ClubReadError,
  clubReader,
  clubUnavailableReason,
  type ClubReader,
} from "@/lib/integrations/club-groupes";
import {
  clubGroupSchema,
  coversByDay,
  groupAlert,
  planGroup,
  type ClubGroup,
  type ClubGroupInput,
  type FieldChange,
  type GroupEvent,
} from "@/lib/groups/club";
import { Money } from "@/lib/finance";
import { readClubSheet, SHEET_FIELDS, type ClubSheet } from "@/lib/groups/club-pdf";
import { parisInstant } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { connexionInchangee, recordSyncRun, retryPending } from "@/lib/services/core/sync-journal";
import { dayMonth } from "@/lib/home/todo";
import { closedAmong } from "@/lib/services/reservations/reservations-fermetures";
import { arreterConnexion, pageConnexions } from "@/lib/services/marketing/connexion-arretee";
import { membersWith } from "@/lib/services/core/notification-commun";
import { notify } from "@/lib/services/core/feedback";
import { logged } from "@/lib/fallback";
import { DomainError } from "@/lib/errors";
import { sansFichiers } from "@/lib/db/sans-fichiers";
import { recommenceSiDoublon } from "@/lib/db/deux-personnes";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export class GroupBookingError extends DomainError {}
/** Le Club refuse l'identifiant ou le mot de passe. */
class ClubRefuse extends GroupBookingError {}
export type GroupOrigin = "compte" | "pdf";

const G = schema.groupBookings;
const GC = schema.groupBookingChanges;
const IC = schema.integrationConnections;
type Row = typeof G.$inferSelect;

const money4 = (v: string | null) => (v === null ? null : Money.of(v).toStorage());
const money2 = (v: string | null) => (v === null ? null : Money.of(v).round().toFixed());

/** Ligne enregistrée → format pivot (pour comparer avec une nouvelle lecture). */
function toPivot(r: Omit<Row, "pdf">): ClubGroup {
  return clubGroupSchema.parse({
    externalRef: r.externalRef,
    day: r.day,
    time: r.time,
    service: r.service,
    state: r.state,
    toValidate: r.toValidate,
    pax: r.pax,
    freePax: r.freePax,
    childPax: r.childPax,
    childFreePax: r.childFreePax,
    agency: r.agency,
    groupName: r.groupName,
    nationality: r.nationality,
    menuTitle: r.menuTitle,
    menu: r.menu,
    pricePerPax: money2(r.pricePerPax),
    childPrice: money2(r.childPrice),
    vat10PerPax: money2(r.vat10PerPax),
    vat20PerPax: money2(r.vat20PerPax),
    divers10: money2(r.divers10),
    divers20: money2(r.divers20),
    totalTtc: money2(r.totalTtc),
    arrivals: r.arrivals,
    info: r.info,
    billing: r.billing,
    sourceUpdatedOn: r.sourceUpdatedOn,
    changeNote: r.changeNote,
  });
}

function columns(g: ClubGroup) {
  return {
    day: g.day,
    time: g.time,
    service: g.service,
    state: g.state,
    toValidate: g.toValidate,
    pax: g.pax,
    freePax: g.freePax,
    childPax: g.childPax,
    childFreePax: g.childFreePax,
    agency: g.agency,
    groupName: g.groupName,
    nationality: g.nationality,
    menuTitle: g.menuTitle,
    menu: g.menu,
    pricePerPax: money4(g.pricePerPax),
    childPrice: money4(g.childPrice),
    vat10PerPax: money4(g.vat10PerPax),
    vat20PerPax: money4(g.vat20PerPax),
    divers10: money4(g.divers10),
    divers20: money4(g.divers20),
    totalTtc: money4(g.totalTtc),
    arrivals: g.arrivals,
    info: g.info,
    billing: g.billing,
    sourceUpdatedOn: g.sourceUpdatedOn,
    changeNote: g.changeNote,
  };
}

export interface GroupApplySummary {
  created: number;
  updated: number;
  cancelled: number;
  unchanged: number;
  skipped: { ref: string; reason: string }[];
  /** Mouvements de cette lecture, pour prévenir l'équipe. */
  events: GroupEvent[];
}

/**
 * Complète une lecture du planning du Club avec la fiche PDF : la fiche reçue à cette lecture l'emporte ; sinon les
 * champs de la fiche déjà lue sont gardés (le planning du Club ne les donne pas, ce n'est pas un changement).
 */
function withSheet(read: ClubGroup, before: ClubGroup | null, sheet: ClubSheet | null): ClubGroup {
  const merged: Record<string, unknown> = { ...read };
  for (const k of SHEET_FIELDS) {
    if (sheet && k in sheet) merged[k] = sheet[k];
    else {
      const v = read[k];
      const empty = v === null || v === 0 || (Array.isArray(v) && v.length === 0);
      if (empty && before) merged[k] = before[k];
    }
  }
  return clubGroupSchema.parse(merged);
}

/**
 * Verse une lecture du Club (compte ou fiche PDF) dans ALTAIR. Idempotent : relire la même chose ne change rien.
 * Les fiches PDF éventuelles sont rangées sur le groupe de même référence.
 */
export async function applyClubGroups(
  ctx: AccessContext,
  establishmentId: string,
  input: { groups: ClubGroupInput[]; pdfs?: { externalRef: string; name: string; bytes: Uint8Array }[] },
  origin: GroupOrigin,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  onFailure?: (saved: GroupEvent[]) => Promise<void>,
): Promise<GroupApplySummary> {
  assertPermission(ctx, "reservations.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const out: GroupApplySummary = { created: 0, updated: 0, cancelled: 0, unchanged: 0, skipped: [], events: [] };
  let panne: unknown;
  // Fiches PDF reçues : menu, tarif, TVA, divers, infos lus dedans (une fiche illisible ne bloque rien).
  const sheets = new Map<string, ClubSheet>();
  for (const f of input.pdfs ?? []) {
    if (f.bytes.byteLength > 5 * 1024 * 1024) continue;
    const sheet = await readClubSheet(f.bytes);
    if (sheet) sheets.set(f.externalRef, sheet);
  }
  for (const raw of input.groups) {
    const p = clubGroupSchema.safeParse(raw);
    if (!p.success) {
      out.skipped.push({
        ref: String((raw as { externalRef?: unknown }).externalRef ?? "?"),
        reason: [...new Set(p.error.issues.map((i) => i.message))].join(", "),
      });
      continue;
    }
    const read = p.data;
    const enregistrer = async (tx: Tx) => {
      const [ex] = await tx
        .select()
        .from(G)
        .where(
          and(
            eq(G.organizationId, ctx.organizationId),
            eq(G.establishmentId, establishmentId),
            eq(G.source, CLUB_PROVIDER),
            eq(G.externalRef, read.externalRef),
          ),
        )
        .for("update");
      let before = ex ? toPivot(ex) : null;
      // Fiche déjà gardée mais jamais lue (groupes reçus avant la lecture des fiches) : lue une fois, sans historique.
      if (ex?.pdf && before && before.menuTitle === null && before.menu === null && before.pricePerPax === null) {
        const old = await readClubSheet(ex.pdf);
        if (old) {
          before = clubGroupSchema.parse({ ...before, ...old });
          await tx.update(G).set(columns(before)).where(eq(G.id, ex.id));
        }
      }
      // Première fiche reçue pour un groupe déjà connu sans fiche (fiche arrivée après le planning) : elle complète le
      // groupe sans être présentée comme une modification du Club dans l'historique.
      const firstSheet = sheets.get(read.externalRef);
      if (ex && !ex.pdf && before && firstSheet) {
        before = clubGroupSchema.parse({ ...before, ...firstSheet });
        await tx.update(G).set(columns(before)).where(eq(G.id, ex.id));
      }
      const g = withSheet(read, before, sheets.get(read.externalRef) ?? null);
      const plan = planGroup(before, g);
      if (plan.kind === "unchanged") {
        // « À valider » suit toujours la dernière lecture, même sans autre changement : une fiche validée (« OK ») sur le
        // site du Club ne doit plus être comptée « à valider sous 48 h » (bug signalé le 18/12).
        await tx.update(G).set({ lastSeenAt: now, toValidate: g.toValidate }).where(eq(G.id, ex!.id));
        out.unchanged++;
        return;
      }
      if (plan.kind === "create") {
        const [row] = await tx
          .insert(G)
          .values({
            organizationId: ctx.organizationId,
            establishmentId,
            source: CLUB_PROVIDER,
            externalRef: g.externalRef,
            origin,
            ...columns(g),
            cancelledAt: g.state === "annulee" ? now : null,
            lastSeenAt: now,
            createdAt: now,
            updatedAt: now,
          })
          .returning({ id: G.id });
        await tx.insert(GC).values({
          organizationId: ctx.organizationId,
          groupBookingId: row!.id,
          kind: "creation",
          origin,
          note: g.changeNote,
          createdAt: now,
        });
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "group_booking.create",
          entityType: "group_booking",
          entityId: row!.id,
          establishmentId,
          after: { ref: g.externalRef, day: g.day, pax: g.pax, origin },
        });
        out.created++;
        out.events.push({ id: row!.id, kind: "creation", group: g, changes: [] });
        return;
      }
      const changes: FieldChange[] = plan.kind === "cancel" ? [] : plan.changes;
      const kind = plan.kind === "cancel" ? "annulation" : plan.kind === "restore" ? "reprise" : "modification";
      await tx
        .update(G)
        .set({
          ...columns(g),
          origin,
          unseen: true,
          lastSeenAt: now,
          updatedAt: now,
          cancelledAt: g.state === "annulee" ? (ex!.cancelledAt ?? now) : null,
        })
        .where(eq(G.id, ex!.id));
      await tx.insert(GC).values({
        organizationId: ctx.organizationId,
        groupBookingId: ex!.id,
        kind,
        changes,
        origin,
        note: g.changeNote,
        createdAt: now,
      });
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: `group_booking.${plan.kind}`,
        entityType: "group_booking",
        entityId: ex!.id,
        establishmentId,
        before: { day: ex!.day, pax: ex!.pax, state: ex!.state },
        after: { day: g.day, pax: g.pax, state: g.state, fields: changes.map((c) => c.field), origin },
      });
      out.events.push({ id: ex!.id, kind, group: g, changes });
      if (plan.kind === "cancel") out.cancelled++;
      else out.updated++;
    };
    const avant = { ...out, events: out.events.length };
    try {
      await dbx.transaction(enregistrer);
    } catch (e) {
      Object.assign(out, avant, { events: out.events.slice(0, avant.events) });
      panne ??= e;
      console.error("[groupes du Club] groupe non enregistré", read.externalRef, e);
    }
  }
  // Un groupe en échec ne tait pas les autres (C16-219) : déjà enregistrés, la lecture suivante les trouvait « inchangés » et
  // personne n'apprenait leur annulation. L'erreur est rendue ensuite.
  if (panne !== undefined) {
    await onFailure?.(out.events);
    throw panne;
  }
  for (const f of input.pdfs ?? []) {
    if (f.bytes.byteLength > 5 * 1024 * 1024) continue;
    await dbx
      .update(G)
      .set({ pdf: Buffer.from(f.bytes), pdfName: f.name.slice(0, 200) })
      .where(
        and(
          eq(G.organizationId, ctx.organizationId),
          eq(G.establishmentId, establishmentId),
          eq(G.source, CLUB_PROVIDER),
          eq(G.externalRef, f.externalRef),
        ),
      );
  }
  return out;
}

export interface GroupListItem {
  id: string;
  externalRef: string;
  day: string;
  time: string;
  service: string;
  state: ClubGroup["state"];
  toValidate: boolean;
  pax: number;
  freePax: number;
  childPax: number;
  agency: string;
  groupName: string;
  menuTitle: string | null;
  totalTtc: string | null;
  unseen: boolean;
  lastChange: string | null;
  hasPdf: boolean;
  cancelledAt: Date | null;
  /** Le Club ne le montre plus, sans l'avoir annulé : jour de la dernière lecture où il y était. */
  goneSince: Date | null;
  /** Arrivé depuis plus de deux heures : plus rien à valider ni à demander au Club. */
  over: boolean;
}

/** Deux heures après l'heure d'arrivée, un groupe en retard compris, il n'est plus « à venir » (C04-399). */
const ARRIVED_MS = 2 * 3_600_000;
const groupOver = (g: { day: string; time: string }, now: Date) =>
  now.getTime() - parisInstant(g.day, g.time).getTime() > ARRIVED_MS;

/** Une lecture incomplète du Club ne suffit pas : le groupe manque depuis au moins un jour de lectures réussies. */
const GONE_HOURS = 24;
/**
 * Groupe à venir que le Club ne montre plus, ni au planning ni aux annulations (C04-381). La date de dernière lecture était
 * gardée sans être dite nulle part : ses couverts restaient au planning jusqu'au jour dit. ALTAIR prévient, il n'annule rien.
 */
function goneSince(
  g: { state: string; day: string; origin: string; source: string; lastSeenAt: Date | null },
  read: { status: string; lastSyncAt: Date | null } | null,
  today: string,
) {
  if (g.source !== CLUB_PROVIDER || g.origin !== "compte" || g.state === "annulee" || g.day < today) return null;
  if (read?.status !== "connected" || !read.lastSyncAt || !g.lastSeenAt) return null;
  return read.lastSyncAt.getTime() - g.lastSeenAt.getTime() > GONE_HOURS * 3_600_000 ? g.lastSeenAt : null;
}

/** Groupes à venir (et annulés des 30 derniers jours de mise à jour) d'un établissement. Totaux seulement avec reservations.manage. */
export async function listGroupBookings(
  ctx: AccessContext,
  establishmentId: string,
  today: string = todayParis(),
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const prices = hasPermission(ctx, "reservations.manage");
  const rows = await dbx
    .select({
      id: G.id,
      externalRef: G.externalRef,
      day: G.day,
      time: G.time,
      service: G.service,
      state: G.state,
      toValidate: G.toValidate,
      pax: G.pax,
      freePax: G.freePax,
      childPax: G.childPax,
      agency: G.agency,
      groupName: G.groupName,
      menuTitle: G.menuTitle,
      totalTtc: G.totalTtc,
      unseen: G.unseen,
      cancelledAt: G.cancelledAt,
      origin: G.origin,
      source: G.source,
      lastSeenAt: G.lastSeenAt,
      hasPdf: sql<boolean>`${G.pdf} is not null`,
      lastChange: sql<
        string | null
      >`(select c.kind from group_booking_changes c where c.group_booking_id = "group_bookings"."id" order by c.created_at desc limit 1)`,
    })
    .from(G)
    .where(and(eq(G.organizationId, ctx.organizationId), eq(G.establishmentId, establishmentId), gte(G.day, today)))
    .orderBy(asc(G.day), asc(G.time));
  const read = rows.length ? await connectionOf(dbx, ctx.organizationId, establishmentId) : null;
  const items: GroupListItem[] = rows.map(({ origin, source, lastSeenAt, ...r }) => {
    const over = groupOver(r, now);
    return {
      ...r,
      over,
      toValidate: r.toValidate && !over,
      goneSince: over ? null : goneSince({ ...r, origin, source, lastSeenAt }, read, today),
      state: r.state as ClubGroup["state"],
      totalTtc: prices ? money2(r.totalTtc) : null,
    };
  });
  const live = items.filter((i) => i.state !== "annulee");
  return {
    items,
    prices,
    stats: {
      groups: live.length,
      pax: live.reduce((a, i) => a + i.pax + i.childPax, 0),
      toValidate: live.filter((i) => i.toValidate).length,
      unseen: items.filter((i) => i.unseen).length,
      total: prices
        ? Money.sum(live.filter((i) => i.totalTtc !== null).map((i) => Money.of(i.totalTtc!)))
            .round()
            .toFixed()
        : null,
      totalComplete: live.every((i) => i.totalTtc !== null),
    },
  };
}

/** Fiche d'un groupe et son historique ; l'ouvrir efface la pastille « nouveau / modifié ». */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function getGroupBooking(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reservations.view");
  // Adresse tapée à la main (« /groupes/abc ») : « introuvable », jamais une erreur 500 (tour 8 Marketing).
  if (!UUID_RE.test(id)) throw new GroupBookingError("Groupe introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select({ ...sansFichiers(G), hasPdf: sql<boolean>`${G.pdf} is not null` })
    .from(G)
    .where(and(eq(G.organizationId, ctx.organizationId), eq(G.id, id)));
  if (!r) throw new GroupBookingError("Groupe introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  const prices = hasPermission(ctx, "reservations.manage");
  const changes = await dbx
    .select()
    .from(GC)
    .where(and(eq(GC.organizationId, ctx.organizationId), eq(GC.groupBookingId, id)))
    .orderBy(desc(GC.createdAt))
    .limit(50);
  if (r.unseen) await dbx.update(G).set({ unseen: false }).where(eq(G.id, id));
  const g = toPivot(r);
  // Sans fiche : état de la lecture du compte du Club de l'établissement, pour dire pourquoi (jamais l'identifiant).
  let clubRead: {
    lastSyncAt: Date | null;
    lastError: string | null;
    reading: boolean;
    pdfReason: string | null;
  } | null = null;
  if (!r.hasPdf && r.source === CLUB_PROVIDER) {
    const c = await connectionOf(dbx, ctx.organizationId, r.establishmentId);
    clubRead = c
      ? {
          lastSyncAt: c.lastSyncAt,
          lastError: c.lastError,
          reading: c.status === "connected" && c.autoSync && !!c.secretEnc,
          pdfReason:
            ((c.publicConfig as { pdfMissing?: Record<string, string> }).pdfMissing ?? {})[r.externalRef] ?? null,
        }
      : { lastSyncAt: null, lastError: null, reading: false, pdfReason: null };
  }
  const hidden = ["pricePerPax", "childPrice", "vat10PerPax", "vat20PerPax", "divers10", "divers20", "totalTtc"];
  return {
    id: r.id,
    establishmentId: r.establishmentId,
    origin: r.origin as GroupOrigin,
    hasPdf: r.hasPdf,
    pdfName: r.pdfName,
    clubRead,
    over: groupOver(r, new Date()),
    goneSince: goneSince(r, await connectionOf(dbx, ctx.organizationId, r.establishmentId), todayParis()),
    cancelledAt: r.cancelledAt,
    updatedAt: r.updatedAt,
    prices,
    group: prices
      ? g
      : {
          ...g,
          pricePerPax: null,
          childPrice: null,
          vat10PerPax: null,
          vat20PerPax: null,
          divers10: null,
          divers20: null,
          totalTtc: null,
        },
    changes: changes.map((c) => ({
      kind: c.kind,
      at: c.createdAt,
      note: c.note,
      origin: c.origin,
      changes: prices ? c.changes : c.changes.filter((x) => !hidden.includes(x.field)),
    })),
  };
}

/** Fiche PDF d'origine (tarifs confidentiels : reservations.manage). */
export async function groupBookingPdf(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reservations.manage");
  if (!UUID_RE.test(id)) throw new GroupBookingError("Fiche PDF absente.");
  const [r] = await dbx
    .select({ pdf: G.pdf, name: G.pdfName, est: G.establishmentId })
    .from(G)
    .where(and(eq(G.organizationId, ctx.organizationId), eq(G.id, id)));
  if (!r?.pdf) throw new GroupBookingError("Fiche PDF absente.");
  await requireEstablishment(ctx, r.est, dbx);
  return { bytes: r.pdf, name: r.name ?? "fiche-groupe.pdf" };
}

/** Couverts de groupe de chaque jour pour le planning RH (aucun prix). */
export async function groupCoversForPlanning(
  ctx: AccessContext,
  establishmentId: string,
  from: string,
  to: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx
    .select({
      day: G.day,
      service: G.service,
      pax: G.pax,
      childPax: G.childPax,
      state: G.state,
      time: G.time,
      groupName: G.groupName,
      agency: G.agency,
    })
    .from(G)
    .where(
      and(
        eq(G.organizationId, ctx.organizationId),
        eq(G.establishmentId, establishmentId),
        gte(G.day, from),
        lte(G.day, to),
        ne(G.state, "annulee"),
      ),
    )
    .orderBy(asc(G.day), asc(G.time));
  const byDay = coversByDay(
    rows.map((r) => ({ ...r, service: r.service as ClubGroup["service"], state: r.state as ClubGroup["state"] })),
  );
  const detail = new Map<string, string[]>();
  for (const r of rows)
    detail.set(r.day, [
      ...(detail.get(r.day) ?? []),
      `${r.time.replace(":", "h")} · ${r.pax + r.childPax} pers. · ${[r.agency, r.groupName].filter(Boolean).join(" ")}`,
    ]);
  return { byDay, detail };
}

/* ── Compte du Club ── */

async function connectionOf(dbx: DB, organizationId: string, establishmentId: string) {
  const [c] = await dbx
    .select()
    .from(IC)
    .where(
      and(
        eq(IC.organizationId, organizationId),
        eq(IC.establishmentId, establishmentId),
        eq(IC.provider, CLUB_PROVIDER),
      ),
    );
  return c ?? null;
}

/** État du compte du Club relié (jamais l'identifiant ni le mot de passe). */
export async function getClubConnection(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const c = await connectionOf(dbx, ctx.organizationId, establishmentId);
  return {
    unavailable: clubUnavailableReason(),
    connected: c?.status === "connected",
    hasSecret: !!c?.secretEnc,
    lastSyncAt: c?.lastSyncAt ?? null,
    lastError: c?.lastError ?? null,
  };
}

/** Relie le compte du Club : identifiant et mot de passe saisis par le restaurant, chiffrés, puis première lecture. */
export const connectClub = recommenceSiDoublon(connectClubUneFois);
async function connectClubUneFois(
  ctx: AccessContext,
  establishmentId: string,
  creds: { login: string; password: string },
  now: Date = new Date(),
  dbx: DB = defaultDb,
  reader?: ClubReader,
) {
  assertPermission(ctx, "reservations.settings");
  assertPermission(ctx, "reservations.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const reason = clubUnavailableReason();
  if (reason) throw new GroupBookingError(reason);
  const login = creds.login.trim(),
    password = creds.password;
  if (!login || !password)
    throw new GroupBookingError("Saisissez l'identifiant et le mot de passe de votre compte du Club.");
  if (login.length > 200 || password.length > 200)
    throw new GroupBookingError("Identifiant ou mot de passe trop long.");
  if (!encryptionAvailable())
    throw new GroupBookingError(
      "Rien n'a été enregistré : la protection des mots de passe est arrêtée. Prévenez ALTAIR depuis l'aide.",
    );
  const secretEnc = seal(JSON.stringify({ login, password }));
  const cfg = { connectedBy: ctx.userId };
  const avant = await dbx.transaction(async (tx) => {
    const c = await connectionOf(tx, ctx.organizationId, establishmentId);
    if (c)
      await tx
        .update(IC)
        .set({
          status: "connected",
          secretEnc,
          lastError: null,
          publicConfig: cfg,
          consecutiveFailures: 0,
          nextSyncAt: null,
          autoSync: true,
        })
        .where(eq(IC.id, c.id));
    else
      await tx.insert(IC).values({
        organizationId: ctx.organizationId,
        establishmentId,
        provider: CLUB_PROVIDER,
        status: "connected",
        secretEnc,
        publicConfig: cfg,
        autoSync: true,
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "integration.club_groupes.connect",
      entityType: "establishment",
      entityId: establishmentId,
    });
    return c;
  });
  try {
    return await syncClub(ctx, establishmentId, now, dbx, reader, "manual");
  } catch (e) {
    if (!(e instanceof ClubRefuse)) throw e;
    const garde = await remettreClub(ctx, establishmentId, secretEnc, avant, dbx);
    throw new GroupBookingError(
      `Le Club refuse cet identifiant ou ce mot de passe. ${garde ? "Le compte déjà relié reste en place." : "Rien n'a été relié."} Vérifiez-les, puis recommencez.`,
    );
  }
}

/**
 * Identifiant refusé dès la première lecture (C04-417) : une faute de frappe remplaçait le mot de passe qui marchait, et le compte
 * restait dit « Relié ». L'état d'avant revient, sauf si quelqu'un a relié ou délié le compte entre-temps. Vrai si un compte reste relié.
 */
async function remettreClub(
  ctx: AccessContext,
  establishmentId: string,
  refuse: string,
  avant: Awaited<ReturnType<typeof connectionOf>>,
  dbx: DB,
): Promise<boolean> {
  const garde = !!avant?.secretEnc && avant.status !== "disabled";
  return dbx.transaction(async (tx) => {
    const done = await tx
      .update(IC)
      .set(
        garde
          ? {
              status: avant.status,
              secretEnc: avant.secretEnc,
              lastError: avant.lastError,
              publicConfig: avant.publicConfig,
              consecutiveFailures: avant.consecutiveFailures,
              nextSyncAt: avant.nextSyncAt,
              autoSync: avant.autoSync,
            }
          : { status: "disabled", secretEnc: null, lastError: null, consecutiveFailures: 0, autoSync: false },
      )
      .where(
        and(
          eq(IC.organizationId, ctx.organizationId),
          eq(IC.establishmentId, establishmentId),
          eq(IC.provider, CLUB_PROVIDER),
          eq(IC.secretEnc, refuse),
        ),
      )
      .returning({ id: IC.id });
    if (done.length)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "integration.club_groupes.connect_refused",
        entityType: "establishment",
        entityId: establishmentId,
      });
    return garde && done.length > 0;
  });
}

/** Arrête la lecture et efface l'identifiant. Les groupes déjà reçus restent (ce sont ceux du restaurant). */
export async function disconnectClub(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reservations.settings");
  await requireEstablishment(ctx, establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    const cut = await tx
      .update(IC)
      .set({ status: "disabled", secretEnc: null, lastError: null, autoSync: false })
      .where(
        and(
          eq(IC.organizationId, ctx.organizationId),
          eq(IC.establishmentId, establishmentId),
          eq(IC.provider, CLUB_PROVIDER),
          isNotNull(IC.secretEnc),
        ),
      )
      .returning({ id: IC.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "integration.club_groupes.disconnect",
      entityType: "establishment",
      entityId: establishmentId,
    });
    if (cut.length) await noticeDisconnected(tx, ctx, "club", establishmentId);
  });
}

/** Dernière lecture du Club dont les mouvements ont été annoncés, dans la configuration de la connexion. */
const ANNONCE = "annonceJusqua";

/** Mouvements enregistrés par une lecture passée mais jamais annoncés : son alerte avait échoué (C16-238). */
async function unannounced(
  ctx: AccessContext,
  establishmentId: string,
  since: Date,
  now: Date,
  events: readonly GroupEvent[],
  dbx: Tx,
): Promise<GroupEvent[]> {
  const fresh = [...new Set(events.map((e) => e.id))];
  const rows = await dbx
    .select({ g: sansFichiers(G), kind: GC.kind, changes: GC.changes })
    .from(GC)
    .innerJoin(G, eq(G.id, GC.groupBookingId))
    .where(
      and(
        eq(GC.organizationId, ctx.organizationId),
        eq(G.establishmentId, establishmentId),
        eq(GC.origin, "compte"),
        gt(GC.createdAt, since),
        lt(GC.createdAt, now),
        fresh.length ? notInArray(G.id, fresh) : undefined,
      ),
    )
    .orderBy(asc(GC.createdAt));
  // Plusieurs mouvements du même groupe : le dernier dit où l'on en est.
  const last = new Map<string, GroupEvent>();
  for (const r of rows)
    last.set(r.g.id, {
      id: r.g.id,
      kind: r.kind as GroupEvent["kind"],
      group: toPivot(r.g),
      changes: r.changes as FieldChange[],
    });
  return [...last.values()];
}

/**
 * Groupe arrivé, changé ou annulé chez le Club : les personnes qui gèrent les réservations de cet établissement sont
 * prévenues (C04-250). Avant, 46 couverts annulés la veille ne se voyaient qu'en ouvrant la page. L'alerte et la date
 * jusqu'où tout est annoncé vont ensemble : si l'une échoue, la lecture suivante reprend ce qui n'a pas été dit (C16-238).
 */
async function announceGroups(
  ctx: AccessContext,
  c: { id: string; since: Date },
  establishmentId: string,
  events: readonly GroupEvent[],
  now: Date,
  trigger: "manual" | "auto",
  dbx: DB,
) {
  await dbx.transaction(async (tx) => {
    const late = await unannounced(ctx, establishmentId, c.since, now, events, tx);
    await tx
      .update(IC)
      .set({
        publicConfig: sql`coalesce(${IC.publicConfig}, '{}'::jsonb) || ${JSON.stringify({ [ANNONCE]: now.toISOString() })}::jsonb`,
      })
      .where(eq(IC.id, c.id));
    const all = [...late, ...events],
      today = todayParis(now);
    const alert = groupAlert(all, today);
    if (!alert) return;
    // Groupe reçu pendant des congés ou des travaux notés : dit dans l'alerte, pas seulement sur la page (C04-349).
    const coming = all.filter((e) => e.group.state !== "annulee").map((e) => e.group.day);
    const shut = hasPermission(ctx, "reservations.view")
      ? await closedAmong(ctx, establishmentId, today, coming, tx)
      : new Set<string>();
    const warning = !shut.size
      ? ""
      : alert.groupId
        ? " Le restaurant est noté fermé ce jour-là : prévenez le Club."
        : ` Restaurant noté fermé ${[...shut]
            .sort()
            .map((d) => `le ${dayMonth(d)}`)
            .join(", ")} : prévenez le Club.`;
    const to = await membersWith(
      tx,
      ctx.organizationId,
      "reservations.manage",
      establishmentId,
      trigger === "manual" ? ctx.userId : null,
    );
    await notify(tx, ctx.organizationId, to, {
      kind: "groupe_club",
      title: alert.title,
      body: `${alert.body}${warning}`,
      href: alert.groupId ? `/groupes/${alert.groupId}` : `/groupes?e=${establishmentId}`,
      establishmentId,
    });
  });
}

/** Une lecture du compte du Club. L'erreur est gardée sur la connexion (affichée), jamais le mot de passe. */
export async function syncClub(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  reader?: ClubReader,
  trigger: "manual" | "auto" = "manual",
) {
  assertPermission(ctx, "reservations.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const c = await connectionOf(dbx, ctx.organizationId, establishmentId);
  if (!c?.secretEnc || c.status === "disabled") throw new GroupBookingError("Compte du Club non relié.");
  const startedAt = new Date();
  let secrets: string[] = [];
  try {
    const creds = JSON.parse(open(c.secretEnc)) as { login: string; password: string };
    secrets = [creds.password, encodeURIComponent(creds.password), creds.login].filter(Boolean);
    // Fiche PDF relue seulement pour un groupe nouveau, sans fiche, ou mis à jour par le Club depuis la dernière lecture.
    const known = new Map(
      (
        await dbx
          .select({ ref: G.externalRef, on: G.sourceUpdatedOn, pdf: sql<boolean>`${G.pdf} is not null` })
          .from(G)
          .where(
            and(
              eq(G.organizationId, ctx.organizationId),
              eq(G.establishmentId, establishmentId),
              eq(G.source, CLUB_PROVIDER),
            ),
          )
      ).map((r) => [r.ref, r]),
    );
    const r =
      reader ??
      clubReader(process.env, {
        wantPdf: (ref, on) => {
          const k = known.get(ref);
          return !k || !k.pdf || (on !== null && k.on !== on);
        },
      });
    const read = await r.read(creds);
    // Compte retiré ou changé pendant la lecture (C12-036) : ses groupes ne sont pas ajoutés.
    const [encore] = await dbx.select({ id: IC.id }).from(IC).where(connexionInchangee(c));
    if (!encore) throw new GroupBookingError("Le compte du Club a été retiré ou changé pendant la lecture.");
    // Première lecture d'un compte : tout est nouveau, la personne qui relie a la liste sous les yeux.
    const dite = (c.publicConfig as { [ANNONCE]?: string } | null)?.[ANNONCE];
    const since = dite ? new Date(dite) : (c.lastSyncAt ?? now);
    const annoncer = async (events: GroupEvent[]) => {
      if (c.lastSyncAt)
        await announceGroups(ctx, { id: c.id, since }, establishmentId, events, now, trigger, dbx).catch(
          logged("groupes du Club, alerte", undefined),
        );
    };
    const s = await applyClubGroups(ctx, establishmentId, read, "compte", now, dbx, annoncer);
    s.skipped.push(...(read.skipped ?? []));
    // Motif par groupe resté sans fiche (montré sur sa page) : remplacé à chaque lecture.
    const publicConfig = {
      ...(c.publicConfig as Record<string, unknown>),
      pdfMissing: read.pdfMissing ?? {},
      // Gardée telle quelle tant que l'alerte n'est pas partie : c'est elle qui dit d'où reprendre.
      [ANNONCE]: since.toISOString(),
    };
    await dbx
      .update(IC)
      .set({ status: "connected", lastSyncAt: now, lastError: null, publicConfig })
      .where(connexionInchangee(c));
    await recordSyncRun(dbx, c, {
      trigger,
      outcome: "success",
      startedAt,
      userId: ctx.userId,
      counts: { créés: s.created, modifiés: s.updated, annulés: s.cancelled, écartés: s.skipped.length },
    });
    await annoncer(s.events);
    return s;
  } catch (e) {
    const msg =
      e instanceof ClubReadError || e instanceof GroupBookingError
        ? e.message
        : "Lecture du site du Club impossible pour le moment.";
    if (!(e instanceof ClubReadError)) {
      // Une panne du site du Club peut répéter ce qui lui a été envoyé : l'identifiant et le mot de passe n'entrent pas au journal.
      const raison = secrets.reduce((t, x) => t.replaceAll(x, "<masqué>"), e instanceof Error ? e.message : String(e));
      console.error("[groupes du Club]", raison);
    }
    await dbx.update(IC).set({ lastError: msg }).where(connexionInchangee(c));
    await recordSyncRun(dbx, c, { trigger, outcome: "error", startedAt, userId: ctx.userId, errors: { lecture: msg } });
    throw e instanceof ClubLoginError ? new ClubRefuse(msg) : new GroupBookingError(msg);
  }
}

/** Passe du planificateur : chaque compte du Club relié, au plus toutes les 15 minutes, au nom de la personne qui l'a relié. */
export async function runClubSyncs(now: Date = new Date(), dbx: DB = defaultDb, reader?: ClubReader) {
  if (clubUnavailableReason()) return { accounts: 0, changed: 0 };
  const conns = await dbx
    .select()
    .from(IC)
    .where(
      and(
        eq(IC.provider, CLUB_PROVIDER),
        eq(IC.status, "connected"),
        eq(IC.autoSync, true),
        organisationOuverte(IC.organizationId),
      ),
    );
  let changed = 0,
    accounts = 0;
  for (const c of conns) {
    const by = (c.publicConfig as { connectedBy?: string }).connectedBy;
    if (!c.establishmentId || !by || !c.secretEnc) continue;
    if (retryPending(c, now)) continue;
    if (c.lastSyncAt && now.getTime() - c.lastSyncAt.getTime() < (CLUB_SYNC_MINUTES - 1) * 60_000) continue;
    const [m] = await dbx
      .select({
        id: schema.memberships.id,
        role: schema.memberships.role,
        permissionsAdded: schema.memberships.permissionsAdded,
        permissionsRemoved: schema.memberships.permissionsRemoved,
        all: schema.memberships.allEstablishments,
      })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(
        and(
          eq(schema.memberships.userId, by),
          eq(schema.memberships.organizationId, c.organizationId),
          sql`${schema.users.disabledAt} is null`,
        ),
      );
    let allowed = !!m && hasPermission(memberSubject(m), "reservations.manage");
    if (allowed && !m!.all) {
      const [scoped] = await dbx
        .select({ id: schema.membershipEstablishments.membershipId })
        .from(schema.membershipEstablishments)
        .where(
          and(
            eq(schema.membershipEstablishments.membershipId, m!.id),
            eq(schema.membershipEstablishments.establishmentId, c.establishmentId),
          ),
        );
      allowed = !!scoped;
    }
    if (!allowed) {
      await arreterConnexion(dbx, c, {
        lastError:
          "La personne qui a relié le compte du Club n'a plus accès aux réservations de cet établissement : reliez-le de nouveau.",
        kind: "groupe_club",
        title: "Club : les groupes ne sont plus lus",
        body: "la personne qui a relié le compte du Club n'a plus accès aux réservations. Les nouveaux groupes et les annulations n'arrivent plus. Reliez le compte de nouveau.",
        href: pageConnexions(c.establishmentId),
        action: "integration.club_groupes.sync_stopped",
      });
      continue;
    }
    const ctx: AccessContext = {
      userId: by,
      organizationId: c.organizationId,
      ...memberSubject(m!),
      establishmentIds: [c.establishmentId],
    };
    accounts++;
    try {
      const s = await syncClub(ctx, c.establishmentId, now, dbx, reader, "auto");
      changed += s.created + s.updated + s.cancelled;
    } catch (e) {
      if (!(e instanceof GroupBookingError)) console.error("[groupes du Club]", e);
    }
  }
  return { accounts, changed };
}

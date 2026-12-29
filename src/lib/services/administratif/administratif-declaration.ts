/**
 * Accidents du travail à déclarer (audit 360°, chantier 06, tours 43, 48 et 52). L'employeur déclare un accident à la CPAM dans
 * les 48 heures, dimanches et jours fériés non comptés. ALTAIR ne déclare rien : il donne la date limite et le rappelle
 * jusqu'à « C'est déclaré », ou dix jours. Un accident bénin suivi d'un arrêt n'est plus bénin : la ligne du registre le dit.
 * Vérifié le 25/12/2026 : INRS (registre des accidents bénins), entreprendre.service-public.gouv.fr (F39640).
 */
import { cleDeRappel } from "@/lib/services/core/notification-rappel";
import { createHmac } from "node:crypto";
import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import {
  declareBy,
  isPast,
  sameStop,
  type AccidentKind,
  type AccidentStop,
  type ParisMoment,
} from "@/lib/admin/accidents";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { DomainError, NotFoundError } from "@/lib/errors";
import { departmentOf } from "@/lib/forecast/calendar";
import { accidentStops } from "@/lib/services/compliance/accident-stops";
import { writeAudit } from "@/lib/services/core/audit";
import { settleNotifications } from "@/lib/services/core/notification-center";
import { requireEstablishment } from "@/lib/services/core/scope";
import { addDays } from "@/lib/team/planning";

const T = schema.establishments;

/** Passé dix jours, le rappel se tait même sans réponse : le délai est dépassé depuis longtemps. */
const REMIND_DAYS = 10;
/** Un arrêt repris d'un ancien logiciel n'est pas un accident qui vient d'arriver. */
const RECENT_DAYS = 30;
/** Au-delà, un nouvel arrêt vient sans doute d'un autre accident. */
const LINK_DAYS = 90;
/** Marge de lecture : un arrêt commencé avant la période lue ne doit pas passer pour un nouvel arrêt. */
const MARGIN_DAYS = 7;

const KINDS = ["accident_travail", "accident_trajet"] as const satisfies readonly AccidentKind[];

/**
 * Repères sans nom : la page et le journal ne disent pas quel salarié est en arrêt (C13-143). Son identifiant se lit au
 * planning ; il est donc brouillé avec la clé du serveur, pas seulement haché.
 */
const opaque = (text: string) =>
  createHmac("sha256", process.env.ALTAIR_ENCRYPTION_KEY || "altair-local")
    .update(`altair:accident-stop:v1:${text}`)
    .digest("hex")
    .slice(0, 32);
const personKey = (s: Pick<AccidentStop, "employeeId" | "kind">) => opaque(`${s.employeeId}|${s.kind}`);

/** Titre de l'alerte de la cloche : elle s'éteint quand tout est déclaré. */
export const declareTitle = (establishment: string) => `${establishment} : accident à déclarer sous 48 h`.slice(0, 200);

export interface StopToDeclare {
  id: string;
  /** Début de l'arrêt. */
  on: string;
  /** Date limite, comptée depuis le moment où l'arrêt a été noté dans ALTAIR. */
  by: ParisMoment;
  late: boolean;
  declared: boolean;
  /** Moment où l'arrêt a été noté dans ALTAIR. */
  notedAt: Date;
  /** « Déclaré » cliqué par erreur puis retiré : l'accident attend de nouveau depuis ce moment. */
  reopenedAt: Date | null;
}

type Found = StopToDeclare & { person: string; to: string };

/** « Déclaré » se lit dans le journal, par période : ajouter, changer ou effacer un jour de l'arrêt ne l'oublie pas. */
async function findStops(
  organizationId: string,
  establishmentId: string,
  now: Date,
  today: string,
  dbx: DB,
): Promise<Found[]> {
  const oldest = addDays(today, -RECENT_DAYS);
  const known = now.getTime() - REMIND_DAYS * 86_400_000;
  const stops = (
    await accidentStops(organizationId, { establishmentId }, addDays(oldest, -MARGIN_DAYS), KINDS, dbx)
  ).filter((s) => s.from >= oldest && s.from <= today && s.notedAt.getTime() >= known);
  if (!stops.length) return [];
  const G = schema.auditLog;
  const [est] = await dbx.select({ postalCode: T.postalCode }).from(T).where(eq(T.id, establishmentId));
  const said = await dbx
    .select({
      person: G.entityId,
      action: G.action,
      at: G.createdAt,
      from: sql<string>`${G.after}->>'from'`,
      to: sql<string>`${G.after}->>'to'`,
    })
    .from(G)
    .where(
      and(
        eq(G.organizationId, organizationId),
        gte(G.createdAt, new Date(`${oldest}T00:00:00Z`)),
        eq(G.entityType, "accident_stop"),
        inArray(G.entityId, [...new Set(stops.map(personKey))]),
        inArray(G.action, ["accident.declare", "accident.undeclare"]),
      ),
    )
    .orderBy(asc(G.createdAt), asc(G.id));
  const department = departmentOf(est?.postalCode);
  return stops
    .sort((a, b) => a.notedAt.getTime() - b.notedAt.getTime() || a.from.localeCompare(b.from))
    .map((s) => {
      const by = declareBy(s.notedAt, department);
      const person = personKey(s);
      // Le dernier geste l'emporte.
      const last = said.filter((x) => x.person === person && sameStop(s, x)).at(-1);
      return {
        id: opaque(`${s.employeeId}|${s.kind}|${s.from}`),
        on: s.from,
        to: s.to,
        person,
        by,
        late: isPast(by, now),
        declared: last?.action === "accident.declare",
        notedAt: s.notedAt,
        reopenedAt: last?.action === "accident.undeclare" ? last.at : null,
      };
    });
}

/**
 * Arrêts pour accident (travail ou trajet) notés au planning ces derniers jours, sans la personne, le plus pressé d'abord.
 * Une prolongation fait partie de l'arrêt : elle ne se déclare pas une seconde fois. L'appelant vérifie les droits.
 */
export async function stopsToDeclare(
  organizationId: string,
  establishmentId: string,
  now: Date,
  today: string,
  dbx: DB,
): Promise<StopToDeclare[]> {
  const found = await findStops(organizationId, establishmentId, now, today, dbx);
  return found.map(({ id, on, by, late, declared, notedAt, reopenedAt }) => ({
    id,
    on,
    by,
    late,
    declared,
    notedAt,
    reopenedAt,
  }));
}

/** « C'est déclaré » (ou l'inverse, après une erreur) : ALTAIR garde qui l'a dit et quand, sans le nom du blessé. */
export async function markDeclared(
  ctx: AccessContext,
  establishmentId: string,
  id: string,
  declared: boolean,
  now: Date,
  today: string,
  dbx: DB,
): Promise<void> {
  assertPermission(ctx, "compliance.manage");
  const place = await requireEstablishment(ctx, establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`declare:${establishmentId}`}, 0))`);
    const list = await findStops(ctx.organizationId, establishmentId, now, today, tx as unknown as DB);
    const mine = list.find((s) => s.id === id);
    if (!mine) throw new NotFoundError("Arrêt introuvable : rechargez la page.");
    if (mine.declared === declared)
      throw new DomainError(declared ? "Cet accident est déjà noté comme déclaré." : "Le rappel est déjà actif.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: declared ? "accident.declare" : "accident.undeclare",
      entityType: "accident_stop",
      entityId: mine.person,
      after: { declared, from: mine.on, to: mine.to },
    });
    if (declared && !list.some((s) => s.id !== id && !s.declared))
      await settleNotifications(tx, ctx.organizationId, {
        kinds: ["securite_a_jour"],
        title: declareTitle(place.name),
        rappel: cleDeRappel("accident", establishmentId),
      });
  });
}

/** Accidents bénins suivis d'un arrêt « accident du travail » du même salarié : numéro de la ligne et début de l'arrêt. */
export async function stopsAfterAccidents(
  organizationId: string,
  accidents: readonly { id: string; employeeId: string | null; occurredOn: string; cancelledAt: Date | null }[],
  dbx: DB,
): Promise<Map<string, string>> {
  const live = accidents.filter((a) => a.employeeId && !a.cancelledAt);
  const out = new Map<string, string>();
  if (!live.length) return out;
  const first = live.map((a) => a.occurredOn).sort()[0]!;
  const stops = (
    await accidentStops(
      organizationId,
      { employeeIds: [...new Set(live.map((a) => a.employeeId!))] },
      addDays(first, -MARGIN_DAYS),
      ["accident_travail"],
      dbx,
    )
  ).map((s) => ({ employeeId: s.employeeId, on: s.from }));
  const limit = (on: string) => addDays(on, LINK_DAYS);
  // Du plus récent au plus ancien : un arrêt appartient au dernier accident qui le précède, pas à tous.
  const taken = new Set<string>();
  for (const a of [...live].sort((x, y) => y.occurredOn.localeCompare(x.occurredOn))) {
    const mine = stops.filter(
      (s) =>
        s.employeeId === a.employeeId &&
        s.on >= a.occurredOn &&
        s.on <= limit(a.occurredOn) &&
        !taken.has(`${s.employeeId}${s.on}`),
    );
    for (const s of mine) taken.add(`${s.employeeId}${s.on}`);
    if (mine[0]) out.set(a.id, mine[0].on);
  }
  return out;
}

/** Parmi ces accidents suivis d'un arrêt, ceux déjà notés comme déclarés : leur ligne ne le redemande plus (C06-460). */
export async function declaredAccidents(
  organizationId: string,
  accidents: readonly { id: string; employeeId: string | null; stopOn: string | null }[],
  dbx: DB,
): Promise<Set<string>> {
  const stopped = accidents.flatMap((a) =>
    a.employeeId && a.stopOn
      ? [{ id: a.id, on: a.stopOn, person: personKey({ employeeId: a.employeeId, kind: "accident_travail" }) }]
      : [],
  );
  if (!stopped.length) return new Set();
  const G = schema.auditLog;
  const said = await dbx
    .select({
      person: G.entityId,
      action: G.action,
      from: sql<string>`${G.after}->>'from'`,
      to: sql<string>`${G.after}->>'to'`,
    })
    .from(G)
    .where(
      and(
        eq(G.organizationId, organizationId),
        eq(G.entityType, "accident_stop"),
        inArray(G.entityId, [...new Set(stopped.map((s) => s.person))]),
        inArray(G.action, ["accident.declare", "accident.undeclare"]),
      ),
    )
    .orderBy(asc(G.createdAt), asc(G.id));
  const done = (s: (typeof stopped)[number]) =>
    said.filter((x) => x.person === s.person && sameStop({ from: s.on, to: s.on }, x)).at(-1)?.action ===
    "accident.declare";
  return new Set(stopped.filter(done).map((s) => s.id));
}

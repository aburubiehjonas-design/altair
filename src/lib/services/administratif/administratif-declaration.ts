/**
 * Accidents du travail à déclarer (audit 360°, chantier 06, tours 43 et 48). L'employeur déclare un accident à la CPAM dans
 * les 48 heures, dimanches et jours fériés non comptés. ALTAIR ne déclare rien : il donne la date limite et le rappelle
 * jusqu'à « C'est déclaré », ou dix jours. Un accident bénin suivi d'un arrêt n'est plus bénin : la ligne du registre le dit.
 * Vérifié le 25/12/2026 : INRS (registre des accidents bénins), entreprendre.service-public.gouv.fr (F39640).
 */
import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { declareBy, isPast, type ParisMoment } from "@/lib/admin/accidents";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { DomainError, NotFoundError } from "@/lib/errors";
import { departmentOf } from "@/lib/forecast/calendar";
import { writeAudit } from "@/lib/services/core/audit";
import { settleNotifications } from "@/lib/services/core/notification-center";
import { requireEstablishment } from "@/lib/services/core/scope";

const L = schema.absenceRequests,
  E = schema.employees,
  T = schema.establishments;

/** Passé dix jours, le rappel se tait même sans réponse : le délai est dépassé depuis longtemps. */
const REMIND_DAYS = 10;
/** Un arrêt repris d'un ancien logiciel n'est pas un accident qui vient d'arriver. */
const RECENT_DAYS = 30;
/** Au-delà, un nouvel arrêt vient sans doute d'un autre accident. */
const LINK_DAYS = 90;

/** Déjà accepté, ou déclaré par le salarié et pas encore lu : dans les deux cas l'employeur est informé. */
const KNOWN = ["acceptee", "en_attente"];
const KINDS = ["accident_travail", "accident_trajet"] as const;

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
}

/**
 * Arrêts pour accident (travail ou trajet) notés ces derniers jours, sans la personne, le plus pressé d'abord. « Déclaré » se
 * lit dans le journal : le dernier geste l'emporte. L'appelant vérifie les droits.
 */
export async function stopsToDeclare(
  organizationId: string,
  establishmentId: string,
  now: Date,
  today: string,
  dbx: DB,
): Promise<StopToDeclare[]> {
  const rows = await dbx
    .select({
      id: L.id,
      on: sql<string>`${L.startDate}::text`,
      notedAt: L.createdAt,
      postalCode: T.postalCode,
      last: sql<
        string | null
      >`(select g.action from audit_log g where g.organization_id = ${L.organizationId} and g.entity_type = 'absence_request' and g.entity_id = ${L.id}::text and g.action in ('accident.declare', 'accident.undeclare') order by g.created_at desc, g.id desc limit 1)`,
    })
    .from(L)
    .innerJoin(E, eq(E.id, L.employeeId))
    .innerJoin(T, eq(T.id, E.establishmentId))
    .where(
      and(
        eq(L.organizationId, organizationId),
        eq(E.establishmentId, establishmentId),
        inArray(L.kind, [...KINDS]),
        inArray(L.status, KNOWN),
        gte(L.createdAt, new Date(now.getTime() - REMIND_DAYS * 86_400_000)),
        gte(L.startDate, sql`${today}::date - ${RECENT_DAYS}::int`),
        lte(L.startDate, today),
        // La prolongation d'un arrêt ne se déclare pas une seconde fois.
        sql`not exists (select 1 from absence_requests p where p.employee_id = ${L.employeeId} and p.id <> ${L.id} and p.kind = ${L.kind} and p.status in ('acceptee', 'en_attente') and p.start_date < ${L.startDate} and p.end_date >= ${L.startDate} - 4)`,
      ),
    )
    .orderBy(asc(L.createdAt), asc(L.id));
  return rows.map((r) => {
    const by = declareBy(r.notedAt, departmentOf(r.postalCode));
    return { id: r.id, on: r.on, by, late: isPast(by, now), declared: r.last === "accident.declare" };
  });
}

/** « C'est déclaré » (ou l'inverse, après une erreur) : ALTAIR garde qui l'a dit et quand, sans le nom du blessé. */
export async function markDeclared(
  ctx: AccessContext,
  id: string,
  declared: boolean,
  now: Date,
  today: string,
  dbx: DB,
): Promise<void> {
  assertPermission(ctx, "compliance.manage");
  const gone = new NotFoundError("Arrêt introuvable : rechargez la page.");
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw gone;
  const [row] = await dbx
    .select({ establishmentId: E.establishmentId, name: T.name })
    .from(L)
    .innerJoin(E, eq(E.id, L.employeeId))
    .innerJoin(T, eq(T.id, E.establishmentId))
    .where(and(eq(L.id, id), eq(L.organizationId, ctx.organizationId), inArray(L.kind, [...KINDS])));
  if (!row) throw gone;
  await requireEstablishment(ctx, row.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`declare:${id}`}, 0))`);
    const list = await stopsToDeclare(ctx.organizationId, row.establishmentId, now, today, tx as unknown as DB);
    const mine = list.find((s) => s.id === id);
    if (!mine) throw gone;
    if (mine.declared === declared)
      throw new DomainError(declared ? "Cet accident est déjà noté comme déclaré." : "Le rappel est déjà actif.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: declared ? "accident.declare" : "accident.undeclare",
      entityType: "absence_request",
      entityId: id,
      after: { declared },
    });
    if (declared && !list.some((s) => s.id !== id && !s.declared))
      await settleNotifications(tx, ctx.organizationId, {
        kinds: ["securite_a_jour"],
        title: declareTitle(row.name),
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
  const stops = await dbx
    .select({ employeeId: L.employeeId, on: L.startDate })
    .from(L)
    .where(
      and(
        eq(L.organizationId, organizationId),
        eq(L.kind, "accident_travail"),
        inArray(L.status, KNOWN),
        inArray(L.employeeId, [...new Set(live.map((a) => a.employeeId!))]),
      ),
    )
    .orderBy(asc(L.startDate));
  const limit = (on: string) =>
    new Date(Date.parse(`${on}T00:00:00Z`) + LINK_DAYS * 86_400_000).toISOString().slice(0, 10);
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

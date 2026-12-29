/**
 * Arrivées et longues absences vues par la sécurité (audit 360°, chantier 06, tours 208 à 210) : formation à la sécurité de
 * l'embauche, équipement déjà remis au reste de l'équipe, secouristes tous absents. L'appelant a vérifié les droits ; les
 * motifs d'absence ne sont jamais lus ici, ils touchent parfois à la santé.
 */
import { and, asc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { employeeTransfers } from "@/lib/services/team/employee-homes";
import { addDays } from "@/lib/team/planning";
import { currentFirstAiderIds, departedEmployees, lastTrainings } from "./administratif-formations";
import { returnedGear } from "./administratif-rendus";

const E = schema.employees,
  C = schema.employeeContracts,
  R = schema.registerEntries,
  P = schema.planningAbsences,
  S = schema.shifts;

/** Une arrivée se suit pendant deux mois ; au-delà, le restaurant a choisi. */
const ARRIVAL_DAYS = 60;
/** Fenêtre regardée au planning, et jours d'absence à partir desquels la personne n'est pas là de toute la période. */
const AWAY_WINDOW = 14;
const AWAY_DAYS = 10;

export interface Arrival {
  id: string;
  name: string;
  /** Premier jour du premier contrat connu, ou premier jour ici après une mutation. */
  on: string;
  /** Vient d'un autre restaurant du compte. */
  moved: boolean;
}
export interface Arrivals {
  /** Aucune formation à la sécurité notée (Code du travail, L4141-2). */
  untrained: Arrival[];
  /** Le restaurant tient déjà ses formations dans ALTAIR : l'oubli se rappelle aussi à l'accueil. */
  trainingsKept: boolean;
  /** Rien reçu alors que la moitié au moins de son équipe, et deux personnes au minimum, est équipée. */
  unequipped: Arrival[];
}

export async function safetyArrivals(
  organizationId: string,
  establishmentId: string,
  today: string,
  dbx: DB,
): Promise<Arrivals> {
  const none: Arrivals = { untrained: [], trainingsKept: false, unequipped: [] };
  const rows = await dbx
    .select({ id: E.id, first: E.firstName, last: E.lastName, team: E.team, start: C.startDate })
    .from(E)
    .leftJoin(C, eq(C.employeeId, E.id))
    .where(and(eq(E.organizationId, organizationId), eq(E.establishmentId, establishmentId), isNull(E.archivedAt)))
    .orderBy(asc(C.startDate), asc(E.lastName), asc(E.id));
  const left = await departedEmployees(
    organizationId,
    rows.map((r) => r.id),
    today,
    dbx,
  );
  // Triées par date : la première ligne d'une personne porte son premier contrat. Un CDD renouvelé n'est pas une arrivée.
  const seen = new Set<string>();
  // Muté ici : les issues et les machines ne sont pas les mêmes (C06-413). Revenu dans son premier restaurant, il les connaît.
  const transfers = await employeeTransfers(organizationId, dbx);
  const moved = new Map(
    transfers
      .filter((t) => t.to === establishmentId)
      .filter((t) => !transfers.some((o) => o.employeeId === t.employeeId && o.from === establishmentId))
      .map((t) => [t.employeeId, t.date] as const),
  );
  const team = rows
    .filter((r) => !left.has(r.id) && !seen.has(r.id) && seen.add(r.id))
    .map((r) => {
      const on = moved.get(r.id);
      return on && (!r.start || on > r.start) ? { ...r, start: on, moved: true } : { ...r, moved: false };
    });
  const recent = team.filter((r) => r.start && r.start <= today && r.start >= addDays(today, -ARRIVAL_DAYS));
  if (!recent.length) return none;
  const [trained, gear] = await Promise.all([
    lastTrainings(organizationId, establishmentId, dbx),
    dbx
      .select({ id: R.id, employeeId: R.employeeId })
      .from(R)
      .where(
        and(
          eq(R.organizationId, organizationId),
          eq(R.kind, "epi"),
          isNull(R.cancelledAt),
          inArray(
            R.employeeId,
            team.map((r) => r.id),
          ),
        ),
      ),
  ]);
  const back = await returnedGear(
    organizationId,
    gear.map((g) => g.id),
    dbx,
  );
  const equipped = new Set(gear.filter((g) => !back.has(g.id)).map((g) => g.employeeId));
  const card = (r: (typeof team)[number]): Arrival => ({
    id: r.id,
    name: `${r.first} ${r.last}`,
    on: r.start!,
    moved: r.moved,
  });
  return {
    untrained: recent.filter((r) => (trained.get(r.id) ?? "") < (r.moved ? r.start! : "0")).map(card),
    trainingsKept: trained.size > 0,
    unequipped: recent
      .filter((r) => {
        if (equipped.has(r.id)) return false;
        const others = team.filter((o) => o.team === r.team && !recent.includes(o));
        const have = others.filter((o) => equipped.has(o.id)).length;
        return have >= 2 && have * 2 >= others.length;
      })
      .map(card),
  };
}

/**
 * Tous les secouristes à jour sont absents du planning pour les deux semaines à venir (C06-409). Le registre et l'affiche les
 * comptent toujours. Un seul créneau prévu un jour sans absence suffit à ne rien dire.
 */
export async function firstAidersAway(organizationId: string, establishmentId: string, today: string, dbx: DB) {
  const ids = await currentFirstAiderIds(organizationId, establishmentId, today, dbx);
  if (!ids.length) return false;
  const until = addDays(today, AWAY_WINDOW - 1);
  const [away, planned] = await Promise.all([
    dbx
      .select({ id: P.employeeId, date: P.date })
      .from(P)
      .where(
        and(
          eq(P.organizationId, organizationId),
          inArray(P.employeeId, ids),
          eq(P.part, "journee"),
          gte(P.date, today),
          lte(P.date, until),
        ),
      ),
    dbx
      .select({ id: S.employeeId, date: S.date })
      .from(S)
      .where(
        and(eq(S.organizationId, organizationId), inArray(S.employeeId, ids), gte(S.date, today), lte(S.date, until)),
      ),
  ]);
  return ids.every((id) => {
    const off = new Set(away.filter((a) => a.id === id).map((a) => a.date));
    // Un créneau resté sur un jour d'absence n'est pas une présence.
    return off.size >= AWAY_DAYS && !planned.some((s) => s.id === id && !off.has(s.date));
  });
}

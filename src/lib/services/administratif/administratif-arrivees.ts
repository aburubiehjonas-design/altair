/**
 * Arrivées, changements d'équipe et longues absences vus par la sécurité (audit 360°, chantier 06, tours 208 à 210, 219) : formation à la sécurité de
 * l'embauche, équipement déjà remis au reste de l'équipe, secouristes tous absents. L'appelant a vérifié les droits ; les
 * motifs d'absence ne sont jamais lus ici, ils touchent parfois à la santé.
 */
import { and, asc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { employeeTransfers } from "@/lib/services/team/employee-homes";
import { cleNom } from "@/lib/format/sans-accent";
import { HCR_POLES } from "@/lib/team/hr";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { currentFirstAiderIds, departedEmployees, lastTrainings } from "./administratif-formations";
import { returnedGear } from "./administratif-rendus";

const E = schema.employees,
  C = schema.employeeContracts,
  R = schema.registerEntries,
  P = schema.planningAbsences,
  S = schema.shifts,
  G = schema.auditLog;

/** Une arrivée se suit pendant deux mois ; au-delà, le restaurant a choisi. */
const ARRIVAL_DAYS = 60;
/** Équipe corrigée dans la semaine de l'arrivée : une erreur de saisie, pas un changement de poste. */
const SETTLED_DAYS = 7;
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
  /** Équipe quittée, si la personne a changé d'équipe dans ce restaurant. */
  from: string | null;
}
export interface Arrivals {
  /** Aucune formation à la sécurité notée (Code du travail, L4141-2). */
  untrained: Arrival[];
  /** Le restaurant tient déjà ses formations dans ALTAIR : l'oubli se rappelle aussi à l'accueil. */
  trainingsKept: boolean;
  /** Rien reçu alors que la moitié au moins de son équipe, et deux personnes au minimum, est équipée. */
  unequipped: Arrival[];
}

/**
 * Dernier changement d'équipe de chaque salarié depuis `since` (C06-419). De la salle à la cuisine, les risques changent et le
 * Code du travail demande la même formation que pour une embauche (L4141-2) ; seul un changement de restaurant était vu.
 */
export async function teamChanges(
  organizationId: string,
  people: readonly { id: string; team: string; start: string | null }[],
  since: string,
  dbx: DB,
) {
  const out = new Map<string, { on: string; from: string }>();
  if (!people.length) return out;
  const was = sql<string>`${G.before}->>'team'`,
    now = sql<string>`${G.after}->>'team'`;
  const rows = await dbx
    .select({ id: G.entityId, was, now, at: G.createdAt, action: G.action })
    .from(G)
    .where(
      and(
        eq(G.organizationId, organizationId),
        eq(G.entityType, "employee"),
        inArray(
          G.entityId,
          people.map((p) => p.id),
        ),
        inArray(G.action, ["employee.update", "employee.team_from_contract"]),
        gte(G.createdAt, new Date(`${since}T00:00:00Z`)),
        sql`${was} <> ${now}`,
      ),
    )
    .orderBy(asc(G.createdAt), asc(G.id));
  for (const p of people) {
    const mine = rows.filter((r) => r.id === p.id);
    // Parti en cuisine puis revenu en salle : l'équipe d'avant est celle du premier changement.
    const first = mine[0],
      last = mine.at(-1);
    if (!first || !last || cleNom(first.was) === cleNom(p.team)) continue;
    // Classement déduit du poste du contrat, depuis une équipe écrite librement : la personne n'a pas bougé.
    if (last.action === "employee.team_from_contract" && !(HCR_POLES as readonly string[]).includes(last.was)) continue;
    const on = todayParis(last.at);
    if (p.start && on < addDays(p.start, SETTLED_DAYS)) continue;
    // Plus personne dans l'ancienne équipe : elle a sans doute été renommée.
    if (!people.some((o) => o.id !== p.id && cleNom(o.team) === cleNom(first.was))) continue;
    out.set(p.id, { on, from: first.was });
  }
  return out;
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
  const present = rows.filter((r) => !left.has(r.id) && !seen.has(r.id) && seen.add(r.id));
  const changed = await teamChanges(organizationId, present, addDays(today, -ARRIVAL_DAYS), dbx);
  const team = present.map((r) => {
    const on = moved.get(r.id),
      change = changed.get(r.id);
    // Le plus récent des deux : sa formation d'avant ne parlait pas de ce poste.
    if (change && (!on || change.on > on)) return { ...r, start: change.on, moved: false, from: change.from };
    return on && (!r.start || on > r.start)
      ? { ...r, start: on, moved: true, from: null }
      : { ...r, moved: false, from: null };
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
    from: r.from,
  });
  return {
    untrained: recent.filter((r) => (trained.get(r.id) ?? "") < (r.moved || r.from ? r.start! : "0")).map(card),
    trainingsKept: trained.size > 0,
    unequipped: recent
      .filter((r) => {
        if (equipped.has(r.id)) return false;
        const others = team.filter((o) => cleNom(o.team) === cleNom(r.team) && !recent.includes(o));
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

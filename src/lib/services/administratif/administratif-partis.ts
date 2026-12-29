/**
 * Personnes parties mais encore citées dans la sécurité (audit 360°, chantier 06, tours 199 à 201) : consignes d'incendie,
 * actions de prévention, secouristes. Ces champs acceptent un nom ou un poste : seul un nom reconnu sans doute est signalé.
 * L'appelant a vérifié les droits.
 */
import { and, desc, eq, gte, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import { parAffichage } from "@/lib/cache/par-affichage";
import { schema, type DB } from "@/lib/db/pool";
import { cleNom } from "@/lib/format/sans-accent";
import { employeeTransfers } from "@/lib/services/team/employee-homes";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { currentFirstAiders, departedEmployees } from "./administratif-formations";

const E = schema.employees;

/**
 * Salariés mutés d'ici vers un autre restaurant du même compte, avec leur premier jour là-bas (C06-411, C06-412). Leur fiche
 * reste active : la sécurité d'ici les croyait toujours présents. Encore prévu ici au planning, un salarié n'est pas parti.
 */
export const movedAway = (organizationId: string, establishmentId: string, today: string, dbx: DB) =>
  // Demandé par trois rappels de la même page (C06-418).
  parAffichage(dbx, ["mutés d'ici", organizationId, establishmentId, today], () =>
    readMovedAway(organizationId, establishmentId, today, dbx),
  );

async function readMovedAway(organizationId: string, establishmentId: string, today: string, dbx: DB) {
  const S = schema.shifts;
  const out = new Map(
    (await employeeTransfers(organizationId, dbx))
      .filter((t) => t.from === establishmentId && t.date <= today)
      .map((t) => [t.employeeId, t.date] as const),
  );
  if (!out.size) return out;
  const ids = [...out.keys()];
  const [homes, planned] = await Promise.all([
    dbx
      .select({ id: E.id })
      .from(E)
      .where(and(eq(E.organizationId, organizationId), eq(E.establishmentId, establishmentId), inArray(E.id, ids))),
    dbx
      .selectDistinct({ id: S.employeeId })
      .from(S)
      .where(
        and(
          eq(S.organizationId, organizationId),
          eq(S.establishmentId, establishmentId),
          inArray(S.employeeId, ids),
          gte(S.date, today),
        ),
      ),
  ]);
  const still = new Set([...homes, ...planned].map((x) => x.id));
  return new Map([...out].filter(([id]) => !still.has(id)));
}

/** Pour chaque texte, la personne partie qu'il cite. Un homonyme encore dans l'équipe suffit à ne rien dire. */
export async function goneIn(
  organizationId: string,
  /** Restaurant où le texte est écrit : une personne mutée ailleurs n'y est plus. */
  establishmentId: string,
  texts: readonly (string | null | undefined)[],
  today: string,
  dbx: DB,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const wanted = [...new Set(texts.flatMap((t) => (t?.trim() ? [t] : [])))];
  if (!wanted.length) return out;
  const people = await parAffichage(dbx, ["noms des salariés", organizationId], async () =>
    dbx
      .select({ id: E.id, first: E.firstName, last: E.lastName, archivedAt: E.archivedAt })
      .from(E)
      .where(and(eq(E.organizationId, organizationId), isNull(E.anonymizedAt))),
  );
  const cited = (text: string, name: string) => !!name && ` ${cleNom(text)} `.includes(` ${cleNom(name)} `);
  const names = (p: (typeof people)[number]) => [`${p.first} ${p.last}`, `${p.last} ${p.first}`];
  const candidates = people.filter((p) =>
    wanted.some((t) => names(p).some((n) => cited(t, n)) || cleNom(t) === cleNom(p.first)),
  );
  if (!candidates.length) return out;
  const left = await departedEmployees(
    organizationId,
    people.filter((p) => !p.archivedAt).map((p) => p.id),
    today,
    dbx,
  );
  const moved = await movedAway(organizationId, establishmentId, today, dbx);
  const here = people.filter((p) => !p.archivedAt && !left.has(p.id) && !moved.has(p.id));
  for (const t of wanted) {
    const gone = candidates.find((p) => {
      if (here.includes(p)) return false;
      if (names(p).some((n) => cited(t, n))) return !here.some((h) => cleNom(names(h)[0]!) === cleNom(names(p)[0]!));
      // Prénom seul : personne d'autre ne doit le porter, ni parti ni présent.
      return people.filter((o) => cleNom(o.first) === cleNom(p.first)).length === 1 && cleNom(t) === cleNom(p.first);
    });
    if (gone) out.set(t, `${gone.first} ${gone.last}`);
  }
  return out;
}

/** Rôles des consignes d'incendie encore confiés à une personne partie (C06-399). */
export const FIRE_ROLES = [
  { key: "evacuation", label: "Dirige l'évacuation" },
  { key: "extincteurs", label: "Utilise les extincteurs" },
  { key: "alerte", label: "Appelle les pompiers" },
  { key: "handicap", label: "Aide aux personnes handicapées" },
] as const;
export async function fireLinesGone(organizationId: string, establishmentId: string, today: string, dbx: DB) {
  const P = schema.postingRecords;
  const [row] = await dbx
    .select({ values: P.values })
    .from(P)
    .where(and(eq(P.organizationId, organizationId), eq(P.establishmentId, establishmentId), eq(P.code, "incendie")));
  const gone = await goneIn(
    organizationId,
    establishmentId,
    FIRE_ROLES.map((r) => row?.values[r.key]),
    today,
    dbx,
  );
  return FIRE_ROLES.filter((r) => gone.has(row?.values[r.key] ?? "")).map((r) => r.label);
}

/** Actions de prévention encore ouvertes dont le responsable est parti (C06-400). */
export async function orphanActions(organizationId: string, establishmentId: string, today: string, dbx: DB) {
  const R = schema.duerpRisks;
  const U = schema.duerpUnits;
  const rows = await dbx
    .select({ id: R.id, action: R.plannedAction, owner: R.actionOwner })
    .from(R)
    .innerJoin(U, and(eq(U.id, R.unitId), isNull(U.archivedAt)))
    .where(
      and(
        eq(R.organizationId, organizationId),
        eq(R.establishmentId, establishmentId),
        isNull(R.archivedAt),
        or(isNull(R.actionStatus), ne(R.actionStatus, "faite")),
        isNotNull(R.plannedAction),
        isNotNull(R.actionOwner),
      ),
    )
    .orderBy(R.actionDue, R.createdAt, R.id);
  const gone = await goneIn(
    organizationId,
    establishmentId,
    rows.map((r) => r.owner),
    today,
    dbx,
  );
  return rows.flatMap((r) => (gone.has(r.owner!) ? [{ id: r.id, action: r.action!, owner: gone.get(r.owner!)! }] : []));
}

/** Le départ d'un secouriste ne se rappelle plus après trois mois : le restaurant a choisi. */
const AIDER_DAYS = 90;

/**
 * Dernier jour du dernier secouriste à jour, s'il n'en reste aucun (C06-401). Sa fiche est archivée la nuit suivant son départ :
 * la formation sortait des comptes sans que personne le sache. Une formation expirée a déjà son rappel de renouvellement.
 */
export async function lastAiderLeft(
  organizationId: string,
  establishmentId: string,
  today: string,
  dbx: DB,
): Promise<string | null> {
  const T = schema.employeeTrainings;
  const since = addDays(today, -AIDER_DAYS);
  const moved = await movedAway(organizationId, establishmentId, today, dbx);
  const rows = await dbx
    .select({ id: E.id, archivedAt: E.archivedAt, until: T.validUntil })
    .from(T)
    .innerJoin(E, eq(E.id, T.employeeId))
    .where(
      and(
        eq(T.organizationId, organizationId),
        or(eq(E.establishmentId, establishmentId), moved.size ? inArray(E.id, [...moved.keys()]) : undefined),
        eq(T.category, "sst"),
        eq(T.status, "realisee"),
        or(isNull(T.validUntil), gte(T.validUntil, since)),
      ),
    )
    .orderBy(desc(T.doneOn));
  if (!rows.length || (await currentFirstAiders(organizationId, establishmentId, today, dbx)).length) return null;
  const left = await departedEmployees(
    organizationId,
    rows.map((r) => r.id),
    today,
    dbx,
  );
  const days = rows.flatMap((r) => {
    const on = moved.get(r.id) ?? left.get(r.id) ?? (r.archivedAt ? todayParis(r.archivedAt) : null);
    return on && on >= since && (!r.until || r.until >= on) ? [on] : [];
  });
  // Encore dans l'équipe avec une formation expirée : c'est elle qui est à renouveler.
  if (rows.some((r) => !r.archivedAt && !left.has(r.id) && !moved.has(r.id))) return null;
  return days.sort().at(-1) ?? null;
}

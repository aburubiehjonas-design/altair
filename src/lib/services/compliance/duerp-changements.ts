/**
 * Travail changé depuis la dernière version du document unique (audit 360°, chantier 06, tours 202 à 204) : travaux notés au
 * registre, première personne d'une nouvelle équipe, machine à risque mise en service. Le document se met à jour lors d'un
 * aménagement important ou quand un nouveau risque est connu (art. R4121-2) ; seuls un accident et un déménagement le
 * demandaient. L'appelant a vérifié les droits.
 */
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { WORKS_TOPIC } from "@/lib/admin/registers";
import { schema, type DB } from "@/lib/db/pool";
import { cleNom, horsAlphabetLatin, sansAccent } from "@/lib/format/sans-accent";
import type { EquipmentKind } from "@/lib/haccp/rules";
import { allFor } from "@/lib/db/concurrency";
import { teamChanges } from "@/lib/services/administratif/administratif-arrivees";
import { employeeTransfers } from "@/lib/services/team/employee-homes";
import { todayParis } from "@/lib/web/scope";

export interface WorkChange {
  what: "travaux" | "equipe" | "machine";
  on: string;
  /** Nature des travaux, nom de l'équipe ou de la machine. */
  name: string;
}

/** Chaleur, vapeur, enfermement : ce qui apporte un risque à l'équipe. Un réfrigérateur de plus ne change rien. */
const RISKY: ReadonlySet<EquipmentKind> = new Set<EquipmentKind>([
  "friteuse",
  "four",
  "cuisson",
  "lave_vaisselle",
  "machine_cafe",
  "chambre_positive",
  "chambre_negative",
]);
/** Machines qui coupent ou entraînent la main, rangées dans « Autre ». */
const CUTS = /\b(trancheuses?|hachoirs?|cutters?|petrins?|laminoirs?|batteurs?|coupe[- ]legumes|scies?)\b/;
const machineKey = (e: { kind: string; name: string }): string | null =>
  RISKY.has(e.kind as EquipmentKind)
    ? e.kind
    : e.kind === "autre"
      ? (CUTS.exec(sansAccent(e.name))?.[1]?.replace(/s$/, "") ?? null)
      : null;

/**
 * L'unité de travail couvre cette équipe : « Cuisine et plonge » pour « Plonge », « Cuisine » pour « Cuisine du soir ». Un morceau
 * de mot ne suffit pas : « Barbecue » cachait l'équipe « Bar », et « Salle de pause » l'équipe « Salle » (C06-425).
 */
export function unitCovers(unit: string, team: string): boolean {
  const words = (v: string) => cleNom(v).replace(/(\p{L}{3,})[sx](?= |$)/gu, "$1");
  const t = words(team),
    u = words(unit).replace(/\b(?:salle|local|coin) (?:de |du |d )?(?:pause|repo|repa|bain|personnel|eau)\b/g, " ");
  if (!t) return true;
  // Le chinois ou le japonais n'écrit pas d'espace entre les mots.
  if (horsAlphabetLatin(t)) return u.includes(t);
  // « Plonge » et « Plongeur » : le début d'un mot suffit s'il est assez long pour ne pas se confondre.
  return (
    ` ${u}${t.length < 5 ? " " : ""}`.includes(` ${t}${t.length < 5 ? " " : ""}`) ||
    (!!u.trim() && `${t} `.startsWith(`${u.trim()} `))
  );
}

const frDay = (d: string) => d.split("-").reverse().join("/");

/** Une phrase par changement, la même sur la page, à l'accueil et dans le dossier du contrôleur. */
export const workChangeText = (c: WorkChange): string =>
  c.what === "travaux"
    ? `travaux du ${frDay(c.on)} : ${c.name}`
    : c.what === "equipe"
      ? `nouvelle équipe « ${c.name} » depuis le ${frDay(c.on)}, sans unité de travail`
      : `${c.name}, en service depuis le ${frDay(c.on)}`;

/** Du plus important au moins important ; vide quand rien n'a changé. */
export async function workChangesSince(
  organizationId: string,
  establishmentId: string,
  published: Date,
  today: string,
  dbx: DB,
): Promise<WorkChange[]> {
  const since = todayParis(published);
  const R = schema.registerEntries,
    Q = schema.equipment,
    E = schema.employees,
    C = schema.employeeContracts,
    U = schema.duerpUnits;
  const [works, machines, people, units] = await allFor(dbx, [
    () =>
      dbx
        .select({ on: R.performedOn, name: R.title })
        .from(R)
        .where(
          and(
            eq(R.organizationId, organizationId),
            eq(R.establishmentId, establishmentId),
            eq(R.kind, "controle"),
            eq(R.topic, WORKS_TOPIC),
            isNull(R.cancelledAt),
            lte(R.performedOn, today),
            // Le jour même : seulement s'ils ont été notés après la version.
            or(gt(R.performedOn, since), and(eq(R.performedOn, since), gt(R.createdAt, published))),
          ),
        )
        .orderBy(desc(R.performedOn), desc(R.createdAt))
        .limit(1),
    () =>
      dbx
        .select({ name: Q.name, kind: Q.kind, installedOn: Q.installedOn, archivedAt: Q.archivedAt })
        .from(Q)
        .where(and(eq(Q.organizationId, organizationId), eq(Q.establishmentId, establishmentId)))
        .orderBy(asc(Q.createdAt), asc(Q.id)),
    // Premier jour de chaque équipe : sans contrat noté, on ne sait pas depuis quand la personne est là.
    () =>
      dbx
        .select({
          id: E.id,
          team: E.team,
          gone: sql<boolean>`${E.archivedAt} is not null`,
          start: sql<string | null>`min(${C.startDate})::text`,
        })
        .from(E)
        .leftJoin(C, and(eq(C.employeeId, E.id), eq(C.organizationId, organizationId)))
        .where(and(eq(E.organizationId, organizationId), eq(E.establishmentId, establishmentId), isNotNull(E.team)))
        .groupBy(E.id),
    () =>
      dbx
        .select({ name: U.name })
        .from(U)
        .where(and(eq(U.organizationId, organizationId), eq(U.establishmentId, establishmentId), isNull(U.archivedAt))),
  ]);
  const out: WorkChange[] = works.map((w) => ({ what: "travaux", on: w.on, name: w.name }));
  const team = await newTeam(
    organizationId,
    establishmentId,
    people.filter((p) => p.team.trim() && !units.some((u) => unitCovers(u.name, p.team))),
    people,
    since,
    today,
    dbx,
  );
  if (team) out.push({ what: "equipe", ...team });
  // Sans date de mise en service, une machine saisie aujourd'hui peut être là depuis dix ans : elle ne demande rien.
  const known = new Set(
    machines.filter((m) => !m.installedOn || m.installedOn <= since).flatMap((m) => machineKey(m) ?? []),
  );
  const machine = machines
    .filter((m) => !m.archivedAt && m.installedOn && m.installedOn > since && m.installedOn <= today)
    .filter((m) => machineKey(m) && !known.has(machineKey(m)!))
    .sort((a, b) => b.installedOn!.localeCompare(a.installedOn!))[0];
  if (machine) out.push({ what: "machine", on: machine.installedOn!, name: machine.name });
  return out;
}

type Person = { id: string; team: string; gone: boolean; start: string | null };

/**
 * Équipe la plus récente dont personne ne faisait partie avant la version. Ouverte avec quelqu'un de la maison, ou venu d'un
 * autre restaurant du compte, elle passait pour ancienne : seul le premier contrat comptait (C06-426).
 */
async function newTeam(
  organizationId: string,
  establishmentId: string,
  /** Personnes dont l'équipe n'a pas d'unité de travail. */
  uncovered: readonly Person[],
  everyone: readonly Person[],
  since: string,
  today: string,
  dbx: DB,
): Promise<{ on: string; name: string } | null> {
  if (!uncovered.length) return null;
  const present = everyone.filter((p) => !p.gone);
  const changes = await teamChanges(organizationId, present, since, dbx);
  const transfers = await employeeTransfers(organizationId, dbx);
  const E = schema.employees;
  const left = transfers.filter((t) => t.from === establishmentId && t.date > since).map((t) => t.employeeId);
  // Équipes qui existaient déjà : quittées depuis pour une autre équipe, ou pour un autre restaurant.
  const old = new Set([...changes.values()].map((c) => cleNom(c.from)));
  if (left.length)
    for (const p of await dbx
      .select({ team: E.team })
      .from(E)
      .where(and(eq(E.organizationId, organizationId), inArray(E.id, left))))
      old.add(cleNom(p.team));
  const first = new Map<string, { on: string; name: string }>();
  for (const p of uncovered) {
    const key = cleNom(p.team);
    const arrived = transfers.filter((t) => t.employeeId === p.id && t.to === establishmentId).at(-1)?.date;
    // Le dernier des trois : premier contrat, arrivée d'un autre restaurant, changement d'équipe. Inconnu : on ne dit rien.
    const on = [p.start, arrived, changes.get(p.id)?.on]
      .flatMap((d) => d ?? [])
      .sort()
      .at(-1);
    if (!on) old.add(key);
    else if (on < (first.get(key)?.on ?? "9999")) first.set(key, { on, name: p.team });
  }
  return (
    [...first]
      .filter(([key, t]) => !old.has(key) && t.on > since && t.on <= today)
      .map(([, t]) => t)
      .sort((a, b) => b.on.localeCompare(a.on))[0] ?? null
  );
}

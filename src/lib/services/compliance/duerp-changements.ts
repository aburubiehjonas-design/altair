/**
 * Travail changé depuis la dernière version du document unique (audit 360°, chantier 06, tours 202 à 204) : travaux notés au
 * registre, première personne d'une nouvelle équipe, machine à risque mise en service. Le document se met à jour lors d'un
 * aménagement important ou quand un nouveau risque est connu (art. R4121-2) ; seuls un accident et un déménagement le
 * demandaient. L'appelant a vérifié les droits.
 */
import { and, asc, desc, eq, gt, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { WORKS_TOPIC } from "@/lib/admin/registers";
import { schema, type DB } from "@/lib/db/pool";
import { cleNom, sansAccent } from "@/lib/format/sans-accent";
import type { EquipmentKind } from "@/lib/haccp/rules";
import { allFor } from "@/lib/db/concurrency";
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
          team: E.team,
          first: sql<string | null>`min(${C.startDate})::text`,
          unknown: sql<boolean>`bool_or(${C.id} is null)`,
        })
        .from(E)
        .leftJoin(C, and(eq(C.employeeId, E.id), eq(C.organizationId, organizationId)))
        .where(and(eq(E.organizationId, organizationId), eq(E.establishmentId, establishmentId), isNotNull(E.team)))
        .groupBy(E.team),
    () =>
      dbx
        .select({ name: U.name })
        .from(U)
        .where(and(eq(U.organizationId, organizationId), eq(U.establishmentId, establishmentId), isNull(U.archivedAt))),
  ]);
  const out: WorkChange[] = works.map((w) => ({ what: "travaux", on: w.on, name: w.name }));
  const covered = units.map((u) => cleNom(u.name));
  const team = people
    .filter((p) => p.team.trim() && !p.unknown && p.first && p.first > since && p.first <= today)
    .filter((p) => !covered.some((u) => u.includes(cleNom(p.team))))
    .sort((a, b) => b.first!.localeCompare(a.first!))[0];
  if (team) out.push({ what: "equipe", on: team.first!, name: team.team });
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

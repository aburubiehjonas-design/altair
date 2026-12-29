/**
 * Vie des moyens de secours (audit 360°, chantier 06, tours 205 à 207) : trousse et défibrillateur sans date suivante,
 * extincteur de plus de dix ans, trousse entamée après un accident. L'appelant a vérifié les droits.
 */
import { and, asc, eq, gte, inArray, isNull, lte, max } from "drizzle-orm";
import { oldExtinguisher, topicsOfDevices } from "@/lib/admin/safety";
import { schema, type DB } from "@/lib/db/pool";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";

const D = schema.safetyDevices,
  R = schema.registerEntries,
  A = schema.accidentRecords;
/** Contrôles sans périodicité connue : ALTAIR les rappelle au bout d'un an quand aucune date n'a été notée. */
const UNDATED = ["trousse_secours", "defibrillateur"] as const;
const YEAR = 365;
/** Après un accident, la trousse se regarde dans le mois. */
const AFTER_DAYS = 30;

export interface RescueCare {
  /** Trousse ou défibrillateur : dernier contrôle connu, ou null s'il n'y en a aucun. */
  undated: { topic: (typeof UNDATED)[number]; last: string | null }[];
  extinguishers: { location: string; installedOn: string }[];
  /** Jour du dernier accident bénin noté depuis le dernier contrôle de la trousse. */
  used: string | null;
}

export async function rescueCare(
  organizationId: string,
  establishmentId: string,
  today: string,
  dbx: DB,
): Promise<RescueCare> {
  const devices = await dbx
    .select({
      kind: D.kind,
      location: D.location,
      detail: D.detail,
      installedOn: D.installedOn,
      createdAt: D.createdAt,
    })
    .from(D)
    .where(and(eq(D.organizationId, organizationId), eq(D.establishmentId, establishmentId), isNull(D.archivedAt)))
    .orderBy(asc(D.installedOn), asc(D.location), asc(D.id));
  const extinguishers = devices.flatMap((d) =>
    oldExtinguisher(d, today) ? [{ location: d.location, installedOn: d.installedOn! }] : [],
  );
  const topics = UNDATED.filter((t) => topicsOfDevices(devices.map((d) => d.kind)).includes(t));
  if (!topics.length) return { undated: [], extinguishers, used: null };
  const [entries, [accident]] = await Promise.all([
    dbx
      .select({ topic: R.topic, on: R.performedOn, next: R.nextDueOn })
      .from(R)
      .where(
        and(
          eq(R.organizationId, organizationId),
          eq(R.establishmentId, establishmentId),
          eq(R.kind, "controle"),
          inArray(R.topic, [...topics]),
          isNull(R.cancelledAt),
        ),
      )
      .orderBy(asc(R.performedOn), asc(R.createdAt)),
    dbx
      .select({ on: max(A.occurredOn) })
      .from(A)
      .where(
        and(
          eq(A.organizationId, organizationId),
          eq(A.establishmentId, establishmentId),
          isNull(A.cancelledAt),
          gte(A.occurredOn, addDays(today, -AFTER_DAYS)),
          lte(A.occurredOn, today),
        ),
      ),
  ]);
  const last = (topic: string) => entries.findLast((e) => e.topic === topic);
  const undated = topics.flatMap((topic) => {
    const e = last(topic);
    if (e?.next) return [];
    // Jamais contrôlé : on compte depuis le plus ancien, à son installation ou à défaut à sa saisie.
    const since =
      e?.on ??
      devices
        .filter((d) => topicsOfDevices([d.kind]).includes(topic))
        .map((d) => d.installedOn ?? todayParis(d.createdAt))
        .sort()[0]!;
    return since < addDays(today, -YEAR) ? [{ topic, last: e?.on ?? null }] : [];
  });
  const kit = topics.includes("trousse_secours") ? (last("trousse_secours")?.on ?? "") : null;
  return { undated, extinguishers, used: kit !== null && accident?.on && accident.on > kit ? accident.on : null };
}

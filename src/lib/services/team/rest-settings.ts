/**
 * Heures supplémentaires converties en repos : réglage de chaque restaurant, mois par mois (audit 360°, C02-098, C02-099).
 * `leave_settings` ne garde que le réglage du jour. Appliqué à tout le passé, le cocher créditait en repos des heures déjà payées,
 * le décocher effaçait un repos déjà acquis. Les changements sont relus dans le journal (`leave.settings`) : chacun vaut à partir du
 * mois où il est fait, comme dans l'export de paie.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { jourParis } from "@/lib/format/date-heure";
import { mondayOf } from "@/lib/team/planning";

interface RestChange {
  /** Mois (AAAA-MM) à partir duquel le réglage vaut. */
  month: string;
  before: boolean;
  after: boolean;
}

/** Réglage en vigueur un mois donné, d'après ses changements dans l'ordre où ils ont été faits. */
export function restOnMonth(changes: readonly RestChange[], month: string, current: boolean): boolean {
  if (!changes.length) return current;
  return changes.findLast((c) => c.month <= month)?.after ?? changes[0]!.before;
}

export interface RestRules {
  /** Les heures supplémentaires d'une semaine (son lundi) vont-elles au repos compensateur dans ce restaurant ? */
  creditsRest: (establishmentId: string, monday: string) => boolean;
  /** Ce restaurant a-t-il converti des heures en repos, un mois ou un autre ? */
  everRest: (establishmentId: string) => boolean;
  /** Réglage d'un mois de paie. */
  restOn: (establishmentId: string, month: string) => boolean;
}

/** Réglages de tous les restaurants de l'organisation. L'appelant a vérifié les droits. */
export async function restRules(organizationId: string, dbx: DB): Promise<RestRules> {
  const A = schema.auditLog,
    L = schema.leaveSettings,
    E = schema.establishments;
  const [log, settings, places] = await Promise.all([
    dbx
      .select({ action: A.action, entityId: A.entityId, before: A.before, after: A.after, at: A.createdAt })
      .from(A)
      .where(and(eq(A.organizationId, organizationId), inArray(A.action, ["leave.settings", "hour_bank.enable"])))
      .orderBy(asc(A.chainSeq)),
    dbx.select({ id: L.establishmentId, on: L.overtimeAsRest }).from(L).where(eq(L.organizationId, organizationId)),
    dbx.select({ id: E.id, hourBank: E.hourBank }).from(E).where(eq(E.organizationId, organizationId)),
  ]);
  const changes = new Map<string, RestChange[]>();
  const bankFrom = new Map<string, string>();
  for (const l of log) {
    const id = l.entityId ?? "";
    if (l.action === "hour_bank.enable") {
      // La bande d'heures compte toute son année : celle du jour où elle est activée.
      bankFrom.set(id, mondayOf(jourParis(l.at)).slice(0, 4));
      continue;
    }
    const after = l.after as { overtimeAsRest?: boolean; month?: string } | null;
    const before = l.before as { overtimeAsRest?: boolean } | null;
    changes.set(id, [
      ...(changes.get(id) ?? []),
      {
        month: after?.month ?? jourParis(l.at).slice(0, 7),
        before: before?.overtimeAsRest ?? false,
        after: after?.overtimeAsRest ?? false,
      },
    ]);
  }
  const current = new Map(settings.map((s) => [s.id, s.on]));
  const bank = new Map(places.filter((p) => p.hourBank).map((p) => [p.id, bankFrom.get(p.id) ?? ""]));
  const restOn = (id: string, month: string) => restOnMonth(changes.get(id) ?? [], month, current.get(id) ?? false);
  return {
    restOn,
    everRest: (id) => (current.get(id) ?? false) || (changes.get(id) ?? []).some((c) => c.before || c.after),
    creditsRest: (id, monday) => {
      const from = bank.get(id);
      // Bande d'heures : l'écart de la semaine y est déjà compté, il ne donne pas aussi du repos.
      if (from !== undefined && monday.slice(0, 4) >= from) return false;
      return restOn(id, monday.slice(0, 7));
    },
  };
}

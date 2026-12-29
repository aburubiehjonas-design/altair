/**
 * Heures supplémentaires converties en repos : réglage de chaque restaurant, mois par mois (audit 360°, C02-098, C02-099).
 * `leave_settings` ne garde que le réglage du jour. Appliqué à tout le passé, le cocher créditait en repos des heures déjà payées,
 * le décocher effaçait un repos déjà acquis. Les changements sont relus dans le journal (`leave.settings`) : chacun vaut à partir du
 * mois où il est fait, comme dans l'export de paie.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { jourParis } from "@/lib/format/date-heure";
import type { LeaveUnit } from "@/lib/team/leave";
import { hourBankYear, hourBankYearStart } from "@/lib/services/team/hour-bank";

interface MonthChange<T> {
  /** Mois (AAAA-MM) à partir duquel le réglage vaut. */
  month: string;
  before: T;
  after: T;
}

/** Réglage en vigueur un mois donné, d'après ses changements dans l'ordre où ils ont été faits. */
export function valeurDuMois<T>(changes: readonly MonthChange<T>[], month: string, current: T): T {
  if (!changes.length) return current;
  return changes.findLast((c) => c.month <= month)?.after ?? changes[0]!.before;
}

interface BankChange {
  /** Jour où la bande d'heures a été activée ou coupée. */
  date: string;
  before: boolean;
  after: boolean;
}

/**
 * Les heures d'une année sont-elles dans la bande d'heures ? Elle compte toute l'année en cours dès qu'elle est activée, et
 * plus rien dès qu'elle est coupée. Une année finie garde l'état de sa dernière semaine : son solde a été réglé ou reporté,
 * la couper ou la réactiver ensuite n'y change rien (C02-112).
 */
export function bankCoversYear(changes: readonly BankChange[], year: number, today: string, current: boolean): boolean {
  const next = hourBankYearStart(year + 1);
  if (today < next || !changes.length) return current;
  return changes.findLast((c) => c.date < next)?.after ?? changes[0]!.before;
}

const unite = (v: string | null | undefined): LeaveUnit => (v === "ouvres" ? "ouvres" : "ouvrables");

export interface RestRules {
  /** Les heures supplémentaires d'une semaine (son lundi) vont-elles au repos compensateur dans ce restaurant ? */
  creditsRest: (establishmentId: string, monday: string) => boolean;
  /** Ce restaurant a-t-il converti des heures en repos, un mois ou un autre ? */
  everRest: (establishmentId: string) => boolean;
  /** Réglage d'un mois de paie. */
  restOn: (establishmentId: string, month: string) => boolean;
  /** Jours ouvrables ou ouvrés, pour les congés d'un mois de paie : changer d'unité ne recompte pas un mois déjà payé (C07-270). */
  cpUnitOn: (establishmentId: string, month: string) => LeaveUnit;
  /** La semaine (son lundi) est-elle payée avec la bande d'heures ? Une année finie garde son réglage (C07-269). */
  bankOn: (establishmentId: string, monday: string) => boolean;
}

/** Réglages de tous les restaurants de l'organisation. L'appelant a vérifié les droits. */
export async function restRules(
  organizationId: string,
  dbx: DB,
  today: string = jourParis(new Date()),
): Promise<RestRules> {
  const A = schema.auditLog,
    L = schema.leaveSettings,
    E = schema.establishments;
  const [log, settings, places] = await Promise.all([
    dbx
      .select({ action: A.action, entityId: A.entityId, before: A.before, after: A.after, at: A.createdAt })
      .from(A)
      .where(
        and(
          eq(A.organizationId, organizationId),
          inArray(A.action, ["leave.settings", "hour_bank.enable", "hour_bank.disable"]),
        ),
      )
      .orderBy(asc(A.chainSeq)),
    dbx
      .select({ id: L.establishmentId, on: L.overtimeAsRest, unit: L.cpUnit })
      .from(L)
      .where(eq(L.organizationId, organizationId)),
    dbx.select({ id: E.id, hourBank: E.hourBank }).from(E).where(eq(E.organizationId, organizationId)),
  ]);
  const changes = new Map<string, MonthChange<boolean>[]>();
  const unitChanges = new Map<string, MonthChange<LeaveUnit>[]>();
  const bankChanges = new Map<string, BankChange[]>();
  for (const l of log) {
    const id = l.entityId ?? "";
    if (l.action.startsWith("hour_bank.")) {
      const was = l.before as { hourBank?: boolean } | null,
        now = l.after as { date?: string } | null;
      const on = l.action === "hour_bank.enable";
      bankChanges.set(id, [
        ...(bankChanges.get(id) ?? []),
        { date: now?.date ?? jourParis(l.at), before: was?.hourBank ?? !on, after: on },
      ]);
      continue;
    }
    const after = l.after as { overtimeAsRest?: boolean; cpUnit?: string; month?: string } | null;
    const before = l.before as { overtimeAsRest?: boolean; cpUnit?: string } | null;
    const month = after?.month ?? jourParis(l.at).slice(0, 7);
    changes.set(id, [
      ...(changes.get(id) ?? []),
      {
        month,
        before: before?.overtimeAsRest ?? false,
        after: after?.overtimeAsRest ?? false,
      },
    ]);
    unitChanges.set(id, [
      ...(unitChanges.get(id) ?? []),
      { month, before: unite(before?.cpUnit), after: unite(after?.cpUnit) },
    ]);
  }
  const current = new Map(settings.map((s) => [s.id, s.on]));
  const units = new Map(settings.map((s) => [s.id, unite(s.unit)]));
  const bankNow = new Set(places.filter((p) => p.hourBank).map((p) => p.id));
  const restOn = (id: string, month: string) => valeurDuMois(changes.get(id) ?? [], month, current.get(id) ?? false);
  const bankOn = (id: string, monday: string) =>
    bankCoversYear(bankChanges.get(id) ?? [], hourBankYear(monday), today, bankNow.has(id));
  return {
    restOn,
    cpUnitOn: (id, month) => valeurDuMois(unitChanges.get(id) ?? [], month, units.get(id) ?? "ouvrables"),
    bankOn,
    everRest: (id) => (current.get(id) ?? false) || (changes.get(id) ?? []).some((c) => c.before || c.after),
    creditsRest: (id, monday) => {
      // Bande d'heures : l'écart de la semaine y est déjà compté, il ne donne pas aussi du repos.
      if (bankOn(id, monday)) return false;
      return restOn(id, monday.slice(0, 7));
    },
  };
}

"use server";
import { deMois } from "@/lib/home/dates";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { DomainError } from "@/lib/errors";
import { PermissionDeniedError, type Permission } from "@/lib/auth/permissions";
import {
  HourBankError,
  addHourBankCorrection,
  deleteHourBankAdjustment,
  reportHourBank,
} from "@/lib/services/team/hour-bank";
import { PayrollDeductionError, decideAdvance, markAdvancePaid } from "@/lib/services/team/payroll-deductions";
import { MonthCloseError, closeMonth } from "@/lib/services/finance/month-close";
import { RhLockError, lockRhMonth, unlockRhMonth } from "@/lib/services/team/rh-lock";
import { EmargementError, validateMatching } from "@/lib/services/team/emargement";
import { monthLabel } from "@/lib/team/month-close";
import { parseSignedHours } from "@/lib/team/rh";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
async function run(
  permission: Permission,
  fn: (ctx: Awaited<ReturnType<typeof requirePage>>["ctx"]) => Promise<string>,
  paths: string[],
): Promise<FormState> {
  const s = await requirePage(permission);
  let message: string;
  try {
    message = await fn(s.ctx);
  } catch (e) {
    // Changé entre-temps par quelqu'un d'autre : la page montre l'état d'aujourd'hui à côté du refus.
    if (e instanceof DomainError && e.code === "conflit") for (const p of paths) revalidatePath(p);
    if (e instanceof ZodError)
      return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
    if (
      e instanceof HourBankError ||
      e instanceof PayrollDeductionError ||
      e instanceof MonthCloseError ||
      e instanceof RhLockError ||
      e instanceof EmargementError ||
      e instanceof PermissionDeniedError
    )
      return { status: "error", message: e.message };
    console.error("[rh]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
  for (const p of paths) revalidatePath(p);
  return { status: "success", message };
}
const hours = (raw: string) => {
  const m = parseSignedHours(raw);
  if (m === null) throw new HourBankError("Heures illisibles : écrivez par exemple +3, -6 ou 1h30.");
  return m;
};
const BANK = ["/rh", "/rh/bande-heures", "/planning", "/planning/bande-heures"];

/** Corriger la bande d'heures : ajouter (+) ou retirer (−) des heures, motif obligatoire. */
export async function correctBankAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(
    "team.manage",
    async (ctx) => {
      const minutes = hours(str(f, "hours"));
      await addHourBankCorrection(ctx, {
        establishmentId: str(f, "establishmentId"),
        employeeId: str(f, "employeeId"),
        minutes,
        date: str(f, "date") || todayParis(),
        reason: str(f, "reason"),
      });
      return "Correction enregistrée.";
    },
    BANK,
  );
}

/** Reporter le solde sur l'année suivante. */
export async function reportBankAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(
    "team.manage",
    async (ctx) => {
      const minutes = hours(str(f, "hours")),
        year = Number(str(f, "year"));
      await reportHourBank(ctx, {
        establishmentId: str(f, "establishmentId"),
        employeeId: str(f, "employeeId"),
        year,
        minutes,
        reason: str(f, "reason"),
      });
      return `Report enregistré : le compteur ${year + 1} démarre avec ce solde.`;
    },
    BANK,
  );
}

export async function deleteBankAdjustmentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(
    "team.manage",
    async (ctx) => {
      await deleteHourBankAdjustment(ctx, str(f, "id"));
      return "Ligne annulée.";
    },
    BANK,
  );
}

const ADV = ["/rh", "/rh/acomptes", "/pointeuse/paie"];
export async function decideAdvanceRhAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(
    "team.sensitive",
    async (ctx) => {
      const ok = str(f, "accept") === "1";
      await decideAdvance(ctx, str(f, "id"), ok, undefined, str(f, "note"));
      return ok ? "Acompte accepté." : "Demande refusée.";
    },
    ADV,
  );
}
export async function markAdvancePaidAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(
    "team.sensitive",
    async (ctx) => {
      const undo = str(f, "undo") === "1";
      await markAdvancePaid(ctx, str(f, "id"), undo ? null : str(f, "paidOn") || todayParis());
      return undo ? "Versement annulé." : "Acompte marqué versé.";
    },
    ADV,
  );
}

/** Fin de mois (v0.390) : enregistrer l'envoi à la comptable (nouvelle version, rien n'est verrouillé). */
export async function closeMonthAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(
    "team.sensitive",
    async (ctx) => {
      const row = await closeMonth(ctx, {
        establishmentId: str(f, "establishmentId"),
        month: str(f, "month"),
        note: str(f, "note"),
      });
      return `Envoi ${deMois(monthLabel(row.month))} enregistré (version ${row.version}).`;
    },
    ["/rh/fin-de-mois"],
  );
}

const LOCK_PATHS = ["/rh/fin-de-mois", "/rh", "/planning", "/finance/clotures"];
/** Fin de mois (audit RH v0.630) : verrouiller un mois terminé, plus aucune modification datée dans ce mois. */
export async function lockRhMonthAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(
    "team.sensitive",
    async (ctx) => {
      const row = await lockRhMonth(ctx, {
        establishmentId: str(f, "establishmentId"),
        month: str(f, "month"),
        today: todayParis(),
      });
      return `${monthLabel(row.month)} verrouillé : plus aucune modification possible sans le déverrouiller.`;
    },
    LOCK_PATHS,
  );
}

/** Fin de mois (audit RH v0.630) : déverrouiller, motif obligatoire (journal). */
export async function unlockRhMonthAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(
    "team.sensitive",
    async (ctx) => {
      const month = str(f, "month");
      await unlockRhMonth(ctx, { establishmentId: str(f, "establishmentId"), month, reason: str(f, "reason") });
      return `${monthLabel(month)} déverrouillé. Le motif est au journal.`;
    },
    LOCK_PATHS,
  );
}

/** Fin de mois (audit RH R-17) : valider d'un coup les journées dont le pointage colle au planning (un quart d'heure près). */
export async function validateMatchingAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(
    "team.manage",
    async (ctx) => {
      const r = await validateMatching(ctx, str(f, "establishmentId"), str(f, "from"), str(f, "to"));
      if (!r.validated && !r.errors.length) return "Aucune journée à valider : tout est déjà fait.";
      return `${pluriel(r.validated, "journée validée")} avec les heures pointées.${r.errors.length ? ` ${pluriel(r.errors.length, "non validée", "non validées")} : ${r.errors[0]}` : ""}`;
    },
    ["/rh/fin-de-mois", "/pointeuse/emargement", "/rh"],
  );
}

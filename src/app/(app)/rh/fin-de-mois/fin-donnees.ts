import { hasPermission } from "@/lib/auth/permissions";
import type { requirePage } from "@/lib/auth/session";
import { monthCloseView, monthFollowUp } from "@/lib/services/finance/month-close";
import { monthBounds } from "@/lib/services/finance/period-guard";
import { matchingShifts } from "@/lib/services/team/emargement";
import { canLockRhMonth, rhMonthLock } from "@/lib/services/team/rh-lock";
import { defaultCloseMonth } from "@/lib/team/month-close";
import { payrollSpan } from "@/lib/team/payroll-span";
import { todayParis } from "@/lib/web/scope";

/** Date et heure de Paris : « 03/12/2026 à 14:05 ». */
export const when = (d: Date) =>
  new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
    .format(d)
    .replace(" ", " à ");

type Session = Awaited<ReturnType<typeof requirePage>>;

/** Tout ce que l'écran affiche pour un établissement et un mois (`demande` : le mois de l'adresse, vérifié ici). */
export async function lireFinDeMois(s: Session, est: { id: string }, demande: unknown) {
  // Rôle Comptable (RH-007) : lecture et fichiers ; l'envoi reste à ceux qui gèrent la pointeuse.
  const canSend = hasPermission(s.ctx, "clock.manage");
  const raw = typeof demande === "string" ? demande : "";
  const month = /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(raw) ? raw : defaultCloseMonth(todayParis());
  // Audit RH R-17 : journées pointées comme prévu, validables d'un geste (responsables qui gèrent le planning seulement).
  const canValidate = canSend && hasPermission(s.ctx, "team.manage");
  const span = payrollSpan(month);
  const [v, lock, follow, matchingRes] = await Promise.all([
    monthCloseView(s.ctx, est.id, month),
    // Audit RH v0.630 (RHA-P0-2) : verrou du mois, même sans le pack Finance.
    rhMonthLock(s.ctx, est.id, month),
    // Audit RH du 20/12 (lot 3, maquette validée par Jonas) : suivi après l'envoi, sans rien saisir.
    monthFollowUp(s.ctx, est.id, month),
    // Audit ChatGPT PEO-15 (v0.563) : un contrôle en échec n'est plus pris pour « aucune journée à valider ».
    canValidate
      ? matchingShifts(s.ctx, est.id, span.from, span.to).then(
          (r) => ({ ok: true as const, r }),
          () => ({ ok: false as const, r: [] as Awaited<ReturnType<typeof matchingShifts>> }),
        )
      : { ok: true as const, r: [] as Awaited<ReturnType<typeof matchingShifts>> },
  ]);
  const canLock = canLockRhMonth(s.ctx);
  const monthOver = monthBounds(month).to < todayParis();
  const last = v.versions[0] ?? null;
  const q = `e=${est.id}&mois=${month}`;
  const matching = matchingRes.r;
  const matchingFailed = !matchingRes.ok;
  // Audit RH R-20 : plus aucun point rouge ou orange ni journée à valider → « Le mois est prêt », un seul bouton.
  const ready =
    v.rows.length > 0 && !v.checks.some((c) => c.severity !== "bleu") && matching.length === 0 && !matchingFailed;
  const toSend = !last || v.changes.length > 0;
  return {
    ctx: s.ctx,
    est,
    month,
    v,
    lock,
    follow,
    slips: follow.payslips,
    canSend,
    canLock,
    monthOver,
    last,
    q,
    matching,
    matchingFailed,
    ready,
    toSend,
  };
}
export type FinDeMois = Awaited<ReturnType<typeof lireFinDeMois>>;

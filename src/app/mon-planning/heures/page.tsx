import { requirePage } from "@/lib/auth/session";
import { myCounters } from "@/lib/services/team/my-counters";
import { myClockDays } from "@/lib/services/team/my-clock-days";
import { myPayslipMonth, payslipCard } from "@/lib/services/team/my-payslip-month";
import { myStudentHours } from "@/lib/services/team/student-hours";
import { contractDates } from "@/lib/services/team/my-employee";
import { todayParis } from "@/lib/web/scope";
import { NotLinked } from "@/components/team/my-space/not-linked";
import { MaPaie } from "./ma-paie";
import { MesPointages } from "./mes-pointages";
import { ChoixDuMois, MaBande, MesConges, MonAnneeEtudiante, MonMois } from "./parties";

export const metadata = { title: "Mes heures" };
/**
 * « Mon espace », onglet Heures (v0.395, lot RH E) : heures du mois en direct (semaines publiées), compteur de bande
 * d'heures et congés. Tout est calculé à partir du planning et des heures validées ; le bulletin de paie fait foi.
 */
export default async function MyHoursPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const s = await requirePage("self.view");
  const sp = await searchParams;
  const today = todayParis();
  const month = sp.mois && /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(sp.mois) ? sp.mois : today.slice(0, 7);
  const [c, punches, slip, student] = await Promise.all([
    myCounters(s.ctx, { month, today }),
    myClockDays(s.ctx, month),
    myPayslipMonth(s.ctx, month),
    myStudentHours(s.ctx, today),
  ]);
  if (!c?.month) return <NotLinked title="Mes heures" />;
  // Fin saisie, sans contrat ensuite : ce que deviennent les heures en plus ou en moins (tour 218).
  const dates = c.bank ? await contractDates(s.ctx.organizationId, c.employeeId) : [];
  const ends =
    dates.length && dates.every((x) => x.endDate)
      ? dates
          .map((x) => x.endDate!)
          .sort()
          .at(-1)!
      : null;
  const m = c.month,
    bank = c.bank,
    leave = c.leave,
    paie = payslipCard(slip, m, today);
  const current = month === today.slice(0, 7);
  /** Mois terminé : plus rien ne « s'affichera », le message ne promet plus un planning (tour 41). */
  const past = month < today.slice(0, 7);
  return (
    <>
      <h1 className="mb-4 text-h3 font-bold tracking-[-0.02em] text-fg">Mes heures</h1>
      <ChoixDuMois month={month} label={m.label} current={current} />

      <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
        <MonMois m={m} today={today} current={current} past={past} />

        <div className="space-y-4">
          {paie && <MaPaie paie={paie} label={m.label} />}
          <MesPointages days={punches} />
          {student && <MonAnneeEtudiante {...student} />}
          {bank && <MaBande bank={bank} today={today} ends={ends} />}

          {leave && (leave.cp.eligible || leave.rc.shown) && <MesConges leave={leave} />}
          <p className="text-center text-xs text-muted">
            C&apos;est une estimation : les vrais chiffres sont sur votre bulletin de paie.
          </p>
        </div>
      </div>
    </>
  );
}

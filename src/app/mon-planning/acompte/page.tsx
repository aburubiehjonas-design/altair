import { requirePage } from "@/lib/auth/session";
import { fmtAmount, myAdvances } from "@/lib/services/team/payroll-deductions";
import { WaitingLine } from "@/components/team/my-space/waiting-line";
import { FoldedList } from "@/components/team/my-space/folded-list";
import { isRecent, topFirst } from "@/components/team/my-space/recent-first";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Input, Label, Select } from "@/components/ui/primitives";
import { NotLinked } from "@/components/team/my-space/not-linked";
import { myQuiet, mySubmit } from "@/components/team/my-space/styles";
import { contractDates, myEmployee } from "@/lib/services/team/my-employee";
import { monthAfterContract } from "@/lib/team/hr";
import { monthBounds } from "@/lib/services/finance/period-guard";
import { cancelMyAdvanceAction, requestAdvanceAction } from "../actions";
import { BackLink } from "@/components/team/my-space/back-link";

export const metadata = { title: "Acompte" };

const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;
const STATUS: Record<string, { label: string; tone: "warning" | "success" | "danger" }> = {
  demande: { label: "En attente", tone: "warning" },
  accepte: { label: "Accepté", tone: "success" },
  refuse: { label: "Refusé", tone: "danger" },
};

/** Application salarié « Mon planning », onglet Acompte (v0.267) : demander un acompte sur le salaire du mois et suivre la réponse. */
export default async function MyAdvance() {
  const s = await requirePage("self.view");
  // Sans fiche salarié, le formulaire ne pouvait mener nulle part : même explication que les autres pages.
  const me = await myEmployee(s.ctx);
  if (!me) return <NotLinked title="Demander un acompte" />;
  const [list, contracts] = await Promise.all([myAdvances(s.ctx), contractDates(s.ctx.organizationId, me.id)]);
  const now = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }).slice(0, 7);
  const next = (() => {
    const [y, m] = now.split("-").map(Number) as [number, number];
    return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  })();
  // Un mois entièrement après la fin du contrat n'a pas de paie sur laquelle retenir l'acompte.
  const endFor = (m: string) => {
    const { from, to } = monthBounds(m);
    return monthAfterContract(contracts, from, to);
  };
  const months = [now, next].filter((m) => !endFor(m));
  return (
    <>
      <BackLink href="/mon-planning/absences">Absences</BackLink>
      <h1 className="mb-4 text-h3 font-bold tracking-[-0.02em] text-fg">Demander un acompte</h1>
      <section className="mb-4 rounded-2xl border border-border bg-surface px-4 py-4 shadow-xs">
        {months.length ? (
          <>
            <ActionForm
              action={requestAdvanceAction}
              submit="Envoyer la demande"
              uneFois
              reset
              className="space-y-3"
              buttonClass={mySubmit}
            >
              <div>
                <Label htmlFor="adv-amount" required>
                  Montant (€)
                </Label>
                <Input id="adv-amount" name="amount" inputMode="decimal" placeholder="Ex. 300" required />
              </div>
              <div>
                <Label htmlFor="adv-month" required>
                  Mois
                </Label>
                <Select id="adv-month" name="month" defaultValue={months[0]}>
                  {months.map((m) => (
                    <option key={m} value={m}>
                      {monthLabel(m)}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="adv-note">Motif (facultatif)</Label>
                <Input id="adv-note" name="note" maxLength={500} />
              </div>
            </ActionForm>
            <p className="mt-2 text-xs text-muted">
              L&apos;acompte correspond à un salaire déjà travaillé ; votre responsable accepte ou refuse la demande.
            </p>
          </>
        ) : (
          <p className="text-sm text-muted" data-contract-ended>
            Votre contrat s&apos;est terminé le {endFor(now)!.split("-").reverse().join("/")} : il n&apos;y a plus de
            paie à venir pour un acompte. Pour toute question, parlez-en à votre responsable.
          </p>
        )}
      </section>
      <section className="rounded-2xl border border-border bg-surface px-4 py-3 shadow-xs" data-my-advances>
        <h2 className="text-body font-bold text-fg">Mes demandes</h2>
        {list.length ? (
          <FoldedList>
            {topFirst(
              list,
              (a) => a.status === "demande" || isRecent(a.decidedAt) || isRecent(a.paidOn ? new Date(a.paidOn) : null),
            ).map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                <span>
                  <span className="font-semibold">{fmtAmount(a.amount)}</span> · {monthLabel(a.monthFrom)}
                  {a.status === "demande" && <WaitingLine sentAt={a.createdAt} lastDay={monthBounds(a.monthFrom).to} />}
                  {a.decisionNote && <span className="block text-xs text-muted">{a.decisionNote}</span>}
                </span>
                <span className="flex items-center gap-2">
                  <Badge tone={STATUS[a.status]?.tone}>
                    {a.status === "accepte" && a.paidOn
                      ? `Versé le ${a.paidOn.slice(8, 10)}/${a.paidOn.slice(5, 7)}`
                      : (STATUS[a.status]?.label ?? a.status)}
                  </Badge>
                  {a.status === "demande" && a.requestedByEmployee && (
                    <ActionForm
                      action={cancelMyAdvanceAction}
                      hidden={{ id: a.id }}
                      submit="Annuler"
                      quoi={`${fmtAmount(a.amount)}, ${monthLabel(a.monthFrom)}`}
                      confirm={{
                        title: "Retirer cette demande ?",
                        message: `${fmtAmount(a.amount)} pour ${monthLabel(a.monthFrom)}. Votre responsable ne la verra plus en attente. Vous pourrez en envoyer une autre.`,
                        confirmLabel: "Retirer la demande",
                      }}
                      className="space-y-0"
                      buttonClass={myQuiet}
                    />
                  )}
                </span>
              </li>
            ))}
          </FoldedList>
        ) : (
          <p className="py-2 text-sm text-muted">Aucune demande pour l&apos;instant.</p>
        )}
      </section>
    </>
  );
}

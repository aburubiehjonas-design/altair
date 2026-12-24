import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { fmtAmount, myAdvances } from "@/lib/services/team/payroll-deductions";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select } from "@/components/ui/primitives";
import { NotLinked } from "@/components/team/my-space/not-linked";
import { myEmployee } from "@/lib/services/team/employee-space";
import { cancelMyAdvanceAction, requestAdvanceAction } from "../actions";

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
const STATUS: Record<string, { label: string; cls: string }> = {
  demande: { label: "En attente", cls: "bg-rust-soft text-rust-deep" },
  accepte: { label: "Accepté", cls: "bg-ok-soft text-ok" },
  refuse: { label: "Refusé", cls: "bg-ko-soft text-ko" },
};

/** Application salarié « Mon planning », onglet Acompte (v0.267) : demander un acompte sur le salaire du mois et suivre la réponse. */
export default async function MyAdvance() {
  const s = await requirePage("self.view");
  // Sans fiche salarié, le formulaire ne pouvait mener nulle part : même explication que les autres pages.
  if (!(await myEmployee(s.ctx))) return <NotLinked title="Demander un acompte" />;
  const list = await myAdvances(s.ctx);
  const now = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }).slice(0, 7);
  const next = (() => {
    const [y, m] = now.split("-").map(Number) as [number, number];
    return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  })();
  return (
    <>
      <Link
        href="/mon-planning/absences"
        className="-mt-3 inline-flex min-h-11 items-center gap-1 pr-3 text-sm font-medium text-muted hover:text-fg"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden />
        Absences
      </Link>
      <h1 className="mb-4 text-h3 font-bold tracking-[-0.02em] text-fg">Demander un acompte</h1>
      <section className="mb-4 rounded-2xl border border-border bg-surface px-4 py-4 shadow-xs">
        <ActionForm
          action={requestAdvanceAction}
          submit="Envoyer la demande"
          uneFois
          reset
          className="space-y-3"
          buttonClass="inline-flex min-h-11 w-full py-1.5 items-center justify-center rounded-full bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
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
            <Select id="adv-month" name="month" defaultValue={now}>
              {[now, next].map((m) => (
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
      </section>
      <section className="rounded-2xl border border-border bg-surface px-4 py-3 shadow-xs" data-my-advances>
        <h2 className="text-body font-bold text-fg">Mes demandes</h2>
        {list.length ? (
          <ul className="divide-y divide-border">
            {list.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                <span>
                  <span className="font-semibold">{fmtAmount(a.amount)}</span> · {monthLabel(a.monthFrom)}
                  {a.decisionNote && <span className="block text-xs text-muted">{a.decisionNote}</span>}
                </span>
                <span className="flex items-center gap-2">
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${STATUS[a.status]?.cls ?? ""}`}>
                    {a.status === "accepte" && a.paidOn
                      ? `Versé le ${a.paidOn.slice(8, 10)}/${a.paidOn.slice(5, 7)}`
                      : (STATUS[a.status]?.label ?? a.status)}
                  </span>
                  {a.status === "demande" && a.requestedByEmployee && (
                    <ActionForm
                      action={cancelMyAdvanceAction}
                      hidden={{ id: a.id }}
                      submit="Annuler"
                      confirm={{
                        title: "Retirer cette demande ?",
                        message: "Votre responsable ne la verra plus en attente. Vous pourrez en envoyer une autre.",
                        confirmLabel: "Retirer la demande",
                      }}
                      className="space-y-0"
                      buttonClass="min-h-11 rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-muted shadow-xs hover:border-border-strong hover:bg-surface-2 hover:text-fg"
                    />
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-2 text-sm text-muted">Aucune demande pour l&apos;instant.</p>
        )}
      </section>
    </>
  );
}

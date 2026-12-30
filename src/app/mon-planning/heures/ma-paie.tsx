/** Mes heures face au bulletin (tour 203) : la fiche de paie du mois et ce que le cabinet a reçu, écrits comme sur le bulletin. */
import { FileText } from "lucide-react";
import type { payslipCard } from "@/lib/services/team/my-payslip-month";
import { deMois } from "@/lib/home/dates";
import { decimalHours } from "@/lib/team/payroll";

export function MaPaie({ paie, label }: { paie: NonNullable<ReturnType<typeof payslipCard>>; label: string }) {
  return (
    <section className="rounded-2xl border border-border bg-surface px-4 py-4 shadow-xs" data-my-payslip>
      <h2 className="text-body font-bold text-fg">Ma paie {deMois(label)}</h2>
      {paie.sentAt && (
        <>
          <p className="mt-1 text-xs text-muted">
            Envoyé au cabinet de paie le {paie.sentAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}
          </p>
          <dl className="mt-2 divide-y divide-border text-sm" data-my-sent>
            {paie.lines.map((l) => (
              <div key={l.key} className="flex justify-between gap-3 py-1.5">
                <dt className="min-w-0 hyphens-auto [overflow-wrap:anywhere]">
                  {l.label}
                  {l.note && <span className="block text-xs text-muted">{l.note}</span>}
                </dt>
                <dd className="num whitespace-nowrap font-semibold">{l.value}</dd>
              </div>
            ))}
          </dl>
          {paie.lines.some((l) => l.value.endsWith(" h")) && (
            <p className="mt-2 text-xs text-muted">Écrit comme sur un bulletin : 0,50 h, c&apos;est 30 minutes.</p>
          )}
          {paie.moved !== null && (
            <p
              className="mt-3 rounded-xl border border-wait-gold bg-wait-soft-3 px-3 py-2 text-sm text-fg"
              data-my-sent-moved
            >
              Vos heures ont changé depuis cet envoi : {decimalHours(paie.moved)} h aujourd&apos;hui. Demandez à votre
              responsable comment ce sera corrigé.
            </p>
          )}
        </>
      )}
      {paie.fileId ? (
        <a
          href={`/fichiers/${paie.fileId}`}
          target="_blank"
          rel="noopener"
          className="mt-3 flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
        >
          <FileText className="h-4 w-4" aria-hidden />
          Voir ma fiche de paie
        </a>
      ) : (
        <p className="mt-3 text-xs text-muted">Votre fiche de paie n&apos;est pas encore dans vos documents.</p>
      )}
    </section>
  );
}

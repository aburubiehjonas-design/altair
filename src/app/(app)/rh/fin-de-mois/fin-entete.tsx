import { Check } from "lucide-react";
import { ActionForm } from "@/components/ui/action-form";
import { cn } from "@/components/ui/cn";
import { Input, buttonClass } from "@/components/ui/primitives";
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import { pluriel } from "@/lib/format/pluriel";
import { monthLabel } from "@/lib/team/month-close";
import { closeMonthAction } from "../actions";
import { when, type FinDeMois } from "./fin-donnees";

/** Choix du mois, et où il en est : à envoyer, envoyé, corrigé depuis, verrouillé. */
export function MoisEtEtat({ m }: { m: FinDeMois }) {
  const { est, month, v, last, slips, follow } = m;
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <form method="get" action="/rh/fin-de-mois" className="flex items-end gap-2">
        <input type="hidden" name="e" value={est.id} />
        <div>
          <label htmlFor="fm-mois" className="mb-1.5 block text-meta font-medium text-fg">
            Mois
          </label>
          <Input id="fm-mois" name="mois" type="month" defaultValue={month} className="w-auto" />
        </div>
        <SubmitOnChange />
        <button data-soc-fallback type="submit" className={buttonClass("secondary", "md")}>
          Afficher
        </button>
      </form>
      <div
        className={cn(
          "rounded-full px-4 py-2 text-sm font-semibold",
          !last
            ? "bg-surface-2 text-muted"
            : v.changes.length || (slips && slips.filed > 0 && slips.filed < slips.expected)
              ? "bg-wait-soft-2 text-wait-ink"
              : "bg-ok-soft text-ok",
        )}
        data-close-status={!last ? "a-envoyer" : v.changes.length ? "modifie" : "envoye"}
      >
        {!last
          ? `${monthLabel(month)} : pas encore envoyé`
          : v.changes.length
            ? `Envoyé le ${when(last.sentAt)} · ${pluriel(v.changes.length, "correction")} depuis`
            : follow.locked
              ? `${monthLabel(month)} : envoyé et verrouillé`
              : slips && slips.expected > 0 && slips.filed === slips.expected
                ? `${monthLabel(month)} : tous les bulletins reçus`
                : slips && slips.filed > 0
                  ? `${monthLabel(month)} : bulletins reçus ${slips.filed} sur ${slips.expected}`
                  : `Envoyé le ${when(last.sentAt)} par ${last.by} · à jour`}
      </div>
    </div>
  );
}

/** Plus rien à corriger : un seul bouton (audit RH R-20). */
export function MoisPret({ m }: { m: FinDeMois }) {
  const { est, month, v, last, q, canSend } = m;
  return (
    <div
      className="mb-5 flex flex-wrap items-center gap-4 rounded-2xl bg-ok-soft px-5 py-4 text-ok-ink"
      data-month-ready
    >
      <span
        aria-hidden
        className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-ok text-xl font-bold text-white"
      >
        <Check className="h-5 w-5" strokeWidth={3} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-lg font-semibold">Le mois est prêt</p>
        <p className="text-sm">
          {v.rows.length} salarié{v.rows.length > 1 ? "s" : ""}, rien à corriger. Téléchargez l&apos;Excel, envoyez-le à
          la comptable, puis notez-le ici.
        </p>
      </div>
      {v.sensitive && canSend && (
        <div className="flex flex-wrap items-center gap-2">
          <a href={`/rh/fin-de-mois/variables?${q}`} className={buttonClass("secondary", "md")}>
            Télécharger l&apos;Excel
          </a>
          <ActionForm
            action={closeMonthAction}
            hidden={{ establishmentId: est.id, month }}
            submit={last ? "C'est renvoyé" : "C'est envoyé"}
          />
        </div>
      )}
    </div>
  );
}

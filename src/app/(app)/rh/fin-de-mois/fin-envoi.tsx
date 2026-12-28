import { LienIci } from "@/components/ui/lien-ici";
import { ActionForm } from "@/components/ui/action-form";
import { hasPermission } from "@/lib/auth/permissions";
import { cn } from "@/components/ui/cn";
import { Card, Input } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { monthLabel } from "@/lib/team/month-close";
import { closeMonthAction, lockRhMonthAction, unlockRhMonthAction } from "../actions";
import { when, type FinDeMois } from "./fin-donnees";

/** Verrou du mois : plus rien ne s'y modifie tant qu'il est fermé. */
export function Verrou({ m }: { m: FinDeMois }) {
  const { est, month, lock, canLock, monthOver } = m;
  return (
    <div
      className={cn(
        "mb-5 flex flex-wrap items-center gap-3 rounded-2xl px-5 py-3 text-sm",
        lock ? "bg-navy-mist text-fg" : "border border-border bg-surface text-muted",
      )}
      data-month-lock={lock ? "verrouille" : "ouvert"}
    >
      <p className="min-w-0 flex-1">
        {lock
          ? `🔒 ${monthLabel(month)} verrouillé le ${when(lock.closedAt)}${lock.by ? ` par ${lock.by}` : ""}${lock.fromRh ? "" : " (Finance)"} : plus aucune modification de shift, pointage, absence, contrat ou paramètre de paie.`
          : monthOver
            ? `${monthLabel(month)} ouvert : tout peut encore être modifié. Verrouillez-le une fois envoyé à la comptable.`
            : `${monthLabel(month)} n'est pas terminé : il se verrouille après le dernier jour.`}
      </p>
      {canLock && !lock && monthOver && (
        <ActionForm
          action={lockRhMonthAction}
          hidden={{ establishmentId: est.id, month }}
          submit="Verrouiller le mois"
          confirm={`Verrouiller ${monthLabel(month)} ? Plus rien ne pourra y être modifié sans le déverrouiller avec un motif.`}
        />
      )}
      {canLock && lock && (
        <details className="w-full sm:w-auto">
          <summary className="cursor-pointer text-sm font-semibold text-navy-2">Déverrouiller</summary>
          <ActionForm
            action={unlockRhMonthAction}
            hidden={{ establishmentId: est.id, month }}
            submit="Déverrouiller"
            className="mt-2 flex flex-wrap items-end gap-2"
          >
            <Input name="reason" required minLength={5} maxLength={500} placeholder="Motif" aria-label="Motif" />
          </ActionForm>
        </details>
      )}
    </div>
  );
}

/** Où en est l'envoi : reçu, ouvert, bulletins déposés, mois verrouillé. */
function Suivi({ m }: { m: FinDeMois }) {
  const { follow, slips, q, ctx } = m;
  if (!follow.sent) return null;
  return (
    <ol className="mb-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4" data-month-follow>
      {[
        {
          key: "envoye",
          done: true,
          mark: "✓",
          title: "Envoyé à la comptable",
          detail: `${when(follow.sent.at)} · version ${follow.sent.version} · par ${follow.sent.by}`,
        },
        {
          key: "ouvert",
          done: !!follow.opened,
          mark: follow.opened ? "✓" : "○",
          title: "Ouvert par la comptable",
          detail: follow.opened
            ? `${when(follow.opened.at)} · fichier Excel téléchargé`
            : "Pas encore : visible si elle télécharge le fichier depuis son accès ALTAIR",
        },
        {
          key: "bulletins",
          done: !!slips && slips.expected > 0 && slips.filed === slips.expected,
          partial: !!slips && slips.filed > 0 && slips.filed < slips.expected,
          mark: slips ? `${slips.filed}/${slips.expected}` : "○",
          title: "Bulletins déposés",
          detail: !slips?.missing.length
            ? "Tous dans le dossier des salariés"
            : `Manque : ${slips.missing.slice(0, 3).join(", ")}${slips.missing.length > 3 ? ` et ${pluriel(slips.missing.length - 3, "autre")}` : ""}`,
          // La page des bulletins montre des salaires : sans ce droit, le lien menait à « Accès refusé » (C11-175).
          href: hasPermission(ctx, "team.sensitive") ? `/rh/bulletins?${q}` : undefined,
        },
        {
          key: "verrou",
          done: !!follow.locked,
          mark: follow.locked ? "✓" : "○",
          title: "Mois verrouillé",
          detail: follow.locked
            ? `Le ${when(follow.locked.at)}`
            : slips && slips.filed < slips.expected
              ? `À faire quand les ${slips.expected} bulletins sont là`
              : "À faire maintenant (bouton « Verrouiller le mois »)",
        },
      ].map((x) => (
        <li
          key={x.key}
          data-follow-step={x.key}
          data-done={x.done || undefined}
          className="rounded-xl border border-border bg-surface px-3 py-2.5 text-sm"
        >
          <div className="flex items-center gap-2">
            <span
              className={cn(
                "num inline-flex h-[22px] min-w-[26px] items-center justify-center rounded-full px-1.5 text-xs font-bold",
                x.done
                  ? "bg-ok-soft text-ok"
                  : "partial" in x && x.partial
                    ? "bg-wait-soft-2 text-wait-ink"
                    : "bg-surface-2 text-muted",
              )}
            >
              {x.mark}
            </span>
            {"href" in x && x.href ? (
              <LienIci href={x.href} className="font-semibold text-fg hover:underline">
                {x.title}
              </LienIci>
            ) : (
              <b className="font-semibold text-fg">{x.title}</b>
            )}
          </div>
          <p className="mt-1 text-xs text-muted">{x.detail}</p>
        </li>
      ))}
    </ol>
  );
}

/** Envoi noté par le restaurant. */
export function Envoi({ m }: { m: FinDeMois }) {
  const { est, month, v, last, canSend } = m;
  const red = v.checks.filter((c) => c.severity === "rouge").length;
  return (
    <section className="mb-6" aria-labelledby="fm-send">
      <h2 id="fm-send" className="mb-2 text-lead font-semibold">
        3. Envoi
      </h2>
      <Card>
        <Suivi m={m} />
        {v.sensitive && canSend ? (
          <>
            <ActionForm
              action={closeMonthAction}
              hidden={{ establishmentId: est.id, month }}
              submit={last ? "C'est renvoyé (version corrigée)" : "C'est envoyé à la comptable"}
              confirm={
                red
                  ? `Il reste ${pluriel(red, "point rouge")} au contrôle. Enregistrer l'envoi quand même ?`
                  : undefined
              }
            />
          </>
        ) : (
          <p className="text-sm text-muted">
            {v.sensitive ? "Lecture seule : l'envoi est fait par le restaurant." : "Réservé à la direction."}
          </p>
        )}
      </Card>
    </section>
  );
}

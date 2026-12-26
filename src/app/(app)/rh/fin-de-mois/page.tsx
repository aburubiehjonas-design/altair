import "@/components/ui/phone-cards.css";
import { PhoneTable } from "@/components/ui/phone-table";
import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import { Check } from "lucide-react";
import type { Metadata } from "next";
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { canReadPayroll, hasPermission } from "@/lib/auth/permissions";
import { monthCloseView, monthFollowUp } from "@/lib/services/finance/month-close";
import { defaultCloseMonth, monthLabel, visibleFields } from "@/lib/team/month-close";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Card, EmptyState, Input, buttonClass, tableClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment } from "../rh-shell";
import { closeMonthAction, lockRhMonthAction, unlockRhMonthAction, validateMatchingAction } from "../actions";
import { canLockRhMonth, rhMonthLock } from "@/lib/services/team/rh-lock";
import { monthBounds } from "@/lib/services/finance/period-guard";
import { matchingShifts } from "@/lib/services/team/emargement";
import { payrollSpan } from "@/lib/team/payroll-span";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "RH · Fin de mois" };

const TONE = {
  rouge: { row: "bg-ko-softer", dot: "bg-ko-bright" },
  orange: { row: "bg-wait-soft-2", dot: "bg-wait" },
  bleu: { row: "bg-navy-mist", dot: "bg-navy-2" },
} as const;
const when = (d: Date) =>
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
const fr = (d: string) => d.split("-").reverse().join("/");

/**
 * RH › Fin de mois (v0.390) : tout ce que la comptable reçoit pour faire les bulletins, au même endroit. Contrôle avant
 * l'envoi, variables par salarié, fichiers, envoi enregistré en version et corrections faites depuis. Rien n'est bloqué.
 */
export default async function RhMonthClosePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  if (!canReadPayroll(s.ctx)) redirect("/acces-refuse?permission=clock.manage");
  // Rôle Comptable (RH-007) : lecture et fichiers ; l'envoi reste à ceux qui gèrent la pointeuse.
  const canSend = hasPermission(s.ctx, "clock.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const raw = typeof sp.mois === "string" ? sp.mois : "";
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
  const slips = follow.payslips;
  const canLock = canLockRhMonth(s.ctx);
  const monthOver = monthBounds(month).to < todayParis();
  const allFields = visibleFields(v.sensitive);
  // RHP-16 (v0.596) : à l'écran, les colonnes vides pour tous les salariés sont masquées (le fichier Excel les garde).
  const fields = allFields.filter(
    (f) => f.key === "contrat" || f.key === "heures" || v.rows.some((r) => r.values[f.key]),
  );
  const last = v.versions[0] ?? null;
  const red = v.checks.filter((c) => c.severity === "rouge").length;
  const q = `e=${est.id}&mois=${month}`;
  const matching = matchingRes.r;
  const matchingFailed = !matchingRes.ok;
  // Audit RH R-20 : plus aucun point rouge ou orange ni journée à valider → « Le mois est prêt », un seul bouton.
  const ready =
    v.rows.length > 0 && !v.checks.some((c) => c.severity !== "bleu") && matching.length === 0 && !matchingFailed;
  const toSend = !last || v.changes.length > 0;
  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="fin"
      title="Fin de mois"
      description="Ce que la comptable reçoit pour faire les bulletins."
    >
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
      {ready && toSend && (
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
              {v.rows.length} salarié{v.rows.length > 1 ? "s" : ""}, rien à corriger. Téléchargez l&apos;Excel,
              envoyez-le à la comptable, puis notez-le ici.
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
      )}
      <p className="mb-4 text-xs text-muted">
        Heures et majorations : semaines du lundi {fr(v.extras.from)} au dimanche {fr(v.extras.to)}. Absences : du 1er
        au dernier jour du mois, avec leurs dates.
        {v.extras.hourBank ? " Bande d'heures activée." : ""}
      </p>

      <section className="mb-6" aria-labelledby="fm-checks">
        <h2 id="fm-checks" className="mb-2 text-lead font-semibold">
          1. À vérifier
        </h2>
        {matchingFailed && (
          <p
            className="mb-2 rounded-xl bg-wait-soft-2 px-4 py-3 text-sm font-medium text-wait-ink"
            role="alert"
            data-matching-error
          >
            Les journées pointées comme prévu n&apos;ont pas pu être relues : rechargez la page avant de valider le
            mois.
          </p>
        )}
        {matching.length > 0 && (
          <div
            className="mb-2 flex flex-wrap items-center gap-3 rounded-xl bg-ok-soft px-4 py-3 text-sm text-ok-ink"
            data-matching
          >
            <span className="min-w-0 flex-1">
              <b>
                {matching.length} journée{matching.length > 1 ? "s" : ""} pointée{matching.length > 1 ? "s" : ""} comme
                prévu
              </b>{" "}
              (à un quart d&apos;heure près). Les autres restent à regarder une par une.
            </span>
            <ActionForm
              action={validateMatchingAction}
              submit={`Tout valider (${matching.length})`}
              pending="Validation…"
              className="shrink-0 space-y-0"
              hidden={{ establishmentId: est.id, from: v.extras.from, to: v.extras.to }}
            />
          </div>
        )}
        {!v.checks.length ? (
          <p className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-muted" data-checks-empty>
            {v.rows.length ? "Tout est complet." : "Rien à vérifier : aucun salarié ni heure ce mois-ci."}
          </p>
        ) : (
          <ul className="space-y-2" data-checks>
            {v.checks.map((c) => {
              const href = lienOuvrable(s.ctx, c.href);
              return (
                <li
                  key={c.key}
                  data-check={c.key}
                  className={cn("flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm", TONE[c.severity].row)}
                >
                  <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", TONE[c.severity].dot)} />
                  <span className="min-w-0 flex-1 basis-56">
                    <b>{c.title}</b> · {c.detail}
                  </span>
                  {href && (
                    <Link
                      href={href}
                      className="ml-auto shrink-0 rounded-full border border-border bg-surface px-3 py-1 text-xs font-semibold hover:bg-surface-2"
                    >
                      {href === c.href ? c.action : "Voir"}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="mb-6" aria-labelledby="fm-vars">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 id="fm-vars" className="text-lead font-semibold">
            2. Variables du mois
          </h2>
          <div className="flex flex-wrap gap-2">
            <a href={`/rh/fin-de-mois/variables?${q}`} className={buttonClass("primary", "sm")} data-variables-xlsx>
              Télécharger pour la comptable (Excel)
            </a>
            <a
              href={`/planning/export-mois?e=${est.id}&mois=${month}`}
              target="_blank"
              rel="noopener"
              className={buttonClass("secondary", "sm")}
            >
              Planning du mois (PDF)
            </a>
          </div>
        </div>
        {!v.rows.length ? (
          <EmptyState title="Rien ce mois-ci">
            Aucun salarié sous contrat ni heure pointée sur ce mois. Vérifiez le mois choisi en haut de la page.
          </EmptyState>
        ) : (
          <Card className="!p-0">
            <div className="overflow-x-auto px-4 lg:px-0">
              <PhoneTable className={cn(tableClass, "text-xs")} data-variables>
                <thead>
                  <tr>
                    <th className="align-bottom">Salarié</th>
                    {fields.map((f) => (
                      <th key={f.key} className="min-w-22 align-bottom">
                        {f.label.replace(/ (?=%|h\b|\d)/g, "\u00a0")}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {v.rows.map((r) => (
                    <tr key={r.employeeId} data-variable-row={r.name}>
                      <td className="whitespace-nowrap align-top">
                        <Link href={`/equipe/${r.employeeId}`} className="font-medium hover:underline">
                          {r.name}
                        </Link>
                        <span className="block text-xs text-muted">{r.team}</span>
                      </td>
                      {fields.map((f) => (
                        <td
                          key={f.key}
                          className={cn(
                            f.key === "mutuelle" && r.values[f.key] === "Non renseignée" && "text-warning",
                            "align-top",
                          )}
                          data-field={f.key}
                          data-vide={!r.values[f.key] || undefined}
                        >
                          {r.values[f.key] || "—"}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </PhoneTable>
            </div>
          </Card>
        )}
        <p className="mt-2 text-xs text-muted">7,50 = 7 h 30. Majorations HCR à valider par la comptable.</p>
      </section>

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

      <section className="mb-6" aria-labelledby="fm-send">
        <h2 id="fm-send" className="mb-2 text-lead font-semibold">
          3. Envoi
        </h2>
        <Card>
          {follow.sent && (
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
                  href: `/rh/bulletins?${q}`,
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
                      <Link href={x.href} className="font-semibold text-fg hover:underline">
                        {x.title}
                      </Link>
                    ) : (
                      <b className="font-semibold text-fg">{x.title}</b>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-muted">{x.detail}</p>
                </li>
              ))}
            </ol>
          )}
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

      {last && (
        <section className="mb-6" aria-labelledby="fm-changes">
          <h2 id="fm-changes" className="mb-2 text-lead font-semibold">
            4. Modifié depuis l&apos;envoi
          </h2>
          {!v.changes.length ? (
            <p className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-muted" data-changes-empty>
              Rien.
            </p>
          ) : (
            <Card className="!p-0">
              <div className="overflow-x-auto">
                <PhoneTable className={cn(tableClass, "text-xs")} data-changes>
                  <thead>
                    <tr>
                      <th>Salarié</th>
                      <th>Variable</th>
                      <th>Envoyé</th>
                      <th>Aujourd&apos;hui</th>
                    </tr>
                  </thead>
                  <tbody>
                    {v.changes.map((c) => (
                      <tr key={`${c.employeeId}-${c.field}`} data-change={`${c.name}:${c.field}`}>
                        <td className="whitespace-nowrap font-medium">{c.name}</td>
                        <td>{c.label}</td>
                        <td className="text-muted line-through">{c.before || "—"}</td>
                        <td className="font-semibold">{c.after || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </PhoneTable>
              </div>
            </Card>
          )}
        </section>
      )}

      {v.versions.length > 0 && (
        <section aria-labelledby="fm-history">
          <h2 id="fm-history" className="mb-2 text-lead font-semibold">
            Envois
          </h2>
          <Card>
            <ul className="divide-y divide-border text-sm" data-versions>
              {v.versions.map((x) => (
                <li
                  key={x.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2"
                  data-version={x.version}
                >
                  <span>
                    <b>Version {x.version}</b> · {when(x.sentAt)} par {x.by}
                    {x.note ? ` · ${x.note}` : ""}
                    {x.openChecks.length ? (
                      <span className="text-warning"> · envoyé avec : {x.openChecks.join(", ")}</span>
                    ) : null}
                  </span>
                  {v.sensitive && (
                    <a
                      href={`/rh/fin-de-mois/variables?${q}&version=${x.version}`}
                      className="text-xs font-semibold text-accent hover:underline"
                    >
                      Excel envoyé
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}
    </RhShell>
  );
}

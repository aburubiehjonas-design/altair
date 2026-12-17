import type { Metadata } from "next";
import Link from "next/link";
import { Download, FileDown, Moon, Sheet } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { PRESETS, periodLabel } from "@/lib/reports/period";
import {
  EXPORTS,
  FREQUENCIES,
  REPORT_KINDS,
  ReportError,
  SEND_TIMES,
  WEEKDAYS,
  customizeReport,
  listSchedules,
  managementReport,
  scheduleLabel,
} from "@/lib/services/steering/reports";
import { REPORT_AUDIENCES, REPORT_INDICATORS, conditionLabel, effectiveIndicators } from "@/lib/reports/custom";
import { activeMailConfig } from "@/lib/services/core/mail";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, EmptyState, Input, Label, PageHeader, Select, tableClass } from "@/components/ui/primitives";
import { addScheduleAction, removeScheduleAction } from "./actions";
import { reportQuery } from "./query";
import { pluriel } from "@/lib/format/pluriel";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Rapports" };
const btn =
  "inline-flex h-11 items-center gap-1.5 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-sm lg:h-9";
const small =
  "h-11 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:bg-surface-2 lg:h-9";
const stamp = (d: Date) =>
  d.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("dashboard.view");
  const sp = await searchParams;
  const q = await reportQuery(s.ctx, sp);
  const customized = !!(q.custom.indicators || q.custom.audience);
  // Aperçu du rapport personnalisé (REPORT-CUSTOM-001 et 002) : la page affiche exactement ce que recevront les destinataires.
  const outcome = await managementReport(s.ctx, q.scope.selection, q.period, q.today)
    .then((full) => ({
      r: customized ? customizeReport(full, q.custom.indicators, q.custom.audience) : full,
      empty: null,
    }))
    .catch((e) => {
      if (e instanceof ReportError) return { r: null, empty: e.message };
      throw e;
    });
  const { r, empty } = outcome;
  const chosen = q.custom.indicators ?? [];
  const effective = customized ? effectiveIndicators(q.custom.indicators, q.custom.audience) : null;
  const audienceLabel = REPORT_AUDIENCES.find((a) => a.code === q.custom.audience)?.label ?? null;
  const exports = EXPORTS.filter((x) => hasPermission(s.ctx, x.permission));
  const manage = hasPermission(s.ctx, "reports.manage");
  const [schedules, mail] = manage
    ? await Promise.all([listSchedules(s.ctx), activeMailConfig(s.ctx.organizationId)])
    : [[], null];
  const pill = (on: boolean) =>
    `inline-flex h-10 shrink-0 items-center rounded-full border px-3 text-xs lg:h-8 ${on ? "border-accent/40 bg-accent-soft font-semibold text-accent" : "border-border bg-surface font-medium text-muted hover:border-border-strong hover:bg-surface-2 hover:text-fg"}`;
  const href = (preset: string) =>
    `/rapports?${new URLSearchParams({ e: q.scope.selection, p: preset, ...q.customQs })}`;
  const many = q.scope.establishments.length > 1;
  // Lien « Programmer l'envoi quotidien » depuis le rapport de fermeture : type et établissement présélectionnés.
  const preKind = (Array.isArray(sp.type) ? sp.type[0] : sp.type) === "fermeture" ? "fermeture" : "gestion";
  const preEst = preKind === "fermeture" && q.scope.selection !== "all" ? q.scope.selection : "";
  const closingHref = `/rapports/fermeture?${new URLSearchParams(q.scope.selection !== "all" ? { e: q.scope.selection } : {})}`;

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Pilotage"
        title="Rapports"
        description="Le rapport de gestion d'une période en PDF, les exports pour Excel ou votre comptable, et l'envoi automatique par e-mail."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href={closingHref} className={btn} data-closing-link>
              <Moon className="h-4 w-4" aria-hidden />
              Rapport de fermeture
            </Link>
            {r && (
              <>
                <a href={`/rapports/pdf?${q.qs}`} target="_blank" rel="noopener" className={btn}>
                  <FileDown className="h-4 w-4" aria-hidden />
                  Voir le PDF
                </a>
                <a href={`/rapports/pdf?${q.qs}&dl=1`} className={btn}>
                  <Download className="h-4 w-4" aria-hidden />
                  Télécharger
                </a>
              </>
            )}
          </div>
        }
      />

      <nav aria-label="Période" className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:px-0">
        {PRESETS.map((p) => (
          <Link
            key={p.code}
            href={href(p.code)}
            className={pill(q.preset === p.code)}
            aria-current={q.preset === p.code ? "true" : undefined}
          >
            {p.label}
          </Link>
        ))}
      </nav>
      <form
        method="get"
        action="/rapports"
        className="mb-6 flex flex-wrap items-end gap-2"
        aria-label="Choisir la période et l'établissement"
      >
        <input type="hidden" name="p" value="perso" />
        {Object.entries(q.customQs).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        {many && (
          <div>
            <label htmlFor="r-e" className="mb-1.5 block text-meta font-medium text-fg/90">
              Établissement
            </label>
            <Select id="r-e" name="e" defaultValue={q.scope.selection} className="h-11 min-w-48 text-meta lg:h-9">
              <option value="all">Tous les établissements (groupe)</option>
              {q.scope.establishments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </div>
        )}
        <div>
          <label htmlFor="r-du" className="mb-1.5 block text-meta font-medium text-fg/90">
            Du
          </label>
          <Input
            id="r-du"
            type="date"
            name="du"
            defaultValue={q.period.from}
            max={q.today}
            className="h-11 text-meta lg:h-9"
            required
          />
        </div>
        <div>
          <label htmlFor="r-au" className="mb-1.5 block text-meta font-medium text-fg/90">
            Au
          </label>
          <Input
            id="r-au"
            type="date"
            name="au"
            defaultValue={q.period.to}
            max={q.today}
            className="h-11 text-meta lg:h-9"
            required
          />
        </div>
        <SubmitOnChange />
        <button type="submit" className={small}>
          Afficher
        </button>
      </form>

      {!r ? (
        <EmptyState title={empty ?? "Rapport indisponible"}>
          Demandez à la direction d&apos;ajuster vos accès si besoin.
        </EmptyState>
      ) : (
        <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
          <div className="min-w-0 space-y-6">
            <div>
              <h2 className="text-lead font-bold text-fg first-letter:uppercase" data-report-label>
                {r.label}
              </h2>
              {customized && (
                <p className="mb-1 text-xs font-medium text-accent" data-report-custom>
                  Aperçu du rapport personnalisé{audienceLabel ? ` · public : ${audienceLabel}` : ""} ·{" "}
                  {pluriel(effective?.length ?? 0, "indicateur")}
                </p>
              )}
              <p className="text-xs text-muted">
                {r.establishments.join(", ")} · période précédente : {periodLabel(r.previous)} · un an avant (N-1) :{" "}
                {periodLabel(r.lastYear)}. Chiffres estimés à partir des données d&apos;ALTAIR : la comptabilité
                officielle reste Pennylane.
              </p>
            </div>
            {r.sections.map((sec) => {
              const hasPrev = sec.lines.some((l) => l.previous !== undefined);
              return (
                <Card key={sec.title} className="min-w-0 overflow-x-auto p-0" data-report-section={sec.title}>
                  <h3 className="mb-3 text-body font-semibold text-fg">{sec.title}</h3>
                  {sec.lines.length > 0 && (
                    <table className={tableClass}>
                      <thead>
                        <tr>
                          <th>Indicateur</th>
                          <th className="!text-right">{hasPrev ? "Période" : "Valeur"}</th>
                          {hasPrev && (
                            <>
                              <th className="!text-right">Avant</th>
                              <th className="!text-right">N-1</th>
                            </>
                          )}
                          <th>Statut</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sec.lines.map((l) => (
                          <tr key={l.label}>
                            <td className="min-w-[12rem]">{l.label}</td>
                            <td className="num text-right font-medium">{l.value}</td>
                            {hasPrev && (
                              <>
                                <td className="num text-right text-muted">{l.previous ?? "—"}</td>
                                <td className="num text-right text-muted" data-last-year>
                                  {l.lastYear ?? "—"}
                                </td>
                              </>
                            )}
                            <td className="text-xs text-muted">{l.note ?? ""}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  {sec.table && (
                    <table className={tableClass}>
                      <thead>
                        <tr>
                          {sec.table.columns.map((c, i) => (
                            <th key={c} className={i ? "!text-right" : undefined}>
                              {c}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {sec.table.rows.map((row, i) => (
                          <tr key={i}>
                            {row.map((c, j) => (
                              <td key={j} className={j ? "num text-right" : undefined}>
                                {c}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </Card>
              );
            })}
          </div>

          <div className="min-w-0 space-y-6">
            <Card className="min-w-0 space-y-3" id="personnaliser" data-report-customize>
              <h2 className="text-body font-semibold text-fg">Personnaliser le rapport</h2>
              <p className="text-xs text-muted">
                Cochez les indicateurs voulus et donnez-leur un rang (1 = en premier). Le public retire en plus les
                données confidentielles : les serveurs et la cuisine ne voient jamais le résultat, les charges ni la
                trésorerie. Aucun indicateur coché = rapport complet.
              </p>
              <form method="get" action="/rapports" className="space-y-3">
                <input type="hidden" name="e" value={q.scope.selection} />
                <input type="hidden" name="p" value={q.preset} />
                {q.preset === "perso" && (
                  <>
                    <input type="hidden" name="du" value={q.period.from} />
                    <input type="hidden" name="au" value={q.period.to} />
                  </>
                )}
                <div>
                  <Label htmlFor="rc-pub">Public</Label>
                  <Select
                    id="rc-pub"
                    name="public"
                    defaultValue={q.custom.audience ?? ""}
                    className="h-11 w-full lg:h-9"
                  >
                    <option value="">Sans filtre (vos droits)</option>
                    {REPORT_AUDIENCES.map((a) => (
                      <option key={a.code} value={a.code}>
                        {a.label}
                      </option>
                    ))}
                  </Select>
                </div>
                <fieldset className="min-w-0">
                  <legend className="mb-1.5 text-xs font-medium text-muted">Indicateurs et ordre</legend>
                  <ul className="space-y-1">
                    {REPORT_INDICATORS.map((i) => {
                      const at = chosen.indexOf(i.key);
                      return (
                        <li key={i.key} className="flex items-center gap-2" data-indicator={i.key}>
                          <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-sm lg:min-h-9">
                            <input
                              type="checkbox"
                              name="ind"
                              value={i.key}
                              defaultChecked={at >= 0}
                              className="h-4 w-4 shrink-0"
                            />
                            <span className="min-w-0">
                              {i.label}
                              {i.sensitive && <span className="ml-1 text-xs text-muted">(confidentiel)</span>}
                            </span>
                          </label>
                          <Input
                            type="number"
                            name={`rang_${i.key}`}
                            min={1}
                            max={REPORT_INDICATORS.length}
                            defaultValue={at >= 0 ? at + 1 : ""}
                            aria-label={`Rang : ${i.label}`}
                            className="h-11 w-16 shrink-0 px-2 text-center text-meta lg:h-9"
                          />
                        </li>
                      );
                    })}
                  </ul>
                </fieldset>
                <div className="flex flex-wrap gap-2">
                  <button type="submit" className={small}>
                    Voir l&apos;aperçu
                  </button>
                  {customized && (
                    <Link
                      href={`/rapports?${new URLSearchParams({ e: q.scope.selection, p: q.preset, ...(q.preset === "perso" ? { du: q.period.from, au: q.period.to } : {}) })}`}
                      className={`${small} inline-flex items-center`}
                    >
                      Rapport complet
                    </Link>
                  )}
                </div>
              </form>
            </Card>

            {exports.length > 0 && (
              <Card className="min-w-0 space-y-3">
                <h2 className="text-body font-semibold text-fg">Exports pour Excel</h2>
                <p className="text-xs text-muted">
                  Données de la période affichée : « Excel » donne un classeur .xlsx prêt à l'emploi (montants en
                  nombres), « CSV » un fichier texte (séparateur « ; ») pour le comptable ou un autre logiciel.
                </p>
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-1">
                  {exports.map((x) => (
                    <div
                      key={x.code}
                      className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-border bg-surface-2/60 p-3"
                      data-export={x.code}
                    >
                      <span className="min-w-0 flex-1 text-sm">{x.label}</span>
                      <a
                        href={`/rapports/export/${x.code}?${q.qs}${q.qs ? "&" : ""}format=xlsx`}
                        className={btn}
                        download
                        aria-label={`${x.label} au format Excel`}
                      >
                        <Sheet className="h-4 w-4" aria-hidden />
                        Excel
                      </a>
                      <a
                        href={`/rapports/export/${x.code}?${q.qs}`}
                        className={btn}
                        download
                        aria-label={`${x.label} au format CSV`}
                      >
                        CSV
                      </a>
                    </div>
                  ))}
                </div>
              </Card>
            )}

            {manage && (
              <Card className="min-w-0 space-y-4" id="envoi">
                <h2 className="text-body font-semibold text-fg">Envoi automatique par e-mail</h2>
                {!mail && (
                  <Alert tone="warning" title="Boîte d'envoi non configurée">
                    Configurez-la dans Équipe › E-mails : sans elle, aucun rapport ne part.
                  </Alert>
                )}
                {schedules.length === 0 ? (
                  <p className="text-sm text-muted">Aucun envoi programmé.</p>
                ) : (
                  <ul className="divide-y divide-border text-sm">
                    {schedules.map(({ s: x, establishment }) => (
                      <li key={x.id} className="flex flex-wrap items-center gap-2 py-2" data-schedule>
                        <span className="min-w-0 flex-1">
                          <span className="font-medium">{scheduleLabel(x)}</span>
                          <span className="block text-xs text-muted" data-schedule-kind={x.kind}>
                            {x.kind === "fermeture"
                              ? "Rapport de fermeture"
                              : x.kind === "groupe"
                                ? "Résumé du groupe"
                                : "Rapport de gestion"}{" "}
                            · {establishment ?? "Tous les établissements"} · {x.recipients.join(", ")}
                            {x.attachPdf ? " · PDF joint" : ""}
                            {x.notifyInApp ? " · notification" : ""}
                            {x.indicators?.length ? ` · ${pluriel(x.indicators.length, "indicateur")}` : ""}
                            {x.audience
                              ? ` · public : ${REPORT_AUDIENCES.find((a) => a.code === x.audience)?.label ?? x.audience}`
                              : ""}
                            {x.sendCondition ? ` · envoyé seulement si ${conditionLabel(x.sendCondition)}` : ""}
                            {x.lastSentAt ? ` · dernier envoi le ${stamp(x.lastSentAt)}` : ""}
                          </span>
                        </span>
                        <ActionForm
                          action={removeScheduleAction}
                          hidden={{ id: x.id }}
                          submit="Supprimer"
                          pending="…"
                          className="space-y-1"
                          buttonClass={`${small} text-danger hover:border-danger`}
                          confirm="Supprimer cet envoi automatique ?"
                        />
                      </li>
                    ))}
                  </ul>
                )}
                <ActionForm action={addScheduleAction} submit="Programmer l'envoi" pending="Enregistrement…" reset>
                  <div className="min-w-0">
                    <Label htmlFor="sc-k" required>
                      Type de rapport
                    </Label>
                    <Select id="sc-k" name="kind" defaultValue={preKind} className="h-11 w-full lg:h-9">
                      {REPORT_KINDS.filter((k) => k.code !== "groupe").map((k) => (
                        <option key={k.code} value={k.code}>
                          {k.code === "gestion"
                            ? "Gestion (période)"
                            : "Fermeture (un établissement, la veille, jours cochés)"}
                        </option>
                      ))}
                    </Select>
                    <p className="mt-1 text-xs text-muted">
                      Fermeture : choisissez « Chaque jour choisi » et un établissement ; le rapport porte sur la
                      journée de la veille.
                    </p>
                  </div>
                  <div>
                    <Label htmlFor="sc-n" required>
                      Nom du rapport
                    </Label>
                    <Input
                      id="sc-n"
                      name="name"
                      defaultValue={preKind === "fermeture" ? "Rapport de fermeture" : "Rapport de gestion"}
                      required
                      minLength={2}
                      maxLength={80}
                    />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="min-w-0">
                      <Label htmlFor="sc-f" required>
                        Fréquence
                      </Label>
                      <Select
                        id="sc-f"
                        name="frequency"
                        defaultValue={preKind === "fermeture" ? "daily" : "monthly"}
                        className="h-11 w-full lg:h-9"
                      >
                        {FREQUENCIES.map((f) => (
                          <option key={f.code} value={f.code}>
                            {f.code === "monthly" ? "Le 1er du mois (mois écoulé)" : f.label}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="min-w-0">
                      <Label htmlFor="sc-t" required>
                        Heure d&apos;envoi
                      </Label>
                      <Select id="sc-t" name="sendTime" defaultValue="07:00" className="h-11 w-full lg:h-9">
                        {SEND_TIMES.map((t) => (
                          <option key={t} value={t}>
                            {t.replace(":", " h ")}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>
                  <fieldset className="min-w-0">
                    <legend className="mb-1.5 text-xs font-medium text-muted">
                      Jours d&apos;envoi (seulement pour « chaque jour choisi » : le rapport porte sur la veille)
                    </legend>
                    <div className="flex flex-wrap gap-1">
                      {WEEKDAYS.map((w) => (
                        <label
                          key={w.n}
                          className="flex min-h-11 items-center gap-1.5 rounded-btn px-2 text-sm hover:bg-surface-2 lg:min-h-9"
                        >
                          <input
                            type="checkbox"
                            name="weekdays"
                            value={w.n}
                            defaultChecked={w.n <= 5}
                            className="h-4 w-4 shrink-0"
                          />
                          {w.short}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <div className="flex flex-wrap gap-x-4">
                    <label className="flex min-h-11 items-center gap-2 text-sm lg:min-h-9">
                      <input type="checkbox" name="attachPdf" defaultChecked className="h-4 w-4 shrink-0" />
                      Joindre le PDF
                    </label>
                    <label className="flex min-h-11 items-center gap-2 text-sm lg:min-h-9">
                      <input type="checkbox" name="notifyInApp" defaultChecked className="h-4 w-4 shrink-0" />
                      Notification dans ALTAIR
                    </label>
                  </div>
                  {many && (
                    <div>
                      <Label htmlFor="sc-e">Établissement</Label>
                      <Select id="sc-e" name="establishmentId" defaultValue={preEst} className="h-11 w-full lg:h-9">
                        <option value="">Tous les établissements</option>
                        {q.scope.establishments.map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                  )}
                  {!many && q.scope.establishments[0] && (
                    <input type="hidden" name="establishmentId" value={q.scope.establishments[0].id} />
                  )}
                  {chosen.length > 0 && <input type="hidden" name="indicators" value={chosen.join(",")} />}
                  {q.custom.audience && <input type="hidden" name="audience" value={q.custom.audience} />}
                  {customized && (
                    <p className="text-xs text-muted" data-schedule-custom>
                      Rapport de gestion : l&apos;envoi reprend la personnalisation affichée (
                      {pluriel(effective?.length ?? 0, "indicateur")}
                      {audienceLabel ? `, public ${audienceLabel}` : ""}).
                    </p>
                  )}
                  <fieldset className="min-w-0">
                    <legend className="mb-1.5 text-xs font-medium text-muted">
                      Envoyer seulement si (facultatif, rapport de gestion)
                    </legend>
                    <div className="grid grid-cols-[1fr_7rem] gap-2">
                      <Select
                        name="conditionIndicator"
                        aria-label="Indicateur de la condition"
                        defaultValue=""
                        className="col-span-2 h-11 w-full min-w-0 lg:h-9"
                      >
                        <option value="">Toujours envoyer</option>
                        {REPORT_INDICATORS.filter((i) => i.numeric).map((i) => (
                          <option key={i.key} value={i.key}>
                            {i.label}
                          </option>
                        ))}
                      </Select>
                      <Select
                        name="conditionOp"
                        aria-label="Sens de la condition"
                        defaultValue="lt"
                        className="h-11 w-full min-w-0 lg:h-9"
                      >
                        <option value="lt">est sous</option>
                        <option value="gt">est au-dessus de</option>
                      </Select>
                      <Input
                        name="conditionValue"
                        inputMode="decimal"
                        placeholder="ex. 30"
                        aria-label="Valeur de la condition"
                        className="h-11 lg:h-9"
                        maxLength={14}
                      />
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      Exemple : « Coût nourriture (%) est au-dessus de 32 ». Pourcentages en points, montants en euros
                      HT. Donnée manquante = pas d&apos;envoi (noté au journal).
                    </p>
                  </fieldset>
                  <div>
                    <Label htmlFor="sc-r" required>
                      Destinataires
                    </Label>
                    <Input
                      id="sc-r"
                      name="recipients"
                      placeholder="vous@exemple.fr, comptable@exemple.fr"
                      required
                      maxLength={800}
                    />
                    <p className="mt-1 text-xs text-muted">
                      Jusqu&apos;à 10 adresses, séparées par des virgules. Le rapport part à l&apos;heure choisie (à 15
                      minutes près), avec vos droits d&apos;accès. L&apos;arrêt d&apos;urgence des automatisations le
                      suspend aussi.
                    </p>
                  </div>
                </ActionForm>
              </Card>
            )}
          </div>
        </div>
      )}
    </>
  );
}

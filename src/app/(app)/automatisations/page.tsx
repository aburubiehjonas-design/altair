import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL, type Role } from "@/lib/auth/permissions";
import Link from "next/link";
import {
  ACTIONS,
  DEFAULT_MINUTES,
  SEVERITIES,
  TRIGGERS,
  TRIGGER_GROUPS,
  RUN_FROM_HOUR,
  RUN_UNTIL_HOUR,
  actionCardLabel,
  isDraftAction,
  triggerLabel,
  type RuleParams,
} from "@/lib/automations/rules";
import { automationsOverview, countPendingApprovals, members } from "@/lib/services/steering/automations";
import { DELAY_CHOICES, RULE_WEEKDAYS, advancedSummary, type RuleConditions } from "@/lib/automations/advanced";
import { activeMailConfig } from "@/lib/services/core/mail";
import { listEstablishments } from "@/lib/services/account/structure";
import { ActionForm } from "@/components/ui/action-form";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Select,
} from "@/components/ui/primitives";
import { deleteRuleAction, pauseAction, previewAction, saveRuleAction, toggleRuleAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Automatisations" };
const btn =
  "inline-flex h-11 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-9";
const stamp = (d: Date) =>
  d.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

function RuleFields({
  prefix,
  v,
  establishments,
  people,
  mail,
}: {
  prefix: string;
  mail: boolean;
  v: {
    name: string;
    trigger: string;
    minSeverity: string;
    establishmentId: string | null;
    recipientIds: string[];
    byEmail: boolean;
    action: string;
    params: RuleParams;
    conditions?: RuleConditions | null;
    delayMinutes?: number | null;
    approverId?: string | null;
  };
  establishments: { id: string; name: string }[];
  people: { id: string; name: string; role: string }[];
}) {
  const c = v.conditions ?? {};
  return (
    <div className="grid gap-4 @xl:grid-cols-2">
      <div className="@xl:col-span-2">
        <Label htmlFor={`${prefix}-name`} required>
          Nom
        </Label>
        <Input
          id={`${prefix}-name`}
          name="name"
          required
          defaultValue={v.name}
          placeholder="Ex. Prévenir le chef d'une rupture"
        />
      </div>
      <div>
        <Label htmlFor={`${prefix}-trigger`}>SI cette situation apparaît</Label>
        <Select id={`${prefix}-trigger`} name="trigger" defaultValue={v.trigger}>
          <optgroup label="Situations à surveiller (signalées chaque jour tant qu'elles durent)">
            {TRIGGERS.filter((t) => t.group === "alerte" || t.group === "commercial").map((t) => (
              <option key={t.code} value={t.code}>
                {t.label}
              </option>
            ))}
          </optgroup>
          {TRIGGER_GROUPS.filter((g) => g.code === "finance" || g.code === "evenement" || g.code === "pointage").map(
            (g) => (
              <optgroup key={g.code} label={g.label}>
                {TRIGGERS.filter((t) => t.group === g.code).map((t) => (
                  <option key={t.code} value={t.code}>
                    {t.label}
                  </option>
                ))}
              </optgroup>
            ),
          )}
        </Select>
      </div>
      <div>
        <Label htmlFor={`${prefix}-sev`}>Gravité</Label>
        <Select id={`${prefix}-sev`} name="minSeverity" defaultValue={v.minSeverity}>
          {SEVERITIES.map((t) => (
            <option key={t.code} value={t.code}>
              {t.label}
            </option>
          ))}
        </Select>
      </div>
      <div className="@xl:col-span-2">
        <Label htmlFor={`${prefix}-action`}>ALORS</Label>
        <Select id={`${prefix}-action`} name="action" defaultValue={v.action}>
          {ACTIONS.map((a) => (
            <option key={a.code} value={a.code}>
              {a.label}
              {a.triggers ? ` (si : ${a.triggers.map((t) => triggerLabel(t).toLowerCase()).join(", ")})` : ""}
            </option>
          ))}
        </Select>
        <p className="mt-1 text-xs text-muted">
          Un brouillon n&apos;est jamais commandé, envoyé ni payé : il attend qu&apos;une personne qui en a le droit le
          valide.
        </p>
      </div>
      <details
        className="@xl:col-span-2 rounded-xl border border-border bg-surface-2/60 px-3 py-2"
        open={!!(v.params.thresholdPct || v.params.minAmountEur || v.params.minutes)}
      >
        <summary className="cursor-pointer text-meta font-medium">
          Seuils (réglages ALTAIR, modifiables : ce ne sont pas des seuils légaux)
        </summary>
        <div className="mt-3 grid gap-3 @xl:grid-cols-3">
          <div className="min-w-0">
            <Label htmlFor={`${prefix}-pct`}>Seuil en %</Label>
            <Input
              id={`${prefix}-pct`}
              name="thresholdPct"
              inputMode="decimal"
              defaultValue={v.params.thresholdPct?.replace(".", ",") ?? ""}
              placeholder="Ex. 32,5"
            />
            <p className="mt-1 text-xs text-muted">
              Masse salariale (sinon le seuil de la paie ou du budget) ; coût nourriture (sinon l&apos;objectif du
              budget).
            </p>
          </div>
          <div className="min-w-0">
            <Label htmlFor={`${prefix}-eur`}>Montant minimal (€)</Label>
            <Input
              id={`${prefix}-eur`}
              name="minAmountEur"
              inputMode="decimal"
              defaultValue={v.params.minAmountEur?.replace(".", ",") ?? ""}
              placeholder="Ex. 150"
            />
            <p className="mt-1 text-xs text-muted">
              Écart de stock inexpliqué : obligatoire, aucun montant par défaut.
            </p>
          </div>
          <div className="min-w-0">
            <Label htmlFor={`${prefix}-min`}>Minutes</Label>
            <Input
              id={`${prefix}-min`}
              name="minutes"
              inputMode="numeric"
              defaultValue={v.params.minutes ?? ""}
              placeholder={`Ex. ${DEFAULT_MINUTES.retard}`}
            />
            <p className="mt-1 text-xs text-muted">
              Retard (défaut {DEFAULT_MINUTES.retard}), départ non pointé après la fin prévue (défaut{" "}
              {DEFAULT_MINUTES.sortie_manquante}), heures au-delà du planning (défaut {DEFAULT_MINUTES.heures_sup}).
            </p>
          </div>
        </div>
      </details>
      <div className="@xl:col-span-2">
        <Label htmlFor={`${prefix}-est`}>Établissement</Label>
        <Select id={`${prefix}-est`} name="establishmentId" defaultValue={v.establishmentId ?? ""}>
          <option value="">Tous</option>
          {establishments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </Select>
      </div>
      <fieldset className="min-w-0 @xl:col-span-2">
        <legend className="mb-1.5 text-xs font-medium text-muted">
          {isDraftAction(v.action)
            ? "Prévenir qu'un brouillon attend (seules les personnes qui ont le droit de le valider le voient)"
            : "ALORS prévenir (chacun ne reçoit que ce qu'il a le droit de voir)"}
        </legend>
        <div className="grid gap-1 @xl:grid-cols-2">
          {people.map((p) => (
            <label
              key={p.id}
              className="flex min-h-11 items-center gap-2 rounded-btn px-2 text-sm hover:bg-surface-2 lg:min-h-9"
            >
              <input
                type="checkbox"
                name="recipientIds"
                value={p.id}
                defaultChecked={v.recipientIds.includes(p.id)}
                className="h-4 w-4"
              />
              <span className="min-w-0 truncate">{p.name}</span>
              <span className="shrink-0 whitespace-nowrap text-xs text-muted">
                {ROLE_LABEL[p.role as Role] ?? p.role}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex min-h-11 items-center gap-2 text-sm @xl:col-span-2">
        <input type="checkbox" name="byEmail" defaultChecked={v.byEmail} className="h-4 w-4 shrink-0" />
        Aussi par e-mail{mail ? "" : " (la boîte d'envoi n'est pas configurée : seule la cloche sera utilisée)"}
      </label>
      <details
        className="@xl:col-span-2 rounded-xl border border-border bg-surface-2/60 px-3 py-2"
        data-advanced
        open={!!(c.weekdays?.length || c.hourFrom || c.keyword || v.delayMinutes || v.approverId)}
      >
        <summary className="cursor-pointer text-meta font-medium">Conditions, délai et validation (facultatif)</summary>
        <div className="mt-3 space-y-3">
          <fieldset className="min-w-0">
            <legend className="mb-1.5 text-xs font-medium text-muted">
              Seulement ces jours (aucun coché = tous les jours)
            </legend>
            <div className="flex flex-wrap gap-1">
              {RULE_WEEKDAYS.map((w) => (
                <label
                  key={w.n}
                  className="flex min-h-11 items-center gap-1.5 rounded-btn px-2 text-sm hover:bg-surface-2 lg:min-h-9"
                >
                  <input
                    type="checkbox"
                    name="condWeekdays"
                    value={w.n}
                    defaultChecked={!!c.weekdays?.includes(w.n)}
                    className="h-4 w-4"
                  />
                  {w.short}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-3 @xl:grid-cols-3">
            <div className="min-w-0">
              <Label htmlFor={`${prefix}-hf`}>De (heure de Paris)</Label>
              <Input id={`${prefix}-hf`} name="condHourFrom" type="time" step={900} defaultValue={c.hourFrom ?? ""} />
            </div>
            <div className="min-w-0">
              <Label htmlFor={`${prefix}-ht`}>À</Label>
              <Input id={`${prefix}-ht`} name="condHourTo" type="time" step={900} defaultValue={c.hourTo ?? ""} />
            </div>
            <div className="min-w-0">
              <Label htmlFor={`${prefix}-kw`}>Contient le mot</Label>
              <Input
                id={`${prefix}-kw`}
                name="condKeyword"
                maxLength={60}
                defaultValue={c.keyword ?? ""}
                placeholder="Ex. chambre froide"
              />
            </div>
          </div>
          <p className="text-xs text-muted">
            Une plage « 22:00 → 02:00 » passe minuit. Le mot est cherché dans le titre et le détail de la situation,
            sans tenir compte des accents ni des majuscules.
          </p>
          <div className="grid gap-3 @xl:grid-cols-2">
            <div className="min-w-0">
              <Label htmlFor={`${prefix}-delay`}>Délai avant de prévenir</Label>
              <Select id={`${prefix}-delay`} name="delayMinutes" defaultValue={String(v.delayMinutes ?? 0)}>
                {DELAY_CHOICES.map((d) => (
                  <option key={d.minutes} value={d.minutes}>
                    {d.label}
                  </option>
                ))}
              </Select>
              <p className="mt-1 text-xs text-muted">
                La situation doit durer au moins ce temps (vérifié toutes les 15 minutes) ; réglée entre-temps, personne
                n&apos;est dérangé.
              </p>
            </div>
            {!isDraftAction(v.action) && (
              <div className="min-w-0">
                <Label htmlFor={`${prefix}-appr`}>Validation avant de prévenir</Label>
                <Select id={`${prefix}-appr`} name="approverId" defaultValue={v.approverId ?? ""}>
                  <option value="">Sans validation</option>
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
                <p className="mt-1 text-xs text-muted">
                  Cette personne reçoit d&apos;abord la situation (avec ses propres droits) et décide : valider prévient
                  les destinataires, refuser demande un motif.
                </p>
              </div>
            )}
          </div>
        </div>
      </details>
    </div>
  );
}

export default async function AutomationsPage() {
  const s = await requirePage("automations.manage");
  const o = await automationsOverview(s.ctx);
  const people = await members(s.ctx);
  const ests = (await listEstablishments(s.ctx)).map((r) => ({ id: r.e.id, name: r.e.name }));
  const mail = !!(await activeMailConfig(s.ctx.organizationId));
  const toApprove = await countPendingApprovals(s.ctx);
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? "Ancien membre";
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Système"
        title="Automatisations"
        description={`SI une situation apparaît, ALORS ALTAIR prévient ou prépare un brouillon ; rien n'est commandé, envoyé ni payé sans validation. Les règles tournent toutes les 15 minutes de ${RUN_FROM_HOUR} h à ${RUN_UNTIL_HOUR} h ; une situation n'est signalée qu'une fois par jour et par personne.`}
      />

      <div className="mb-6">
        {o.state.paused ? (
          <Card className="border-danger/60">
            <Alert tone="danger" title="Arrêt d'urgence actif : aucune automatisation ne tourne.">
              {o.state.pausedReason ? `Motif : ${o.state.pausedReason}` : null}
              {o.state.pausedAt ? ` (depuis le ${stamp(o.state.pausedAt)})` : ""}
            </Alert>
            <ActionForm
              action={pauseAction}
              hidden={{ paused: "0" }}
              submit="Relancer les automatisations"
              buttonClass={`${btn} mt-3`}
            />
          </Card>
        ) : (
          <Card>
            <CardTitle hint="Coupe immédiatement toutes les règles (signalements, brouillons) et les rapports programmés, sans les supprimer. Utile si une règle prévient trop ou à tort.">
              Arrêt d&apos;urgence
            </CardTitle>
            <ActionForm
              action={pauseAction}
              hidden={{ paused: "1" }}
              submit="Tout arrêter maintenant"
              confirm="Arrêter toutes les automatisations ?"
              buttonClass="inline-flex h-11 items-center rounded-btn bg-danger px-4 text-sm font-semibold text-white shadow-xs hover:brightness-110 disabled:opacity-50 max-sm:w-full max-sm:justify-center lg:h-10"
              className="flex flex-wrap items-end gap-2 space-y-0! [&>div:last-child]:basis-full [&>div:last-child:empty]:-mt-2"
            >
              <div className="min-w-0 flex-1 basis-full sm:basis-0">
                <Label htmlFor="stop-reason" required>
                  Motif
                </Label>
                <Input
                  id="stop-reason"
                  name="reason"
                  required
                  minLength={3}
                  placeholder="Ex. trop de messages pendant l'inventaire"
                />
              </div>
            </ActionForm>
          </Card>
        )}
      </div>

      <Card className="mb-6" data-drafts-card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-body font-semibold text-fg">Brouillons à valider ({o.pendingDrafts})</p>
            <p className="text-xs text-muted">
              Bons de commande, demandes d&apos;avoir et demandes d&apos;intervention préparés par les règles : rien
              n&apos;existe dans les modules avant validation.
            </p>
          </div>
          <Link href="/automatisations/brouillons" className={btn}>
            Voir les brouillons
          </Link>
        </div>
        <div
          className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3"
          data-approvals-card
        >
          <div className="min-w-0">
            <p className="text-body font-semibold text-fg">Situations à valider ({toApprove})</p>
            <p className="text-xs text-muted">
              Règles avec validation : les destinataires ne sont prévenus qu&apos;après votre accord.
            </p>
          </div>
          <Link href="/automatisations/validations" className={btn}>
            Voir mes validations
          </Link>
        </div>
      </Card>

      <div className="grid gap-6 xl:grid-cols-2">
        <div className="min-w-0 space-y-4">
          {o.rules.length === 0 ? (
            <EmptyState title="Aucune règle">
              Exemples : prévenir le chef quand un produit passe sous le minimum, la direction d&apos;une non-conformité
              HACCP, le gérant d&apos;une relance commerciale du jour.
            </EmptyState>
          ) : (
            o.rules.map((r) => (
              <Card key={r.id} data-rule={r.name}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-body font-semibold text-fg">{r.name}</p>
                    <p className="text-xs text-muted">
                      SI {triggerLabel(r.trigger).toLowerCase()}
                      {r.minSeverity === "danger" ? " (urgent seulement)" : ""} ·{" "}
                      {r.establishmentName ?? "tous les établissements"}
                    </p>
                    <p className="text-xs text-muted">
                      {isDraftAction(r.action)
                        ? `ALORS ${actionCardLabel(r.action)} · prévenir ${r.recipientIds.map(nameOf).join(", ")}`
                        : `ALORS prévenir ${r.recipientIds.map(nameOf).join(", ")}`}
                      {r.byEmail ? " · cloche et e-mail" : " · cloche"}
                      {r.lastTriggeredAt ? ` · dernier déclenchement le ${stamp(r.lastTriggeredAt)}` : ""}
                    </p>
                    {advancedSummary(r, r.approverId ? nameOf(r.approverId) : null).length > 0 && (
                      <p className="text-xs text-muted" data-rule-advanced>
                        {advancedSummary(r, r.approverId ? nameOf(r.approverId) : null).join(" · ")}
                      </p>
                    )}
                  </div>
                  <Badge tone={r.enabled && !o.state.paused ? "success" : "neutral"}>
                    {!r.enabled ? "En pause" : o.state.paused ? "Arrêt d'urgence" : "Active"}
                  </Badge>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <ActionForm
                    action={previewAction}
                    hidden={{ id: r.id }}
                    submit="Voir ce qu'elle signalerait"
                    pending="Calcul…"
                    buttonClass={btn}
                    className="contents space-y-0! [&>div:last-child]:order-last [&>div:last-child]:basis-full [&>div:last-child:empty]:-mt-2"
                  />
                  <ActionForm
                    action={toggleRuleAction}
                    hidden={{ id: r.id, on: r.enabled ? "0" : "1" }}
                    submit={r.enabled ? "Mettre en pause" : "Réactiver"}
                    buttonClass={btn}
                    className="space-y-0!"
                  />
                  <ActionForm
                    action={deleteRuleAction}
                    hidden={{ id: r.id }}
                    submit="Supprimer"
                    confirm="Supprimer cette règle ?"
                    buttonClass={`${btn} text-danger hover:border-danger/40`}
                    className="space-y-0!"
                  />
                </div>
                <details className="@container mt-2">
                  <summary className="-ml-3 inline-flex h-11 cursor-pointer list-none items-center rounded-btn px-3 text-sm font-semibold text-accent hover:bg-accent-soft lg:h-9 [&::-webkit-details-marker]:hidden">
                    Modifier
                  </summary>
                  <ActionForm
                    action={saveRuleAction}
                    hidden={{ id: r.id }}
                    submit="Enregistrer"
                    buttonClass={btn}
                    className="mt-3"
                  >
                    <RuleFields
                      prefix={`r-${r.id.slice(0, 8)}`}
                      v={r}
                      establishments={ests}
                      people={people}
                      mail={mail}
                    />
                  </ActionForm>
                </details>
              </Card>
            ))
          )}
        </div>
        <div className="min-w-0 space-y-6">
          <Card className="@container">
            <CardTitle>Nouvelle règle</CardTitle>
            <ActionForm
              action={saveRuleAction}
              reset
              submit="Créer la règle"
              buttonClass="inline-flex h-11 items-center rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white disabled:opacity-50 lg:h-10"
            >
              <RuleFields
                prefix="new"
                v={{
                  name: "",
                  trigger: "stock",
                  minSeverity: "warning",
                  establishmentId: null,
                  recipientIds: [s.ctx.userId],
                  byEmail: false,
                  action: "notify",
                  params: {},
                }}
                establishments={ests}
                people={people}
                mail={mail}
              />
            </ActionForm>
          </Card>
          <Card>
            <CardTitle hint={`${pluriel(o.last7Days, "signalement")} sur 7 jours.`}>Journal</CardTitle>
            {o.runs.length === 0 ? (
              <p className="text-sm text-muted">Rien n&apos;a encore été signalé.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {o.runs.map((x) => (
                  <li key={x.run.id}>
                    <p className="text-xs text-muted">
                      {stamp(x.run.createdAt)} · {x.rule} → {x.who}
                      {x.run.emailed ? " (e-mail)" : ""}
                    </p>
                    <p>{x.run.title}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}

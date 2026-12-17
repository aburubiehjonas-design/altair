import Link from "next/link";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { KIND_LABEL, setupGuide, type GuideStatus, type GuideStep } from "@/lib/services/account/setup-guide";
import { ESTABLISHMENT_KINDS } from "@/lib/compliance/rules";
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
  buttonClass,
} from "@/components/ui/primitives";
import { quickSetupAction, skipStepAction } from "./actions";
import { menuCandidates, supplierCandidates } from "@/lib/services/account/setup-autofill";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Configuration guidée" };
const DAYS = [
  [1, "Lun"],
  [2, "Mar"],
  [3, "Mer"],
  [4, "Jeu"],
  [5, "Ven"],
  [6, "Sam"],
  [7, "Dim"],
] as const;

const STATUS: Record<GuideStatus, { label: string; tone: "success" | "neutral" | "warning" | "info"; mark: string }> = {
  done: { label: "fait", tone: "success", mark: "✓" },
  skipped: { label: "pas concerné", tone: "neutral", mark: "–" },
  todo: { label: "à faire", tone: "warning", mark: "" },
  awaiting_api: { label: "en attente d'accès", tone: "info", mark: "…" },
  awaiting_validation: { label: "en attente de validation", tone: "info", mark: "…" },
};

function StepRow({ step, next }: { step: GuideStep; next: boolean }) {
  const st = STATUS[step.status];
  const finished = step.status === "done" || step.status === "skipped";
  return (
    <li
      data-step={step.key}
      data-status={step.status}
      className={`flex flex-wrap items-start gap-x-3 gap-y-2.5 rounded-xl border px-4 py-3 ${next ? "border-accent bg-accent-soft/40" : "border-border"}`}
    >
      <span
        aria-hidden
        className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border text-xs ${step.status === "done" ? "border-success bg-success/12 text-success" : "border-border text-muted"}`}
      >
        {st.mark}
      </span>
      <div className="min-w-0 grow basis-[calc(100%-2.25rem)] sm:basis-0">
        <p className={`text-sm ${finished ? "text-muted" : "text-fg"}`}>
          {step.spec !== null && <span className="mr-1 text-xs text-muted">{step.spec}.</span>}
          {step.label}
          {step.optional && step.status === "todo" && <Badge className="ml-2">facultatif</Badge>}
        </p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">{step.hint}</p>
        {step.missing.length > 0 && step.status === "todo" && (
          <ul className="mt-1 list-disc pl-4 text-xs text-warning">
            {step.missing.slice(0, 6).map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 max-sm:pl-8">
        <Badge tone={st.tone}>{st.label}</Badge>
        {step.href && step.status !== "awaiting_api" && !finished && (
          <Link href={step.href} className={buttonClass(next ? "primary" : "secondary", "sm")}>
            {next ? "Commencer" : "Ouvrir"}
          </Link>
        )}
        {step.skippable && step.status === "todo" && (
          <form action={skipStepAction}>
            <input type="hidden" name="key" value={step.key} />
            <input type="hidden" name="skip" value="1" />
            <button
              type="submit"
              className="inline-flex h-8 items-center rounded-btn px-2.5 text-xs font-medium text-muted hover:bg-surface-2 hover:text-fg"
            >
              Pas concerné
            </button>
          </form>
        )}
        {step.status === "skipped" && (
          <form action={skipStepAction}>
            <input type="hidden" name="key" value={step.key} />
            <input type="hidden" name="skip" value="0" />
            <button
              type="submit"
              className="inline-flex h-8 items-center rounded-btn px-2.5 text-xs font-medium text-muted hover:bg-surface-2 hover:text-fg"
            >
              Annuler
            </button>
          </form>
        )}
      </div>
    </li>
  );
}

export default async function ConfigurationPage() {
  const s = await requirePage("structure.manage");
  const g = await setupGuide(s.ctx);
  const canHours = hasPermission(s.ctx, "reservations.settings");
  const all = g.done === g.total;
  // Remplissage automatique : ce qu'ALTAIR a déjà trouvé dans les données reçues (ventes importées, Pennylane).
  const [menu, suppliers] = await Promise.all([
    hasPermission(s.ctx, "recipes.manage") && s.ctx.establishmentIds === null
      ? menuCandidates(s.ctx)
      : Promise.resolve([]),
    hasPermission(s.ctx, "purchases.manage") ? supplierCandidates(s.ctx) : Promise.resolve([]),
  ]);
  return (
    <>
      <PageHeader
        eyebrow={s.org.name}
        title="Configuration guidée"
        description="Les étapes pour que vos tableaux de bord affichent vos vrais chiffres. Chacune se coche toute seule une fois les informations saisies ; rien n'est coché à la main."
      />
      <Card className="mb-6" data-setup-progress>
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm font-semibold">
            <span className="num text-h2 font-bold leading-none tracking-[-0.035em]">{g.percent} %</span>{" "}
            <span className="text-muted">configuré</span>
          </p>
          <p className="text-xs text-muted">
            {pluriel(g.done, "étape")} sur {g.total}
          </p>
        </div>
        <div
          className="mb-4 h-2 overflow-hidden rounded-full bg-surface-3"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={g.percent}
          aria-label="Progression de la configuration"
        >
          <div className="h-full rounded-full bg-accent" style={{ width: `${g.percent}%` }} />
        </div>
        {all || !g.next ? (
          <Alert tone="success" title="Configuration terminée.">
            Vos indicateurs se rempliront au fil de vos saisies et imports. Les connexions en attente d&apos;accès
            s&apos;activeront dès qu&apos;elles seront disponibles.
          </Alert>
        ) : (
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/40 bg-accent-soft/40 p-4"
            data-next-step={g.next.key}
          >
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">Prochaine étape</p>
              <p className="text-body font-semibold text-fg">{g.next.label}</p>
              {g.next.missing.length > 0 && (
                <p className="text-xs text-muted">{g.next.missing.slice(0, 3).join(" · ")}</p>
              )}
            </div>
            {g.next.href ? (
              <Link href={g.next.href} className={buttonClass()}>
                Commencer
              </Link>
            ) : (
              <a href="#reglage-express" className={buttonClass()}>
                Régler ci-dessous
              </a>
            )}
          </div>
        )}
      </Card>

      {(menu.length > 0 || suppliers.length > 0) && (
        <Card className="mb-6" data-autofill>
          <CardTitle hint="Trouvé dans les données déjà reçues : vous cochez et validez, rien n'est créé sans vous.">
            Remplissage automatique
          </CardTitle>
          <ul className="space-y-2 text-sm">
            {menu.length > 0 && (
              <li className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <b className="num">{menu.length}</b> produit(s) vendu(s) dans vos ventes importées peuvent former
                  votre carte.
                </span>
                <Link href="/configuration/carte" className={buttonClass("primary", "sm")}>
                  Créer la carte
                </Link>
              </li>
            )}
            {suppliers.length > 0 && (
              <li className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <b className="num">{suppliers.length}</b> fournisseur(s) trouvé(s) dans vos factures Pennylane.
                </span>
                <Link href="/configuration/fournisseurs" className={buttonClass("primary", "sm")}>
                  Créer les fournisseurs
                </Link>
              </li>
            )}
          </ul>
        </Card>
      )}

      {g.establishments.length === 0 ? (
        <div className="mb-6">
          <EmptyState
            title="Aucun établissement"
            action={
              <Link className={buttonClass()} href="/administration">
                Créer une société et un établissement
              </Link>
            }
          >
            Commencez par votre société et votre établissement : les autres étapes en dépendent.
          </EmptyState>
        </div>
      ) : (
        <section id="reglage-express" className="mb-6 grid items-start gap-4 lg:grid-cols-2">
          {g.establishments.map((e) => (
            <Card key={e.id} data-quick-setup={e.id}>
              <CardTitle
                hint={
                  e.hasHours
                    ? "Horaires déjà réglés : modifiez-les dans Réservations > Horaires."
                    : "Type d'établissement et horaires d'ouverture en une fois."
                }
              >
                Réglage express · {e.name}
              </CardTitle>
              <ActionForm action={quickSetupAction} hidden={{ establishmentId: e.id }} submit="Enregistrer">
                <div>
                  <Label htmlFor={`kind-${e.id}`}>Type d&apos;établissement</Label>
                  <Select id={`kind-${e.id}`} name="kind" defaultValue={e.kind}>
                    {ESTABLISHMENT_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {KIND_LABEL[k]}
                      </option>
                    ))}
                  </Select>
                </div>
                {!e.hasHours && canHours && (
                  <fieldset className="min-w-0 space-y-3">
                    <legend className="mb-1.5 text-meta font-medium text-fg/90">Jours d&apos;ouverture</legend>
                    <div className="flex flex-wrap gap-2">
                      {DAYS.map(([n, l]) => (
                        <label
                          key={n}
                          className="flex items-center gap-1.5 rounded-btn border border-border bg-surface px-2.5 py-1.5 text-xs font-medium"
                        >
                          <input type="checkbox" name="weekdays" value={n} defaultChecked={n <= 6} />
                          {l}
                        </label>
                      ))}
                    </div>
                    {(
                      [
                        ["lunch", "Service du midi", "12:00", "14:00"],
                        ["dinner", "Service du soir", "19:00", "22:00"],
                      ] as const
                    ).map(([k, l, a, b]) => (
                      <div
                        key={k}
                        className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[9.5rem_minmax(0,1fr)_minmax(0,1fr)] [&>div]:min-w-0"
                      >
                        <label className="col-span-2 flex items-center gap-2 text-sm sm:col-span-1 sm:h-10">
                          <input type="checkbox" name={k} defaultChecked />
                          {l}
                        </label>
                        <div>
                          <Label htmlFor={`${k}From-${e.id}`}>Première arrivée</Label>
                          <Input id={`${k}From-${e.id}`} name={`${k}From`} type="time" defaultValue={a} />
                        </div>
                        <div>
                          <Label htmlFor={`${k}To-${e.id}`}>Dernière arrivée</Label>
                          <Input id={`${k}To-${e.id}`} name={`${k}To`} type="time" defaultValue={b} />
                        </div>
                      </div>
                    ))}
                    <p className="text-xs text-muted">
                      Créneaux de 30 minutes, sans limite de couverts : à affiner ensuite dans{" "}
                      <Link className="underline" href="/reservations/horaires">
                        Horaires et capacité
                      </Link>
                      .
                    </p>
                  </fieldset>
                )}
              </ActionForm>
            </Card>
          ))}
        </section>
      )}

      <div className="space-y-6">
        {g.phases.map((p, i) => {
          const finished = p.steps.filter((x) => x.status === "done" || x.status === "skipped").length;
          return (
            <Card key={p.key} data-phase={p.key}>
              <CardTitle hint={`${finished} sur ${p.steps.length}`}>
                {i + 1}. {p.label}
              </CardTitle>
              <ol className="space-y-2">
                {p.steps.map((x) => (
                  <StepRow key={x.key} step={x} next={g.next?.key === x.key} />
                ))}
              </ol>
            </Card>
          );
        })}
      </div>
    </>
  );
}

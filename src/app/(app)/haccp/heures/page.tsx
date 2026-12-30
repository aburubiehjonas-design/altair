import { OpenedSince } from "@/components/ui/opened-since";
import type { Metadata } from "next";
import Link from "next/link";
import { pathHidden, viewOf } from "@/lib/modules/packs";
import { fermeturesHint } from "@/lib/haccp/fermetures-hint";
import { requirePage } from "@/lib/auth/session";
import { listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { cleaningPlan } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { listChecklistTemplates } from "@/lib/services/haccp/haccp-listes-controle";
import { ALERT_CHOICES, getHaccpDaySettings } from "@/lib/services/haccp/haccp-now";
import {
  avisHeures,
  DEFAULT_DUE_BY,
  DEFAULT_READING_TIMES,
  effectiveDueBy,
  heure,
  readingSlots,
} from "@/lib/haccp/now";
import { ActionForm } from "@/components/ui/action-form";
import { buttonClass, Card, CardTitle, EmptyState, Input, Label, PageHeader, Select } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import {
  removeClosureAction,
  saveClosedWeekdaysAction,
  saveClosureAction,
  saveHaccpDaySettingsAction,
  saveWitnessSamplesAction,
} from "../actions";
import { pluriel } from "@/lib/format/pluriel";

const frDay = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const WEEKDAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];

export const metadata: Metadata = { title: "Heures et rappels HACCP" };

/**
 * Heures et rappels (v0.383, lot A) : à quelle heure l'équipe fait ses tournées de relevés, et combien de temps après
 * l'heure limite le responsable est prévenu sur son téléphone. Les heures limites du nettoyage et des listes de contrôle
 * se règlent sur chaque poste et chaque liste ; cette page dit lesquels n'en ont pas.
 */
export default async function HaccpHoursPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const [settings, equipment, plan, lists] = est
    ? await Promise.all([
        getHaccpDaySettings(s.ctx, est.id),
        listEquipment(s.ctx, [est.id]),
        cleaningPlan(s.ctx, est.id),
        listChecklistTemplates(s.ctx, est.id),
      ])
    : [null, [], [], []];
  // Offre sans planning : l'autre choix se lit pour ce qu'il fait, ouvert tous les jours (C01-185).
  const vue = viewOf(s.org!);
  const sansPlanning = pathHidden("/planning", vue);
  const tracked = equipment.filter((e) => e.tempTracked && !e.archivedAt);
  // H-20 : les tâches sans heure prennent une heure automatique (ouverture 11 h, fermeture 23 h 30, le reste à l'heure ci-dessous).
  const fallback = settings?.defaultDueBy ?? DEFAULT_DUE_BY;
  const auto = [
    ...plan.flatMap((z) =>
      z.tasks.filter((t) => !t.dueBy).map((t) => ({ name: t.name, due: effectiveDueBy(null, t.name, fallback) })),
    ),
    ...lists
      .filter((l) => !l.template.dueBy)
      .map((l) => ({ name: l.template.name, due: effectiveDueBy(null, l.template.name, fallback) })),
  ];
  const autoOther = auto.filter((a) => a.due !== fallback);
  const times = settings?.readingTimes.length
    ? settings.readingTimes
    : // Compte neuf : les équipements proposés demandent deux relevés par jour (C07-204).
      DEFAULT_READING_TIMES[tracked.length ? Math.max(...tracked.map((e) => e.readingsPerDay)) : 2]!;
  const avis = avisHeures(
    settings?.readingTimes ?? [],
    tracked.map((e) => e.readingsPerDay),
  );
  const alert = settings?.alertAfterMinutes === null ? "off" : String(settings?.alertAfterMinutes ?? 30);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Heures et jours"
        description="Heures des relevés, jours d'ouverture, rappel en cas d'oubli."
        actions={
          <EstablishmentPicker action="/haccp/heures" establishments={scope.establishments} selected={est?.id ?? ""} />
        }
      />
      {!est || !settings ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="colonnes-heures space-y-5">
          <Card>
            <CardTitle>Heures des relevés</CardTitle>
            <ActionForm action={saveHaccpDaySettingsAction} submit="Enregistrer" hidden={{ establishmentId: est.id }}>
              <OpenedSince />
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i}>
                    <Label htmlFor={`rt${i}`}>{`Relevé ${i + 1}`}</Label>
                    <Input
                      id={`rt${i}`}
                      name="readingTime"
                      type="time"
                      step={300}
                      defaultValue={times[i] ?? ""}
                      className="h-12"
                    />
                  </div>
                ))}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="alertAfterMinutes">Me prévenir si oublié</Label>
                  <Select id="alertAfterMinutes" name="alertAfterMinutes" defaultValue={alert} className="h-12">
                    {ALERT_CHOICES.map((m) => (
                      <option key={m} value={m}>
                        {m < 60 ? `${m} min après` : `${m / 60} h après`}
                      </option>
                    ))}
                    <option value="off">Jamais</option>
                  </Select>
                  <p className="mt-1 text-xs text-muted">
                    Sur le téléphone des responsables HACCP, une fois par oubli.
                  </p>
                </div>
                <div data-default-due>
                  <Label htmlFor="defaultDueBy">Nettoyage et listes sans heure&nbsp;: avant</Label>
                  <Input
                    id="defaultDueBy"
                    name="defaultDueBy"
                    type="time"
                    step={300}
                    defaultValue={fallback}
                    className="h-12"
                  />
                  <p className="mt-1 text-xs text-muted">
                    {auto.length
                      ? `${pluriel(auto.length - autoOther.length, "tâche")} à cette heure.`
                      : plan.some((z) => z.tasks.length) || lists.length
                        ? "Toutes les tâches ont leur heure."
                        : "Aucune tâche de nettoyage ni liste pour l'instant."}
                    {autoOther.length > 0 && ` Ouverture avant 11 h, fermeture avant 23 h 30 (${autoOther.length}).`}
                  </p>
                </div>
              </div>
            </ActionForm>
          </Card>
          {/* H-06 : jours d'ouverture réglés une fois ; sinon le planning décide (un jour sans personne au planning est fermé). */}
          <Card data-closed-days>
            <CardTitle hint="Les jours fermés, rien n'est attendu ni rappelé. Sur la tablette, « On est ouvert » rouvre une journée.">
              Jours d&apos;ouverture
            </CardTitle>
            <ActionForm action={saveClosedWeekdaysAction} submit="Enregistrer" hidden={{ establishmentId: est.id }}>
              <OpenedSince />
              <fieldset className="grid gap-2 sm:grid-cols-2" data-mode-jours>
                <legend className="sr-only">Comment savoir si l&apos;établissement est ouvert</legend>
                <label className="flex min-h-12 items-center gap-3 rounded-xl border border-border px-3 py-2">
                  <input
                    type="radio"
                    name="mode"
                    value="planning"
                    defaultChecked={settings.closedWeekdays === null}
                    className="h-5 w-5"
                  />
                  {sansPlanning ? "Tous les jours" : "Selon le planning"}
                </label>
                <label className="flex min-h-12 items-center gap-3 rounded-xl border border-border px-3 py-2">
                  <input
                    type="radio"
                    name="mode"
                    value="fixe"
                    data-choix="fixe"
                    defaultChecked={settings.closedWeekdays !== null}
                    className="h-5 w-5"
                  />
                  Jours fixes
                </label>
              </fieldset>
              {/* Cocher « Lundi » en laissant « Selon le planning » disait « Enregistré » sans rien garder (C01-185). */}
              <fieldset className="hidden [[data-mode-jours]:has([data-choix=fixe]:checked)~&]:block" data-jours-fermes>
                <legend className="mb-2 text-sm font-medium">Fermé le</legend>
                <div className="flex flex-wrap gap-2">
                  {WEEKDAYS.map((d, i) => (
                    <label
                      key={d}
                      className="flex min-h-11 items-center gap-2 rounded-full border border-border px-3 text-sm has-[:checked]:border-danger/50 has-[:checked]:bg-danger/6"
                    >
                      <input
                        type="checkbox"
                        name="closed"
                        value={i}
                        defaultChecked={settings.closedWeekdays?.includes(i) ?? false}
                        className="h-4 w-4"
                      />
                      {d}
                    </label>
                  ))}
                </div>
              </fieldset>
            </ActionForm>
          </Card>
          {/* HACCP-01 : congés, travaux, jour férié ; « On est ouvert » sur la tablette rouvre quand même la journée. */}
          <Card data-closures>
            <CardTitle hint={fermeturesHint(vue)}>Fermetures exceptionnelles</CardTitle>
            {settings.closures.length > 0 && (
              <ul className="mb-4 divide-y divide-border/60 text-sm">
                {settings.closures.map((c) => (
                  <li key={c.from} className="flex flex-wrap items-center justify-between gap-2 py-2" data-closure>
                    <span>
                      <span className="font-medium">
                        {c.from === c.to ? `Le ${frDay(c.from)}` : `Du ${frDay(c.from)} au ${frDay(c.to)}`}
                      </span>
                      {c.label && <span className="text-muted"> · {c.label}</span>}
                    </span>
                    <ActionForm
                      action={removeClosureAction}
                      submit="Retirer"
                      confirm="Retirer cette fermeture ? Les contrôles HACCP de ces jours seront de nouveau attendus."
                      quoi={c.from === c.to ? `le ${frDay(c.from)}` : `du ${frDay(c.from)} au ${frDay(c.to)}`}
                      buttonClass={buttonClass("ghost", "sm")}
                      hidden={{ establishmentId: est.id, from: c.from }}
                    />
                  </li>
                ))}
              </ul>
            )}
            <ActionForm action={saveClosureAction} submit="Ajouter" hidden={{ establishmentId: est.id }}>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div>
                  <Label htmlFor="closure-from">Du</Label>
                  <Input id="closure-from" name="from" type="date" required className="h-12" />
                </div>
                <div>
                  <Label htmlFor="closure-to">Au (inclus)</Label>
                  <Input id="closure-to" name="to" type="date" className="h-12" />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <Label htmlFor="closure-label">Motif</Label>
                  <Input id="closure-label" name="label" maxLength={80} placeholder="Congés d'été" className="h-12" />
                </div>
              </div>
            </ActionForm>
          </Card>
          <Card data-witness-option>
            <CardTitle hint="Pour le traiteur et les banquets : échantillon gardé 5 jours entre 0 et 3 °C.">
              Plats témoins
            </CardTitle>
            <ActionForm action={saveWitnessSamplesAction} submit="Enregistrer" hidden={{ establishmentId: est.id }}>
              <label className="flex min-h-12 items-center gap-3 rounded-xl border border-border px-3 py-2">
                <input
                  type="checkbox"
                  name="witnessSamples"
                  defaultChecked={settings.witnessSamples}
                  className="h-5 w-5"
                />
                Proposer les plats témoins dans Étiquettes
              </label>
            </ActionForm>
          </Card>
          <Card>
            <CardTitle>Par équipement</CardTitle>
            {avis && (
              <p className="mb-3 text-sm text-warning" data-avis-heures>
                À vérifier&nbsp;: {avis}
              </p>
            )}
            {tracked.length ? (
              <ul className="divide-y divide-border/60 text-sm">
                {tracked.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="font-medium">{e.name}</span>
                    <span className="text-muted">
                      {readingSlots(settings.readingTimes, e.readingsPerDay)
                        .map((t) => heure(t))
                        .join(" · ")}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">
                Aucun équipement suivi.{" "}
                <Link href={`/haccp/equipements?e=${est.id}`} className="text-accent underline underline-offset-2">
                  Ajouter un équipement
                </Link>
              </p>
            )}
          </Card>
        </div>
      )}
    </>
  );
}

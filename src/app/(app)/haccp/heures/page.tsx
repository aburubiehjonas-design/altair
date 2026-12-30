import { OpenedSince } from "@/components/ui/opened-since";
import type { Metadata } from "next";
import Link from "next/link";
import { viewOf } from "@/lib/modules/packs";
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
import { Card, CardTitle, EmptyState, Input, Label, PageHeader, Select } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { saveHaccpDaySettingsAction, saveWitnessSamplesAction } from "../actions";
import { pluriel } from "@/lib/format/pluriel";
import { JoursEtFermetures } from "./jours";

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
  const vue = viewOf(s.org!);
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
          <JoursEtFermetures establishmentId={est.id} settings={settings} vue={vue} />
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

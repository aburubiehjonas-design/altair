import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listEquipment } from "@/lib/services/haccp";
import { cleaningPlan, listChecklistTemplates } from "@/lib/services/haccp-routines";
import { ALERT_CHOICES, getHaccpDaySettings } from "@/lib/services/haccp-now";
import { DEFAULT_READING_TIMES, readingSlots } from "@/lib/haccp/now";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, EmptyState, Input, Label, PageHeader, Select } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "../ui";
import { saveClosedWeekdaysAction, saveHaccpDaySettingsAction } from "../actions";

const WEEKDAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];

export const metadata: Metadata = { title: "Heures et rappels HACCP" };

/**
 * Heures et rappels (v0.383, lot A) : à quelle heure l'équipe fait ses tournées de relevés, et combien de temps après
 * l'heure limite le responsable est prévenu sur son téléphone. Les heures limites du nettoyage et des listes de contrôle
 * se règlent sur chaque poste et chaque liste ; cette page dit lesquels n'en ont pas.
 */
export default async function HaccpHoursPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("haccp.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const [settings, equipment, plan, lists] = est
    ? await Promise.all([getHaccpDaySettings(s.ctx, est.id), listEquipment(s.ctx, [est.id]), cleaningPlan(s.ctx, est.id), listChecklistTemplates(s.ctx, est.id)])
    : [null, [], [], []];
  const tracked = equipment.filter((e) => e.tempTracked && !e.archivedAt);
  const noTimeCleaning = plan.flatMap((z) => z.tasks.filter((t) => !t.dueBy && (t.frequency === "jour" || t.frequency === "service")).map((t) => `${z.zone.name} › ${t.name}`));
  const noTimeLists = lists.filter((l) => !l.template.dueBy).map((l) => l.template.name);
  const times = settings?.readingTimes.length ? settings.readingTimes : DEFAULT_READING_TIMES[Math.max(1, ...tracked.map((e) => e.readingsPerDay))]!;
  const alert = settings?.alertAfterMinutes === null ? "off" : String(settings?.alertAfterMinutes ?? 30);
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="Heures et jours"
        description="Heures des relevés, jours d'ouverture, rappel en cas d'oubli."
        actions={<EstablishmentPicker action="/haccp/heures" establishments={scope.establishments} selected={est?.id ?? ""} />} />
      {!est || !settings ? <EmptyState title="Aucun établissement accessible" /> : (
        <div className="max-w-2xl space-y-5">
          <Card>
            <CardTitle>Heures des relevés</CardTitle>
            <ActionForm action={saveHaccpDaySettingsAction} submit="Enregistrer" hidden={{ establishmentId: est.id }}>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i}>
                    <Label htmlFor={`rt${i}`}>{`Relevé ${i + 1}`}</Label>
                    <Input id={`rt${i}`} name="readingTime" type="time" step={300} defaultValue={times[i] ?? ""} className="h-12" />
                  </div>
                ))}
              </div>
              <div className="max-w-xs">
                <Label htmlFor="alertAfterMinutes">Me prévenir si oublié</Label>
                <Select id="alertAfterMinutes" name="alertAfterMinutes" defaultValue={alert} className="h-12">
                  {ALERT_CHOICES.map((m) => <option key={m} value={m}>{m < 60 ? `${m} min après` : `${m / 60} h après`}</option>)}
                  <option value="off">Jamais</option>
                </Select>
                <p className="mt-1 text-xs text-muted">Sur le téléphone des responsables HACCP, une fois par oubli.</p>
              </div>
            </ActionForm>
          </Card>
          {/* H-06 : jours d'ouverture réglés une fois ; sinon le planning décide (un jour sans personne au planning est fermé). */}
          <Card data-closed-days>
            <CardTitle hint="Les jours fermés, rien n'est attendu ni rappelé. Sur la tablette, « On est ouvert » rouvre une journée.">Jours d&apos;ouverture</CardTitle>
            <ActionForm action={saveClosedWeekdaysAction} submit="Enregistrer" hidden={{ establishmentId: est.id }}>
              <fieldset className="grid gap-2 sm:grid-cols-2">
                <legend className="sr-only">Comment savoir si l&apos;établissement est ouvert</legend>
                <label className="flex min-h-12 items-center gap-3 rounded-xl border border-border px-3"><input type="radio" name="mode" value="planning" defaultChecked={settings.closedWeekdays === null} className="h-5 w-5" />Selon le planning</label>
                <label className="flex min-h-12 items-center gap-3 rounded-xl border border-border px-3"><input type="radio" name="mode" value="fixe" defaultChecked={settings.closedWeekdays !== null} className="h-5 w-5" />Jours fixes</label>
              </fieldset>
              <fieldset>
                <legend className="mb-2 text-sm font-medium">Fermé le (jours fixes)</legend>
                <div className="flex flex-wrap gap-2">
                  {WEEKDAYS.map((d, i) => (
                    <label key={d} className="flex min-h-11 items-center gap-2 rounded-full border border-border px-3 text-sm has-[:checked]:border-danger/50 has-[:checked]:bg-danger/[0.06]">
                      <input type="checkbox" name="closed" value={i} defaultChecked={settings.closedWeekdays?.includes(i) ?? false} className="h-4 w-4" />{d}
                    </label>
                  ))}
                </div>
              </fieldset>
            </ActionForm>
          </Card>
          <Card>
            <CardTitle>Par équipement</CardTitle>
            {tracked.length ? (
              <ul className="divide-y divide-border/60 text-sm">
                {tracked.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="font-medium">{e.name}</span>
                    <span className="text-muted">{readingSlots(settings.readingTimes, e.readingsPerDay).map((t) => t.replace(":", " h ")).join(" · ")}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted">Aucun équipement suivi. <Link href={`/haccp/equipements?e=${est.id}`} className="text-accent underline underline-offset-2">Ajouter un équipement</Link></p>}
          </Card>
          {(noTimeCleaning.length > 0 || noTimeLists.length > 0) && (
            <Card>
              <CardTitle hint="Sans heure, pas de rappel.">Sans heure limite</CardTitle>
              {noTimeCleaning.length > 0 && <p className="text-sm"><span className="font-semibold">Nettoyage : </span>{noTimeCleaning.join(", ")}. <Link href={`/haccp/nettoyage/plan?e=${est.id}`} className="text-accent underline underline-offset-2">Régler</Link></p>}
              {noTimeLists.length > 0 && <p className="mt-2 text-sm"><span className="font-semibold">Listes de contrôle : </span>{noTimeLists.join(", ")}. <Link href={`/haccp/checklists/modeles?e=${est.id}`} className="text-accent underline underline-offset-2">Régler</Link></p>}
            </Card>
          )}
        </div>
      )}
    </>
  );
}

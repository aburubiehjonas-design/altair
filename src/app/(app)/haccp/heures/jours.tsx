import { ChevronDown } from "lucide-react";
import { OpenedSince } from "@/components/ui/opened-since";
import { ActionForm } from "@/components/ui/action-form";
import { buttonClass, Card, CardTitle, Input, Label } from "@/components/ui/primitives";
import { fermeturesHint } from "@/lib/haccp/fermetures-hint";
import { rangerFermetures, type Closure } from "@/lib/haccp/opening";
import { serviceDay } from "@/lib/haccp/service-time";
import { pathHidden, type ModuleView } from "@/lib/modules/packs";
import type { getHaccpDaySettings } from "@/lib/services/haccp/haccp-now";
import { removeClosureAction, saveClosedWeekdaysAction, saveClosureAction } from "../actions";

const frDay = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const WEEKDAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];

/** Fermetures exceptionnelles, chacune avec « Retirer ». */
function Liste({
  closures,
  establishmentId,
  sansHaccp,
}: {
  closures: readonly Closure[];
  establishmentId: string;
  sansHaccp: boolean;
}) {
  return (
    <ul className="mb-4 divide-y divide-border/60 text-sm">
      {closures.map((c) => (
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
            confirm={
              sansHaccp
                ? "Retirer cette fermeture ?"
                : "Retirer cette fermeture ? Les contrôles HACCP de ces jours seront de nouveau attendus."
            }
            quoi={c.from === c.to ? `le ${frDay(c.from)}` : `du ${frDay(c.from)} au ${frDay(c.to)}`}
            buttonClass={buttonClass("ghost", "sm")}
            hidden={{ establishmentId, from: c.from }}
          />
        </li>
      ))}
    </ul>
  );
}

/**
 * Jours de repos et congés du restaurant. Ils servent au planning, aux achats et à la finance : la même carte s'ouvre depuis
 * Réglages › Mes restaurants quand le module HACCP n'est pas ouvert (C07-293).
 */
export function JoursEtFermetures({
  establishmentId,
  settings,
  vue,
}: {
  establishmentId: string;
  settings: Awaited<ReturnType<typeof getHaccpDaySettings>>;
  vue: ModuleView;
}) {
  const { aVenir, passees } = rangerFermetures(settings.closures, serviceDay(new Date()));
  const sansHaccp = pathHidden("/haccp/heures", vue);
  // Offre sans planning : l'autre choix se lit pour ce qu'il fait, ouvert tous les jours (C01-185).
  const sansPlanning = pathHidden("/planning", vue);
  return (
    <>
      {/* H-06 : jours d'ouverture réglés une fois ; sinon le planning décide (un jour sans personne au planning est fermé). */}
      <Card data-closed-days>
        <CardTitle
          hint={
            sansHaccp
              ? "Les jours de repos comptent pour les modules ouverts : budget, objectifs, livraisons."
              : "Les jours fermés, rien n'est attendu ni rappelé. Sur la tablette, « On est ouvert » rouvre une journée."
          }
        >
          Jours d&apos;ouverture
        </CardTitle>
        <ActionForm
          action={saveClosedWeekdaysAction}
          submit="Enregistrer"
          hidden={{ establishmentId: establishmentId }}
        >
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
              {sansHaccp ? "Pas de jour fixe" : sansPlanning ? "Tous les jours" : "Selon le planning"}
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
        {aVenir.length > 0 && <Liste closures={aVenir} establishmentId={establishmentId} sansHaccp={sansHaccp} />}
        {passees.length > 0 && (
          <details className="group mb-4" data-closures-past>
            <summary className="flex min-h-11 cursor-pointer items-center gap-1 text-sm font-medium text-muted">
              Fermetures passées ({passees.length})
              <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <Liste closures={passees} establishmentId={establishmentId} sansHaccp={sansHaccp} />
          </details>
        )}
        <ActionForm action={saveClosureAction} submit="Ajouter" hidden={{ establishmentId: establishmentId }}>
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
    </>
  );
}

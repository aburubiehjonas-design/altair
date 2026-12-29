"use client";
/** Étiquette à vérifier : la date limite en grand et la durée de conservation. */
import { Input } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import {
  avisConservationLongue,
  joursMemorisables,
  joursSaisis,
  labelDateTitle,
  MAX_LABEL_DAYS,
} from "@/lib/haccp/kitchen-labels";
import { frDayLong } from "./etiquette-commun";
import type { FicheEtiquette, FicheProps } from "./fiche-etat";

export function DureeEtiquette({
  f,
  choice,
  kind,
  today,
  canManage,
}: { f: FicheEtiquette } & Pick<FicheProps, "choice" | "kind" | "today" | "canManage">) {
  const { days, setDays, originalDlc, dateKind, n, preview, tropLong } = f;
  // Cochée d'office, « Mémoriser » faisait refuser l'étiquette d'un décongelé à 45 jours (tour 201) : la case s'efface au-delà.
  const memorisable = n === null || n <= joursMemorisables(kind);
  return (
    <div
      className={cn("rounded-2xl border-2 p-4", preview ? "border-fg/80" : "border-warning/60 bg-warning/6")}
      aria-live="polite"
    >
      <p className="text-xs text-muted" data-label-date-title>
        {labelDateTitle(kind, originalDlc ? dateKind : null)}
      </p>
      {preview ? (
        <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
          <strong className="num text-3xl font-bold tracking-tight" data-label-dlc>
            {frDayLong(preview.dlc)}
          </strong>
          <span className="text-sm text-muted">
            {kind === "temoin" ? "5 jours, entre 0 et 3 °C" : `J+${preview.days}`}
            {preview.capped && ` · ${dateKind === "ddm" ? "DDM" : "DLC"} d'origine, plus courte`}
          </span>
          {kind !== "temoin" && preview.dlc < today && (
            <span className="basis-full text-sm font-semibold text-danger" data-label-passed>
              Date déjà dépassée&nbsp;: s&apos;il en reste, jetez-le.
            </span>
          )}
        </p>
      ) : (
        <p className="mt-1 text-sm font-semibold text-warning" data-label-days-needed>
          {n !== null && !Number.isInteger(n)
            ? "Nombre entier de jours, sans virgule : corrigez la durée ci-dessous."
            : tropLong
              ? `${MAX_LABEL_DAYS} jours au plus : corrigez la durée ci-dessous.`
              : "Indiquez la durée de conservation ci-dessous."}
        </p>
      )}
      {kind !== "temoin" && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label htmlFor="lb-days" className="text-meta font-medium">
            {kind === "ouverture"
              ? "Jours après ouverture"
              : kind === "decongelation"
                ? "Jours après mise en décongélation"
                : "Jours de conservation"}
          </label>
          <Input
            id="lb-days"
            name="days"
            inputMode="numeric"
            pattern="[0-9]*"
            value={days}
            onChange={(e) => setDays(joursSaisis(e.target.value))}
            placeholder="Ex. 3"
            className="h-11 w-20 text-center text-base"
          />
          {canManage && !!choice.id && choice.days === null && !memorisable && !tropLong && (
            <p className="text-xs text-muted" data-non-memorise>
              Pour cette étiquette seulement&nbsp;: une durée de plus de {joursMemorisables(kind)} jours ne se mémorise
              pas.
            </p>
          )}
          {canManage && !!choice.id && choice.days === null && memorisable && (
            <label className="flex items-center gap-2 text-xs text-muted">
              <input type="checkbox" name="remember" defaultChecked className="h-4 w-4" /> Mémoriser pour la prochaine
              fois
            </label>
          )}
          {kind === "production" && avisConservationLongue(n, choice.days) && (
            <p className="basis-full text-sm font-semibold text-warning" data-conservation-longue>
              {avisConservationLongue(n, choice.days)}
            </p>
          )}
        </div>
      )}
      {choice.storageNote && kind !== "temoin" && (
        <p className={cn("mt-2 text-xs", kind === "decongelation" ? "font-semibold text-fg" : "text-muted")}>
          {choice.storageNote}
        </p>
      )}
    </div>
  );
}

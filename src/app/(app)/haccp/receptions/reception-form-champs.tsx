"use client";
/** Les champs communs aux deux étapes : température avec − et +, et livraison non conforme. */

import { AideTemperature, plageNegative } from "@/components/haccp/aide-temperature";
import { TemperatureInput, signedTemperature } from "@/components/haccp/temperature-input";
import { type Temp, tenths, fromTenths, champ, titreChamp } from "./reception-form-commun";
import { type Reception } from "./reception-form-etat";

export function Requis() {
  return (
    <span className="text-danger" aria-hidden>
      {" "}
      *
    </span>
  );
}

/** Une température, avec les boutons moins et plus 0,5 °C. */
export function SaisieTemperature({
  t,
  set,
  start,
  id,
  aria,
  invalid,
  max,
}: {
  t: Temp;
  set: (t: Temp) => void;
  start: number;
  id: string;
  aria: string;
  invalid: boolean;
  max: string | null;
}) {
  return (
    <>
      <div className="flex items-stretch gap-2">
        <button
          type="button"
          aria-label={`${aria} : moins 0,5 °C`}
          onClick={() => set(fromTenths((tenths(t) ?? start + 5) - 5))}
          className="h-14 w-14 shrink-0 touch-manipulation rounded-xl border border-border bg-surface-2 text-2xl font-semibold text-fg"
        >
          −
        </button>
        <div className="flex min-w-0 flex-1 gap-1">
          <TemperatureInput
            id={id}
            ariaLabel={aria}
            neg={t.neg}
            digits={t.digits}
            defaultNeg={plageNegative(max)}
            invalid={invalid}
            placeholder="… °C"
            onChange={(neg, digits) => set({ neg, digits })}
            buttonClassName="h-14 w-11 shrink-0 rounded-xl border border-border bg-surface text-lg font-semibold text-muted"
            inputClassName={`h-14 w-full min-w-0 rounded-xl border bg-field px-2 text-center text-2xl font-bold text-fg shadow-xs ${invalid ? "text-danger" : ""}`}
          />
        </div>
        <button
          type="button"
          aria-label={`${aria} : plus 0,5 °C`}
          onClick={() => set(fromTenths((tenths(t) ?? start - 5) + 5))}
          className="h-14 w-14 shrink-0 touch-manipulation rounded-xl border border-border bg-surface-2 text-2xl font-semibold text-fg"
        >
          +
        </button>
      </div>
      <AideTemperature value={signedTemperature(t.neg, t.digits)} min={null} max={max} />
    </>
  );
}

/** Problème, action corrective et décision. */
export function NonConforme({ f, where }: { f: Reception; where: "1" | "2" }) {
  const {
    declared,
    problem,
    setProblem,
    correctiveAction,
    setCorrectiveAction,
    decision,
    setDecision,
    tooHot,
    autoProblem,
  } = f;
  return (
    <section
      className="space-y-3 rounded-2xl border border-danger/40 bg-danger/5 p-4"
      data-reception-nonconform={where}
    >
      <div>
        <label htmlFor={`rc-pb-${where}`} className={titreChamp}>
          Problème constaté{declared === false && <Requis />}
        </label>
        <input
          id={`rc-pb-${where}`}
          className={champ}
          value={problem}
          maxLength={1000}
          onChange={(e) => setProblem(e.target.value)}
          placeholder={tooHot && declared !== false ? autoProblem : "Ex. carton écrasé, produit décongelé, manquant"}
        />
      </div>
      <div>
        <label htmlFor={`rc-ac-${where}`} className={titreChamp}>
          Action corrective
          <Requis />
        </label>
        <input
          id={`rc-ac-${where}`}
          className={champ}
          value={correctiveAction}
          maxLength={1000}
          onChange={(e) => setCorrectiveAction(e.target.value)}
          placeholder="Ex. produit refusé et repris par le livreur, avoir demandé"
        />
      </div>
      <fieldset>
        <legend className={titreChamp}>
          Décision
          <Requis />
        </legend>
        <div className="grid grid-cols-2 gap-2">
          {[
            ["accepte_reserve", "Accepter avec réserves"],
            ["refuse", "Refuser la livraison"],
          ].map(([v, l]) => (
            <button
              key={v}
              type="button"
              aria-pressed={decision === v}
              onClick={() => setDecision(v!)}
              className={`min-h-14 rounded-xl border-2 px-2 text-body font-semibold ${decision === v ? (v === "refuse" ? "border-danger bg-danger/10 text-danger" : "border-warning bg-warning/10 text-warning") : "border-border bg-surface text-fg"}`}
            >
              {l}
            </button>
          ))}
        </div>
      </fieldset>
    </section>
  );
}

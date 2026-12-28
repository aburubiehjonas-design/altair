"use client";
/** Étape 2 de la réception : une température par catégorie, contrôles facultatifs et validation. */

import { ArrowLeft, Check, Ellipsis, Milk, Plus, Snowflake, Trash2 } from "lucide-react";
import { Alert } from "@/components/ui/primitives";
import {
  type Extra,
  type ChampTemperature,
  EXTRA_CHIPS,
  tenths,
  illisible,
  fmt,
  champ,
  titreChamp,
} from "./reception-form-commun";
import { type Reception } from "./reception-form-etat";
import { NonConforme, Requis, SaisieTemperature } from "./reception-form-champs";

/** Correction d'un contrôle : pourquoi. */
function MotifCorrection({ f }: { f: Reception }) {
  const { initial, correctionReason, setCorrectionReason } = f;
  return (
    <>
      {initial && (
        <div>
          <label htmlFor="rc-why" className={titreChamp}>
            Motif de la correction
            <Requis />
          </label>
          <input
            id="rc-why"
            className={champ}
            value={correctionReason}
            onChange={(e) => setCorrectionReason(e.target.value)}
            maxLength={300}
            placeholder="Ex. mauvais fournisseur sélectionné"
          />
          <p className="mt-1 text-xs text-muted">
            Le contrôle d&apos;origine reste dans l&apos;historique, marqué «&nbsp;corrigé&nbsp;» avec ce motif.
          </p>
        </div>
      )}
    </>
  );
}

/** La température d'une catégorie livrée, comparée à son maximum. */
function TemperatureCategorie({ f, c }: { f: Reception; c: ChampTemperature }) {
  const { temps, setTemps, over } = f;
  const hot = over(temps[c.code], c.max);
  return (
    <section
      className={`rounded-2xl border bg-surface p-4 shadow-xs ${hot ? "border-danger" : "border-border"}`}
      data-reception-temp={c.code}
    >
      <div className="mb-3 flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-accent-soft text-accent">
          {c.code === "surgele" ? (
            <Snowflake className="h-5 w-5" aria-hidden />
          ) : c.code === "frais" ? (
            <Milk className="h-5 w-5" aria-hidden />
          ) : (
            <Ellipsis className="h-5 w-5" aria-hidden />
          )}
        </span>
        <div>
          <label htmlFor={`rc-t-${c.code}`} className="text-body font-semibold text-fg">
            {c.label}
            {c.required ? <Requis /> : <span className="font-normal text-muted"> (facultatif)</span>}
          </label>
          <p className="text-xs text-muted">
            {c.max ? `Maximum ${fmt(c.max)}` : "Sans seuil"}
            {/* HACCP-05 : la viande hachée et le poisson frais ont un seuil plus bas, contrôlé à part. */}
            {c.code === "frais" && " · Viande hachée, poisson : à contrôler à part (2 °C maximum)"}
          </p>
        </div>
      </div>
      <SaisieTemperature
        t={temps[c.code]}
        set={(t) => setTemps((x) => ({ ...x, [c.code]: t }))}
        start={c.start}
        id={`rc-t-${c.code}`}
        aria={c.label}
        invalid={hot}
        max={c.max}
      />
      {illisible(temps[c.code]) ? (
        <p className="mt-2 text-sm font-semibold text-danger">
          Température impossible (−60 à 300 °C)&nbsp;: corrigez la valeur.
        </p>
      ) : hot ? (
        <p className="mt-2 text-sm font-semibold text-danger">Trop chaud&nbsp;: livraison non conforme.</p>
      ) : tenths(temps[c.code]) !== null && c.max ? (
        <p className="mt-2 text-sm font-semibold text-success">
          <Check aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> Conforme
        </p>
      ) : null}
    </section>
  );
}

/** Un produit contrôlé à part. */
function ControleComplementaire({ f, e }: { f: Reception; e: Extra }) {
  const { categories, setExtras, maxOf, over } = f;
  const max = maxOf(e.category);
  const hot = over(e.t, max);
  const changer = (v: Partial<Extra>) => setExtras((xs) => xs.map((x) => (x.key === e.key ? { ...x, ...v } : x)));
  const legacy = !EXTRA_CHIPS.some((c) => c.code === e.category);
  return (
    <div
      className={`space-y-3 rounded-2xl border bg-surface p-4 shadow-xs ${hot ? "border-danger" : "border-border"}`}
      data-reception-extra
    >
      <div className="flex gap-2">
        <input
          className={champ}
          aria-label="Produit contrôlé (facultatif)"
          value={e.label}
          maxLength={160}
          placeholder="Produit (facultatif), ex. filet de bar"
          onChange={(ev) => setExtras((xs) => xs.map((x) => (x.key === e.key ? { ...x, label: ev.target.value } : x)))}
        />
        <button
          type="button"
          onClick={() => setExtras((xs) => xs.filter((x) => x.key !== e.key))}
          aria-label="Retirer ce contrôle"
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-border text-muted hover:text-danger"
        >
          <Trash2 className="h-5 w-5" aria-hidden />
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        {legacy && (
          <span className="rounded-full border-2 border-accent bg-accent-soft px-3 py-1.5 text-sm font-semibold text-accent">
            {categories.find((c) => c.code === e.category)?.label ?? e.category}
          </span>
        )}
        {EXTRA_CHIPS.map((c) => (
          <button
            key={c.code}
            type="button"
            aria-pressed={e.category === c.code}
            onClick={() =>
              setExtras((xs) =>
                xs.map((x) =>
                  x.key === e.key
                    ? {
                        ...x,
                        category: c.code,
                        t: c.code === "surgele" && !x.t.digits ? { neg: true, digits: "" } : x.t,
                      }
                    : x,
                ),
              )
            }
            className={`rounded-full border-2 px-3 py-1.5 text-sm font-semibold ${e.category === c.code ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface text-fg"}`}
          >
            {c.label}
            {maxOf(c.code) ? ` ≤ ${fmt(maxOf(c.code)!)}` : ""}
          </button>
        ))}
      </div>
      <SaisieTemperature
        t={e.t}
        set={(t) => setExtras((xs) => xs.map((x) => (x.key === e.key ? { ...x, t } : x)))}
        start={EXTRA_CHIPS.find((c) => c.code === e.category)?.start ?? 40}
        id={`rc-x-${e.key}`}
        aria="Température du contrôle complémentaire"
        invalid={hot}
        max={max}
      />
      {e.avecDate && (
        <label className="block text-sm font-semibold text-fg">
          Date limite (DLC)
          <input
            type="date"
            className={`${champ} mt-1 font-normal`}
            value={e.dlc ?? ""}
            onChange={(ev) => changer({ dlc: ev.target.value || null })}
          />
        </label>
      )}
      {e.avecEtat &&
        (
          [
            ["packagingOk", "Emballage intact"],
            ["labelOk", "Étiquette présente et lisible"],
          ] as const
        ).map(([k, l]) => (
          <label key={k} className="flex min-h-11 items-center gap-3 text-sm font-semibold text-fg">
            <input
              type="checkbox"
              className="h-6 w-6 shrink-0 accent-accent"
              checked={e[k]}
              onChange={(ev) => changer({ [k]: ev.target.checked })}
            />
            {l}
          </label>
        ))}
      {hot && <p className="text-sm font-semibold text-danger">Au-dessus de {fmt(max!)} : non conforme.</p>}
    </div>
  );
}

/** Facultatifs : poisson, viande hachée… */
function ControlesComplementaires({ f }: { f: Reception }) {
  const { extras, ajouterControle } = f;
  return (
    <section className="space-y-3">
      <h2 className="text-lead font-semibold text-fg">
        Contrôles complémentaires <span className="font-normal text-muted">(facultatif)</span>
      </h2>
      {extras.map((e) => (
        <ControleComplementaire key={e.key} f={f} e={e} />
      ))}
      <button
        type="button"
        onClick={ajouterControle}
        className="flex h-14 w-full items-center justify-between rounded-2xl border-2 border-dashed border-border-strong bg-surface pl-4 pr-2 text-body font-semibold text-accent"
      >
        Ajouter un contrôle de température
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-white">
          <Plus className="h-5 w-5" aria-hidden />
        </span>
      </button>
    </section>
  );
}

/** Affichée après « Étape suivante ». */
export function EtapeControles({ f }: { f: Reception }) {
  const { initial, pending, s, declared, done, setDone, tooHot, abime, sansCategorie, tempFields } = f;
  return (
    <div className="space-y-5" data-reception-step="2">
      <button
        type="button"
        onClick={() => window.history.back()}
        className="flex items-center gap-1.5 text-sm font-semibold text-accent"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Étape 1&nbsp;: la livraison
      </button>
      <MotifCorrection f={f} />
      {tempFields.length === 0 && !sansCategorie && (
        <p className="rounded-2xl border border-border bg-surface p-4 text-sm text-muted">
          Aucune température obligatoire pour des produits secs. Ajoutez un contrôle ci-dessous si votre plan de
          maîtrise sanitaire le demande.
        </p>
      )}
      {tempFields.map((c) => (
        <TemperatureCategorie key={c.code} f={f} c={c} />
      ))}

      <ControlesComplementaires f={f} />

      {(tooHot || abime) && declared !== false && <NonConforme f={f} where="2" />}

      <label className="flex items-center gap-3 text-base font-semibold text-fg">
        <input
          type="checkbox"
          checked={done}
          onChange={(e) => setDone(e.target.checked)}
          data-reception-done
          className="h-7 w-7 shrink-0 appearance-none rounded-lg border-2 border-border-strong bg-field checked:border-accent checked:bg-accent checked:shadow-[inset_0_0_0_4px_var(--field)]"
        />
        Ma réception est terminée
      </label>
      <div aria-live="polite">{s.message && <Alert tone="danger" title={s.message} />}</div>
      <button
        type="submit"
        disabled={pending || !done}
        className="h-14 w-full rounded-xl bg-accent text-base font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
      >
        {pending ? "Enregistrement…" : initial ? "Valider la correction" : "Valider"}
      </button>
      {!done && (
        <p className="-mt-3 text-center text-xs text-muted">
          Cochez «&nbsp;Ma réception est terminée&nbsp;» pour valider.
        </p>
      )}
    </div>
  );
}

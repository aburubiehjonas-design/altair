"use client";
import { LienIci } from "@/components/ui/lien-ici";
import { Alert, CODE_INPUT } from "@/components/ui/primitives";
import { supplierRecallAction, tiacAction, type AlertState } from "./actions";
import { RECALL_STEPS, TIAC_STEPS } from "@/lib/haccp/alerts";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { haccpWait, useEnvoiGarde } from "../offline-sync";

const idle: AlertState = { status: "idle", message: null, steps: [], items: [] };
const input = "h-12 w-full rounded-btn border border-border bg-field px-3 text-base text-fg";
const label = "block text-meta font-medium text-fg";
const submit =
  "h-12 w-full rounded-btn bg-danger px-4 text-base font-semibold text-white hover:brightness-110 disabled:opacity-50";
const requis = (
  <span className="text-danger" aria-hidden>
    {" "}
    *
  </span>
);

/** C01-235 : quoi faire tout de suite, lisible avant même d'enregistrer ; après l'envoi, les mêmes étapes suivent le résultat. */
function QuoiFaire({ steps }: { steps: readonly string[] }) {
  return (
    <div className="border-t border-border pt-4">
      <h3 className="text-sm font-semibold text-fg">Quoi faire tout de suite</h3>
      <ol className="mt-2 space-y-2">
        {steps.map((x, i) => (
          <li key={x} className="flex gap-3 text-sm leading-snug text-fg">
            <span
              aria-hidden
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-3 text-xs font-semibold text-muted"
            >
              {i + 1}
            </span>
            <span className="min-w-0 pt-0.5">{x}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Result({ s, testId }: { s: AlertState; testId: string }) {
  if (!s.message) return null;
  return (
    <div aria-live="polite" className="space-y-3" data-testid={testId}>
      <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />
      {s.status === "success" && (
        <>
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            {s.steps.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ol>
          <LienIci
            href="/haccp/actions-correctives"
            className="inline-block text-sm font-semibold text-accent underline"
          >
            Suivre l&apos;écart
          </LienIci>
          {s.items.length > 0 && (
            <ul className="space-y-1 rounded-xl border border-border p-3 text-sm">
              {s.items.map((i, n) => (
                <li key={n}>
                  <strong>{i.title}</strong> <span className="text-muted">{i.detail}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

export function RecallForm({
  establishmentIds,
  fallbackId,
  lot,
}: {
  establishmentIds: string[];
  fallbackId: string;
  lot: string;
}) {
  // C01-311 : Wi-Fi sans Internet, « Enregistrement… » restait affiché plusieurs minutes, en pleine alerte.
  const [s, action, pending] = useEnvoiGarde(
    sansCoupure(supplierRecallAction, { uneFois: true, attente: haccpWait }),
    idle,
  );
  const envoyer = useKeptSubmit(s, action);
  return (
    <form action={action} onSubmit={envoyer} className="space-y-4" data-testid="alerte-rappel">
      {establishmentIds.map((id) => (
        <input key={id} type="hidden" name="establishmentId" value={id} />
      ))}
      <input type="hidden" name="fallbackId" value={fallbackId} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className={label}>
          Produit{requis}
          <input
            name="product"
            required
            minLength={2}
            maxLength={120}
            placeholder="Ex. crème fraîche"
            className={`${input} mt-1.5 font-normal`}
          />
        </label>
        <label className={label}>
          N° de lot{requis}
          <input
            name="lot"
            {...CODE_INPUT}
            required
            minLength={2}
            maxLength={60}
            defaultValue={lot}
            placeholder="Ex. L2311A"
            className={`${input} mt-1.5 font-normal`}
          />
        </label>
        <label className={label}>
          Fournisseur (facultatif)
          <input name="supplier" maxLength={120} className={`${input} mt-1.5 font-normal`} />
        </label>
        <label className={label}>
          Motif (facultatif)
          <input name="reason" maxLength={300} placeholder="Ex. listeria" className={`${input} mt-1.5 font-normal`} />
        </label>
      </div>
      <button type="submit" disabled={pending} className={submit}>
        {pending ? "Enregistrement…" : "Signaler le lot à l'équipe"}
      </button>
      <Result s={s} testId="alerte-rappel-resultat" />
      {s.status !== "success" && <QuoiFaire steps={RECALL_STEPS} />}
    </form>
  );
}

export function TiacForm({
  establishments,
  selected,
  today,
  repas,
}: {
  establishments: { id: string; name: string }[];
  selected: string;
  today: string;
  /** Jour proposé : à 0 h 30, le repas dont on parle est celui de la soirée, daté de la veille (tour 200). */
  repas: string;
}) {
  const [s, action, pending] = useEnvoiGarde(sansCoupure(tiacAction, { uneFois: true, attente: haccpWait }), idle);
  const envoyer = useKeptSubmit(s, action);
  return (
    <form action={action} onSubmit={envoyer} className="space-y-4" data-testid="alerte-tiac">
      {establishments.length > 1 ? (
        <label className={label}>
          Établissement
          <select name="establishmentId" defaultValue={selected} className={`${input} mt-1.5 font-normal`}>
            {establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <input type="hidden" name="establishmentId" value={selected} />
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className={label}>
          Date du repas{requis}
          <input
            type="date"
            name="mealDate"
            required
            max={today}
            defaultValue={repas}
            className={`${input} mt-1.5 font-normal`}
          />
        </label>
        <label className={label}>
          Nombre de malades (facultatif)
          <input
            type="number"
            name="sickCount"
            min={0}
            max={10000}
            inputMode="numeric"
            className={`${input} mt-1.5 font-normal`}
          />
        </label>
      </div>
      <label className={label}>
        Plats servis ou suspectés{requis}
        <input
          name="dishes"
          required
          minLength={2}
          maxLength={300}
          placeholder="Ex. tartare, mousse"
          className={`${input} mt-1.5 font-normal`}
        />
      </label>
      <label className={label}>
        Symptômes (sans nom)
        <input
          name="symptoms"
          maxLength={200}
          placeholder="Ex. vomissements, diarrhée"
          className={`${input} mt-1.5 font-normal`}
        />
      </label>
      <button type="submit" disabled={pending} className={submit}>
        {pending ? "Enregistrement…" : "Déclarer la suspicion"}
      </button>
      <Result s={s} testId="alerte-tiac-resultat" />
      {s.status !== "success" && <QuoiFaire steps={TIAC_STEPS} />}
    </form>
  );
}

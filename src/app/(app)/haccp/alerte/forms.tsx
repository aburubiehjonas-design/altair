"use client";
import Link from "next/link";
import { useActionState } from "react";
import { Alert, CODE_INPUT } from "@/components/ui/primitives";
import { supplierRecallAction, tiacAction, type AlertState } from "./actions";
import { sansCoupure } from "@/lib/web/coupure-reseau";

const idle: AlertState = { status: "idle", message: null, steps: [], items: [] };
const input = "h-12 w-full rounded-btn border border-border bg-field px-3 text-base text-fg";
const label = "block text-meta font-medium text-fg";
const submit =
  "h-12 w-full rounded-xl bg-danger px-4 text-base font-semibold text-white hover:brightness-110 disabled:opacity-50";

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
          <Link href="/haccp/actions-correctives" className="inline-block text-sm font-semibold text-accent underline">
            Suivre l&apos;écart
          </Link>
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
  const [s, action, pending] = useActionState(sansCoupure(supplierRecallAction, { uneFois: true }), idle);
  return (
    <form action={action} className="space-y-3" data-testid="alerte-rappel">
      {establishmentIds.map((id) => (
        <input key={id} type="hidden" name="establishmentId" value={id} />
      ))}
      <input type="hidden" name="fallbackId" value={fallbackId} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className={label}>
          Produit
          <input name="product" required minLength={2} maxLength={120} className={`${input} mt-1.5 font-normal`} />
        </label>
        <label className={label}>
          N° de lot
          <input
            name="lot"
            {...CODE_INPUT}
            required
            minLength={2}
            maxLength={60}
            defaultValue={lot}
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
    </form>
  );
}

export function TiacForm({
  establishments,
  selected,
  today,
}: {
  establishments: { id: string; name: string }[];
  selected: string;
  today: string;
}) {
  const [s, action, pending] = useActionState(sansCoupure(tiacAction, { uneFois: true }), idle);
  return (
    <form action={action} className="space-y-3" data-testid="alerte-tiac">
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
          Date du repas
          <input
            type="date"
            name="mealDate"
            required
            max={today}
            defaultValue={today}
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
        Plats servis ou suspectés
        <input name="dishes" required minLength={2} maxLength={300} className={`${input} mt-1.5 font-normal`} />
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
    </form>
  );
}

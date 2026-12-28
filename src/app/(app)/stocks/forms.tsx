"use client";
import { useActionState, useState } from "react";
import Link from "next/link";
import { createInventoryAction, setValuationAction, type StockState } from "./actions";
import { VALUATION_METHODS, type ValuationMethod } from "@/lib/finance/valuation";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { useChanged } from "@/lib/react/use-changed";
import { sansCoupure } from "@/lib/web/coupure-reseau";

const idle: StockState = { status: "idle", message: null };
const Result = ({ s }: { s: StockState }) => (
  <div aria-live="polite">
    {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
  </div>
);

export function NewInventoryForm({
  establishments,
  defaults,
  drafts,
}: {
  establishments: { id: string; name: string }[];
  /** `latest` : dernière date acceptée ; après minuit, elle suit celle proposée. */
  defaults: { establishmentId: string; countDate: string; latest: string };
  /** Comptages déjà ouverts : deux personnes en commençaient chacune un pour le même jour (tour 127). */
  drafts: { id: string; establishmentId: string; countDate: string }[];
}) {
  const [place, setPlace] = useState(defaults.establishmentId);
  const [day, setDay] = useState(defaults.countDate);
  if (useChanged(defaults.establishmentId)) setPlace(defaults.establishmentId);
  const open = drafts.find((d) => d.establishmentId === place && d.countDate === day);
  const [s, a, p] = useActionState(sansCoupure(createInventoryAction, { uneFois: true }), idle);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-3">
      <div>
        <Label htmlFor="n-est" required>
          Établissement
        </Label>
        <Select id="n-est" name="establishmentId" value={place} onChange={(e) => setPlace(e.target.value)}>
          {establishments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </Select>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="n-date" required>
            Date du comptage
          </Label>
          <Input
            id="n-date"
            type="date"
            name="countDate"
            value={day}
            onChange={(e) => setDay(e.target.value)}
            max={defaults.latest}
            required
          />
        </div>
        <div>
          <Label htmlFor="n-label">Libellé</Label>
          <Input id="n-label" name="label" placeholder="Ex. Fin de mois" />
        </div>
      </div>
      <p className="text-xs text-muted" data-count-day>
        Le comptage vaut pour la fin de cette journée. Vous comptez le matin, avant les livraisons ? Choisissez la
        veille.
      </p>
      {open && (
        <p className="text-sm text-warning" role="status" data-inventory-open>
          Un inventaire de ce jour est déjà en cours ici.{" "}
          <Link href={`/stocks/inventaires/${open.id}`} className="font-medium text-accent underline">
            Continuer cet inventaire
          </Link>
        </p>
      )}
      <Button type="submit" size="sm" disabled={p}>
        Commencer l&apos;inventaire
      </Button>
      <Result s={s} />
    </form>
  );
}

/** Choix de la méthode de valorisation du stock (dirigeant). */
export function ValuationForm({ current }: { current: ValuationMethod }) {
  const [s, a, p] = useActionState(sansCoupure(setValuationAction), idle);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-3">
      <fieldset className="space-y-2">
        <legend className="sr-only">Méthode de valorisation</legend>
        {VALUATION_METHODS.map((m) => (
          <label
            key={m.code}
            className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface px-4 py-3 has-[:checked]:border-accent has-[:checked]:bg-accent-soft"
          >
            <input
              type="radio"
              name="method"
              value={m.code}
              defaultChecked={m.code === current}
              className="mt-1 h-4 w-4 accent-[var(--accent)]"
            />
            <span>
              <span className="block text-sm font-medium">{m.label}</span>
              <span className="block text-xs text-muted">{m.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <Button type="submit" size="sm" variant="secondary" disabled={p}>
        Enregistrer la méthode
      </Button>
      <Result s={s} />
    </form>
  );
}

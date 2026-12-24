"use client";
import { OpenedSince } from "@/components/ui/opened-since";
import { useActionState, useEffect, useRef, useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { saveEquipmentAction } from "../actions";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import type { FormState } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { sansCoupure } from "@/lib/web/coupure-reseau";

const idle: FormState = { status: "idle", message: null };
type Kind = { code: string; label: string; min: string | null; max: string | null };
export type EquipmentInitial = {
  id?: string;
  name: string;
  kind: string;
  location: string;
  tempTracked: boolean;
  tempMin: string;
  tempMax: string;
  readingsPerDay: number;
  foodCategory: string;
};
type Food = { code: string; label: string };

/** Ajout ou modification d'un équipement : le type propose la plage réglementaire, modifiable. */
export function EquipmentForm({
  establishmentId,
  kinds,
  foods,
  initial,
}: {
  establishmentId: string;
  kinds: readonly Kind[];
  foods: readonly Food[];
  initial: EquipmentInitial;
}) {
  const [s, a, p] = useActionState(sansCoupure(saveEquipmentAction, { uneFois: true }), idle);
  const aSubmit = useKeptSubmit(s, a);
  const [min, setMin] = useState(initial.tempMin);
  const [max, setMax] = useState(initial.tempMax);
  const [tracked, setTracked] = useState(initial.tempTracked);
  const ref = useRef<HTMLFormElement>(null);
  if (useChanged(s) && s.status === "success" && !initial.id) {
    setMin(kinds[0]!.min ?? "");
    setMax(kinds[0]!.max ?? "");
    setTracked(true);
  }
  useEffect(() => {
    if (s.status === "success" && !initial.id) {
      ref.current?.reset();
    }
  }, [s, initial.id, kinds]);
  const f = (v: string | null) => (v ?? "").replace(".", ",");
  return (
    <form ref={ref} action={a} onSubmit={aSubmit} className="space-y-4">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      {initial.id && <OpenedSince />}
      <div>
        <Label htmlFor="eq-name" required>
          Nom
        </Label>
        <Input
          id="eq-name"
          name="name"
          required
          maxLength={80}
          defaultValue={initial.name}
          placeholder="Ex. Frigo cuisine 1, Chambre négative"
        />
      </div>
      <div>
        <Label htmlFor="eq-kind" required>
          Type
        </Label>
        <Select
          id="eq-kind"
          name="kind"
          defaultValue={initial.kind}
          onChange={(e) => {
            const k = kinds.find((x) => x.code === e.target.value);
            if (k) {
              setMin(f(k.min));
              setMax(f(k.max));
              setTracked(k.min !== null || k.max !== null);
            }
          }}
        >
          {kinds.map((k) => (
            <option key={k.code} value={k.code}>
              {k.label}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor="eq-loc">Zone (emplacement)</Label>
        <Input
          id="eq-loc"
          name="location"
          maxLength={80}
          defaultValue={initial.location}
          placeholder="Ex. Cuisine, Sous-sol, Bar"
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="eq-min">Repère minimum (°C)</Label>
          <Input
            id="eq-min"
            name="tempMin"
            inputMode="text"
            value={min}
            onChange={(e) => setMin(e.target.value)}
            placeholder="aucun"
          />
        </div>
        <div>
          <Label htmlFor="eq-max">Repère maximum (°C)</Label>
          <Input
            id="eq-max"
            name="tempMax"
            inputMode="text"
            value={max}
            onChange={(e) => setMax(e.target.value)}
            placeholder="aucun"
          />
        </div>
      </div>
      {initial.id && (min !== f(initial.tempMin) || max !== f(initial.tempMax)) && (
        <div>
          <Label htmlFor="eq-why" required>
            Motif du changement de plage
          </Label>
          <Input
            id="eq-why"
            name="thresholdReason"
            required
            maxLength={300}
            placeholder="Ex. frigo réservé aux viandes hachées"
          />
        </div>
      )}
      <div>
        <Label htmlFor="eq-food">Denrée la plus sensible stockée</Label>
        <Select id="eq-food" name="foodCategory" defaultValue={initial.foodCategory}>
          <option value="">Non précisée</option>
          {foods.map((x) => (
            <option key={x.code} value={x.code}>
              {x.label}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor="eq-rpd">Relevés attendus par jour</Label>
        <Select id="eq-rpd" name="readingsPerDay" defaultValue={String(initial.readingsPerDay)}>
          <option value="1">1 (ex. à l&apos;ouverture)</option>
          <option value="2">2 (ouverture et fermeture)</option>
          <option value="3">3</option>
          <option value="4">4</option>
        </Select>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="tempTracked" checked={tracked} onChange={(e) => setTracked(e.target.checked)} />
        Suivre la température (apparaît dans la tournée des relevés)
      </label>
      <Button type="submit" disabled={p}>
        {p ? "Enregistrement…" : initial.id ? "Enregistrer" : "Ajouter l'équipement"}
      </Button>
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}

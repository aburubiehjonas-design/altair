"use client";
/** Formulaires des méthodes de refroidissement (page « Méthodes »), à part des écrans de suivi. */
import { useActionGardee } from "@/components/ui/action-gardee";
import { useRef, useState } from "react";
import { OpenedSince } from "@/components/ui/opened-since";
import { archiveCoolingMethodAction, saveCoolingMethodAction } from "./actions";
import { buttonClass, Alert, Input, Label, Select } from "@/components/ui/primitives";
import { useKeptSubmit } from "@/components/ui/kept-submit";

export type MethodRow = {
  id: string;
  name: string;
  method: string;
  equipmentId: string | null;
  maxQuantityKg: string | null;
  container: string | null;
  targetTemp: string;
  maxMinutes: number;
  checkEveryMinutes: number | null;
  steps: string | null;
  archived: boolean;
};

export function MethodForm({
  establishmentId,
  kinds,
  equipment,
  initial,
}: {
  establishmentId: string;
  kinds: readonly { code: string; label: string }[];
  equipment: { id: string; name: string }[];
  initial?: MethodRow;
}) {
  // Première méthode ajoutée : le volet se referme sur sa réponse (tour 109).
  const vu = useRef<HTMLDivElement>(null);
  const [s, action, pending] = useActionGardee(saveCoolingMethodAction, { uneFois: true }, vu);
  const submit = useKeptSubmit(s, action);
  const [kind, setKind] = useState(initial?.method ?? "cellule");
  const p = initial?.id ?? "new";
  return (
    <form
      action={action}
      onSubmit={submit}
      className="space-y-3"
      data-testid={`cooling-method-${initial ? "edit" : "new"}`}
    >
      <input type="hidden" name="establishmentId" value={establishmentId} />
      {initial && <input type="hidden" name="id" value={initial.id} />}
      {initial && <OpenedSince />}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`m-n-${p}`} required>
            Nom
          </Label>
          <Input
            id={`m-n-${p}`}
            name="name"
            required
            maxLength={80}
            defaultValue={initial?.name}
            placeholder="Ex. Cellule cuisine"
          />
        </div>
        <div>
          <Label htmlFor={`m-k-${p}`} required>
            Type
          </Label>
          <Select id={`m-k-${p}`} name="method" value={kind} onChange={(e) => setKind(e.target.value)}>
            {kinds.map((k) => (
              <option key={k.code} value={k.code}>
                {k.label}
              </option>
            ))}
          </Select>
        </div>
        {kind === "cellule" && (
          <div>
            <Label htmlFor={`m-e-${p}`}>Cellule utilisée</Label>
            <Select id={`m-e-${p}`} name="equipmentId" defaultValue={initial?.equipmentId ?? ""}>
              <option value="">Non précisée</option>
              {equipment.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </div>
        )}
        <div>
          <Label htmlFor={`m-q-${p}`}>Quantité max. conseillée (kg)</Label>
          <Input
            id={`m-q-${p}`}
            name="maxQuantityKg"
            inputMode="decimal"
            defaultValue={initial?.maxQuantityKg?.replace(".", ",") ?? ""}
            placeholder="Ex. 10"
          />
        </div>
        <div>
          <Label htmlFor={`m-c-${p}`}>Contenant conseillé</Label>
          <Input
            id={`m-c-${p}`}
            name="container"
            maxLength={80}
            defaultValue={initial?.container ?? ""}
            placeholder="Ex. bac GN 1/1, 5 cm max."
          />
        </div>
        <div>
          <Label htmlFor={`m-t-${p}`}>T° à atteindre (°C, 10 au plus)</Label>
          <Input
            id={`m-t-${p}`}
            name="targetTemp"
            inputMode="decimal"
            defaultValue={initial?.targetTemp.replace(".", ",") ?? "10"}
          />
        </div>
        <div>
          <Label htmlFor={`m-d-${p}`}>Délai (minutes, 120 au plus)</Label>
          <Input
            id={`m-d-${p}`}
            name="maxMinutes"
            inputMode="numeric"
            defaultValue={String(initial?.maxMinutes ?? 120)}
          />
        </div>
        <div>
          <Label htmlFor={`m-r-${p}`}>Rappel&nbsp;: une mesure toutes les (min)</Label>
          <Input
            id={`m-r-${p}`}
            name="checkEveryMinutes"
            inputMode="numeric"
            // Méthode réglée sans rappel : le champ reste vide, sinon l'enregistrer remettait 30 min (C01-193).
            defaultValue={initial ? String(initial.checkEveryMinutes ?? "") : "30"}
            placeholder="Vide : pas de rappel"
          />
        </div>
      </div>
      <div>
        <Label htmlFor={`m-s-${p}`}>Étapes (une par ligne, proposées en un toucher pendant la mesure)</Label>
        <textarea
          id={`m-s-${p}`}
          name="steps"
          rows={3}
          maxLength={600}
          defaultValue={initial?.steps ?? (kind === "paliers" ? "Bain glacé\nPassage en cellule\nChambre froide" : "")}
          className="w-full rounded-btn border border-border bg-field px-3 py-2 text-sm text-fg shadow-xs"
        />
      </div>
      <div ref={vu} aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
      <button
        type="submit"
        disabled={pending}
        className="h-11 rounded-xl bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
      >
        {pending ? "…" : initial ? "Enregistrer" : "Ajouter la méthode"}
      </button>
    </form>
  );
}

export function ArchiveMethod({ id, archived }: { id: string; archived: boolean }) {
  // Le bouton n'écrit pas sa réponse : elle se dit en bas de l'écran.
  const vu = useRef<HTMLElement>(null);
  const [s, action, pending] = useActionGardee(archiveCoolingMethodAction, undefined, vu);
  const submit = useKeptSubmit(s, action);
  return (
    <form action={action} onSubmit={submit} className="inline">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="archived" value={archived ? "0" : "1"} />
      <button type="submit" disabled={pending} className={buttonClass("ghost", "sm")}>
        {archived ? "Remettre dans la liste" : "Retirer de la liste"}
      </button>
      {s.status === "error" && (
        <span role="alert" className="ml-2 text-xs text-danger">
          {s.message}
        </span>
      )}
    </form>
  );
}

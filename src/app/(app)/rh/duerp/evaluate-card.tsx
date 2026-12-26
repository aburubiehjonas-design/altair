"use client";
/**
 * Évaluer les risques un par un : la situation, deux réponses, et le suivant arrive. Chaque risque demandait d'ouvrir son
 * unité, son formulaire de neuf champs et deux listes, vingt-quatre fois de suite au téléphone (C06-184). ALTAIR ne propose
 * aucune réponse : l'évaluation reste celle de l'établissement.
 */
import { useEffect, useRef, useState } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { OpenedSince, useLoadedAt } from "@/components/ui/opened-since";
import { cn } from "@/components/ui/cn";
import { Button, Card, CardTitle, Label } from "@/components/ui/primitives";
import { GRAVITY, PROBABILITY, nextToEvaluate } from "@/lib/compliance/duerp";
import { pluriel } from "@/lib/format/pluriel";
import { archiveRiskAction, saveRiskAction } from "./actions";
import { small } from "./styles";

export type ToEvaluate = {
  id: string;
  unitId: string;
  unit: string;
  hazard: string;
  hazardLabel: string;
  situation: string;
  existingMeasures: string;
  gravity: number | null;
  probability: number | null;
  plannedAction: string;
  actionOwner: string;
  actionDue: string;
  actionStatus: string;
};

function Scale({
  name,
  legend,
  items,
  value,
  short,
}: {
  name: string;
  legend: string;
  items: readonly string[];
  value: number | null;
  /** Réponses d'un ou deux mots : deux par ligne, même au téléphone. */
  short?: boolean;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-meta font-medium text-fg">{legend}</legend>
      <div className={cn("grid gap-2 sm:grid-cols-2", short && "grid-cols-2")}>
        {items.map((label, i) => (
          <label
            key={label}
            className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-sm hover:border-border-strong has-checked:border-accent has-checked:bg-accent-soft has-checked:font-semibold has-focus-visible:ring-2 has-focus-visible:ring-accent"
          >
            <input
              type="radio"
              name={name}
              value={i + 1}
              required
              defaultChecked={value === i + 1}
              className="h-4 w-4 shrink-0 accent-accent"
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function EvaluateCard({ risks }: { risks: ToEvaluate[] }) {
  const [open, setOpen] = useState(false);
  const [skipped, setSkipped] = useState<readonly string[]>([]);
  const title = useRef<HTMLParagraphElement>(null);
  const loadedAt = useLoadedAt(risks);
  const r = nextToEvaluate(risks, skipped);
  const id = open ? r?.id : undefined;
  // Le risque suivant est annoncé et remonte à l'écran : le bouton touché était en bas de la carte.
  useEffect(() => {
    if (!id) return;
    title.current?.focus({ preventScroll: true });
    title.current?.scrollIntoView({ block: "nearest" });
  }, [id]);
  return (
    <Card id="evaluer" className="mb-5 scroll-mt-24" data-duerp-evaluate={risks.length}>
      <CardTitle hint="Deux réponses par risque. Vous pouvez vous arrêter et reprendre plus tard">
        {pluriel(risks.length, "risque")} à évaluer
      </CardTitle>
      {!open ? (
        <Button type="button" onClick={() => setOpen(true)}>
          Évaluer un par un
        </Button>
      ) : !r ? (
        <div className="space-y-3">
          <p className="text-sm text-muted">Vous avez passé les risques qui restent.</p>
          <Button type="button" variant="secondary" onClick={() => setSkipped([])}>
            Reprendre les risques passés
          </Button>
        </div>
      ) : (
        <div key={r.id} data-evaluate-risk={r.situation}>
          <p ref={title} tabIndex={-1} className="mb-3 scroll-mt-24 text-sm outline-none">
            <span className="block text-xs text-muted">
              {r.unit} · {r.hazardLabel}
            </span>
            <span className="block break-words text-base font-semibold">{r.situation}</span>
          </p>
          <ActionForm
            action={saveRiskAction}
            hidden={{
              id: r.id,
              unitId: r.unitId,
              hazard: r.hazard,
              situation: r.situation,
              plannedAction: r.plannedAction,
              actionOwner: r.actionOwner,
              actionDue: r.actionDue,
              actionStatus: r.actionStatus,
            }}
            submit="Enregistrer et continuer"
            className="space-y-4"
          >
            <OpenedSince loadedAt={loadedAt} />
            <Scale
              name="gravity"
              legend="Si l'accident arrive, à quel point est-ce grave ?"
              items={GRAVITY}
              value={r.gravity}
            />
            <Scale
              short
              name="probability"
              legend="Peut-il arriver souvent ?"
              items={PROBABILITY}
              value={r.probability}
            />
            <div>
              <Label htmlFor={`ev-${r.id}`}>Ce que vous faites déjà pour l&apos;éviter (facultatif)</Label>
              <textarea
                id={`ev-${r.id}`}
                name="existingMeasures"
                maxLength={1000}
                rows={2}
                defaultValue={r.existingMeasures}
                className="w-full rounded-btn border border-border px-3 py-2 text-sm text-fg"
              />
            </div>
          </ActionForm>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={small} onClick={() => setSkipped([...skipped, r.id])}>
              Passer
            </button>
            {/* Se remet depuis « Retirés du brouillon » : pas de confirmation à chaque risque. */}
            <ActionForm
              action={archiveRiskAction}
              hidden={{ id: r.id }}
              submit="Pas chez nous, retirer"
              buttonClass={small}
            />
          </div>
        </div>
      )}
    </Card>
  );
}

"use client";
import { useEffect, useRef, useState } from "react";
import { Input, Select } from "@/components/ui/primitives";
import { similarFamily } from "@/lib/purchasing/families";

const NEW = "__nouvelle";

/**
 * Choix de la famille d'un fournisseur (v0.362) : liste des familles prédéfinies et de celles du compte, ou
 * « Nouvelle famille… » pour en créer une. Une nouvelle famille qui ressemble à une famille de la liste est signalée
 * (le serveur la ramène de toute façon à celle-ci : ni faute ni doublon).
 */
export function FamilyPicker({
  id,
  name,
  options,
  defaultValue = "",
  onChange,
  emptyLabel = "Aucune famille",
}: {
  id: string;
  name?: string;
  options: string[];
  defaultValue?: string | null;
  onChange?: (family: string) => void;
  emptyLabel?: string;
}) {
  const initial = defaultValue ?? "";
  const known = (v: string) => !v || options.includes(v);
  const [choice, setChoice] = useState(known(initial) ? initial : NEW);
  const [typed, setTyped] = useState(known(initial) ? "" : initial);
  const value = choice === NEW ? typed.trim() : choice;
  const similar = choice === NEW && typed.trim() ? similarFamily(typed, options) : null;
  const cb = useRef(onChange);
  useEffect(() => {
    cb.current = onChange;
  });
  useEffect(() => {
    cb.current?.(similar ?? value);
  }, [value, similar]);
  // Remis à zéro avec le formulaire (après « Créer le fournisseur »).
  const sel = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    const form = sel.current?.form;
    if (!form) return;
    const onReset = () => {
      setChoice(known(initial) ? initial : NEW);
      setTyped(known(initial) ? "" : initial);
    };
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- known ne dépend que de la liste des familles, fixe pour ce formulaire
  }, [initial]);
  return (
    <div className="flex flex-col gap-2" data-family-picker>
      <Select
        ref={sel}
        id={id}
        value={choice}
        onChange={(e) => setChoice(e.target.value)}
        aria-label={name ? undefined : "Famille"}
      >
        <option value="">{emptyLabel}</option>
        {options.map((f) => (
          <option key={f} value={f}>
            {f}
          </option>
        ))}
        <option value={NEW}>+ Nouvelle famille…</option>
      </Select>
      {choice === NEW && (
        <>
          <Input
            autoFocus
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            maxLength={60}
            placeholder="Nom de la nouvelle famille"
            aria-label="Nom de la nouvelle famille"
            data-family-new
          />
          {similar && (
            <p className="text-xs text-muted">
              Existe déjà :{" "}
              <button
                type="button"
                className="font-semibold text-accent hover:underline"
                onClick={() => {
                  setChoice(similar);
                  setTyped("");
                }}
              >
                {similar}
              </button>
              . Elle sera utilisée.
            </p>
          )}
        </>
      )}
      {name && <input type="hidden" name={name} value={similar ?? value} />}
    </div>
  );
}

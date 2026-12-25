"use client";
import { useEffect, useMemo, useRef } from "react";
import { Alert, Button } from "@/components/ui/primitives";
import { useDraft } from "@/lib/react/use-draft";
import { writeStored } from "@/lib/react/use-stored";
import { isRedirect } from "@/lib/web/envoi-reussi";

/**
 * Saisie d'un formulaire à plusieurs lignes, gardée sur l'appareil jusqu'à l'enregistrement (tour 92). Ses lignes vivent dans
 * React, sans champ nommé : `KeepInput` ne peut pas les remettre.
 * `base` : ce que la page proposait à l'ouverture. Si elle propose autre chose aujourd'hui, la saisie gardée n'est plus offerte.
 */
export function useKeptDraft<T>(
  key: string,
  base: string,
  value: T,
  read: (raw: string | null, base: string) => T | null,
) {
  const snapshot = JSON.stringify({ base, value });
  const draft = useDraft(key, snapshot, true);
  const found = useMemo(() => read(draft.found, base), [draft.found, base, read]);
  const same = found !== null && JSON.stringify(found) === JSON.stringify(value);
  return { found: same ? null : found, drop: draft.drop };
}

/** Envoi réussi (la page suivante s'ouvre) : la saisie gardée n'a plus lieu d'être. */
export const clearingDraft =
  <S,>(key: string, action: (prev: S, f: FormData) => Promise<S>) =>
  async (prev: S, f: FormData): Promise<S> => {
    try {
      return await action(prev, f);
    } catch (e) {
      if (isRedirect(e)) writeStored(key, null);
      throw e;
    }
  };

export function DraftFound({ title, onTake, onDrop }: { title: string; onTake: () => void; onDrop: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  // Formulaire replié (« Nouvelle commande récurrente ») : il s'ouvre, sinon personne ne voit la saisie retrouvée.
  useEffect(() => {
    const d = ref.current?.closest("details");
    if (d) d.open = true;
  }, []);
  return (
    <Alert tone="warning" title={title}>
      <div ref={ref} className="mt-2 flex flex-wrap gap-2" data-draft-found>
        <Button type="button" size="sm" onClick={onTake}>
          Reprendre
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDrop}>
          Effacer
        </Button>
      </div>
    </Alert>
  );
}

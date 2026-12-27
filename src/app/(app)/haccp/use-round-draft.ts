"use client";
import { useMemo, useRef, useState } from "react";
import { readStored, writeStored } from "@/lib/react/use-stored";
import { usePret } from "@/lib/react/use-pret";
import { readRoundDraft, roundDraftFromForm, roundDraftKey } from "@/lib/haccp/round-draft";

/**
 * Tournée interrompue (appel, bouton retour, page rechargée) : les températures déjà tapées reviennent pendant 30 minutes.
 * `round` change à chaque tournée enregistrée ou recommencée.
 */
export function useRoundDraft(establishmentId: string, rows: readonly { id: string }[]) {
  const [round, setRound] = useState(0);
  // Équipements à l'ouverture : une mise à jour de la page pendant la tournée ne relit pas le brouillon.
  const [openingIds] = useState(() => rows.map((r) => r.id));
  const ready = usePret();
  const draftKey = roundDraftKey(establishmentId);
  const kept = useMemo(
    () =>
      ready && round === 0
        ? // eslint-disable-next-line react-hooks/purity -- âge du brouillon, lu une fois à l'ouverture
          readRoundDraft(readStored(draftKey), Date.now(), openingIds)
        : null,
    [ready, round, draftKey, openingIds],
  );
  const startedAt = useRef<number | null>(null);
  const saving = useRef<number | undefined>(undefined);
  const remember = (form: HTMLFormElement) => {
    window.clearTimeout(saving.current);
    // Après la frappe : les champs cachés portent alors la valeur avec son signe.
    saving.current = window.setTimeout(() => {
      startedAt.current ??= kept?.at ?? Date.now();
      const raw = roundDraftFromForm(new FormData(form), startedAt.current);
      if (raw === null) startedAt.current = null;
      if (raw !== null || readStored(draftKey) !== null) writeStored(draftKey, raw);
    }, 200);
  };
  const newRound = () => {
    window.clearTimeout(saving.current);
    startedAt.current = null;
    writeStored(draftKey, null);
    setRound((r) => r + 1);
  };
  return { ready, kept, round, remember, newRound };
}

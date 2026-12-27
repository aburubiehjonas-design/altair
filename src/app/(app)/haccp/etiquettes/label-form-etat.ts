"use client";
/** État de l'étiqueteuse : type, recherche, produit touché, envoi et suite de l'impression. */
import { useEffect, useMemo, useRef, useState } from "react";
import { compareNoms } from "@/lib/format/ordre";
import { trouveMots } from "@/lib/format/sans-accent";
import type { KitchenLabelKind, LabelFormat } from "@/lib/haccp/kitchen-labels";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { ouvrirFenetre } from "@/lib/web/fermer-fenetre";
import { haccpWait, useEnvoiGarde } from "../offline-sync";
import { printLabelAction, type LabelPrintState } from "./actions";
import { idle, labelChoices, type Choice, type LabelFree, type LabelItem, type LabelRecipe } from "./etiquette-commun";
import { pushRecent, usePrinter, useRecents, type PrinterSettings } from "./printer";

export type LiensEtiquette = { pdf: string; direct?: string | null; format: LabelFormat };

export function useEtiqueteuse({
  recipes,
  items,
  free,
  initialKind,
  initialRecipeId,
  imprimer,
}: {
  recipes: LabelRecipe[];
  items: LabelItem[];
  free: LabelFree[];
  initialKind: KitchenLabelKind;
  initialRecipeId: string;
  imprimer: (p: PrinterSettings, links: LiensEtiquette) => void;
}) {
  // Tour 8 : Wi-Fi sans Internet, le bouton restait bloqué sur « Impression… » plusieurs minutes.
  const [s, dispatch, pending] = useEnvoiGarde(
    sansCoupure(printLabelAction, { uneFois: true, attente: haccpWait }),
    idle,
  );
  const [printer, setPrinter] = usePrinter();
  const [kind, setKind] = useState<KitchenLabelKind>(initialKind);
  const [q, setQ] = useState("");
  const recents = useRecents();
  const dialog = useRef<HTMLDialogElement>(null);

  const choices = useMemo(() => labelChoices(kind, recipes, items, free), [kind, recipes, items, free]);

  // Ouverture directe depuis une fiche technique (?fiche=…) : la fiche est choisie dès le premier affichage.
  const [picked, setPicked] = useState<Choice | null>(() =>
    initialRecipeId && kind === "production" ? (choices.find((c) => c.id === initialRecipeId) ?? null) : null,
  );

  const shown = useMemo(() => {
    const rank = (c: Choice) => {
      const i = recents.indexOf(`${kind}:${c.key}`);
      return i < 0 ? 99 : i;
    };
    return choices
      .filter((c) => trouveMots(c.name, q))
      .sort(
        (a, b) => rank(a) - rank(b) || Number(b.days !== null) - Number(a.days !== null) || compareNoms(a.name, b.name),
      );
  }, [choices, q, recents, kind]);

  const open = (c: Choice) => {
    setPicked(c);
    ouvrirFenetre(dialog.current);
  };
  const opensWithChoice = useRef(picked !== null);
  useEffect(() => {
    if (opensWithChoice.current) ouvrirFenetre(dialog.current);
  }, []);

  // Après l'enregistrement : impression lancée, fenêtre fermée, produit remonté dans les récents.
  const handled = useRef<LabelPrintState | null>(null);
  useEffect(() => {
    if (s.status !== "success" || handled.current === s || !s.pdf || !s.format) return;
    handled.current = s;
    if (picked) pushRecent(`${kind}:${picked.key}`);
    dialog.current?.close();
    imprimer(printer, { pdf: s.pdf, direct: s.direct, format: s.format });
  }, [s, printer, picked, kind, imprimer]);

  return {
    s,
    dispatch,
    pending,
    printer,
    setPrinter,
    kind,
    setKind,
    q,
    setQ,
    dialog,
    choices,
    picked,
    setPicked,
    shown,
    open,
  };
}

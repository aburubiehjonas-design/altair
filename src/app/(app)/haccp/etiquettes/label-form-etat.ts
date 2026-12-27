"use client";
/** État de l'étiqueteuse : type, recherche, produit touché, envoi et suite de l'impression. */
import { useEffect, useMemo, useRef, useState } from "react";
import { compareNoms } from "@/lib/format/ordre";
import { trouveMots } from "@/lib/format/sans-accent";
import type { KitchenLabelKind, LabelFormat } from "@/lib/haccp/kitchen-labels";
import { showToast } from "@/components/ui/toast";
import { estMessageCoupure, sansCoupure } from "@/lib/web/coupure-reseau";
import { ouvrirFenetre } from "@/lib/web/fermer-fenetre";
import { haccpWait, useEnvoiGarde } from "../offline-sync";
import { printLabelAction, type LabelPrintState } from "./actions";
import { idle, labelChoices, type Choice, type LabelFree, type LabelItem, type LabelRecipe } from "./etiquette-commun";
import { pushRecent, usePrinter, useRecents, type PrinterSettings } from "./printer";

export type LiensEtiquette = { pdf: string; direct?: string | null; format: LabelFormat };

/** Réponse arrivée quand la fiche n'est plus à l'écran : le message dit de quelle étiquette il parle. */
export const etiquetteManquee = (nom: string, message: string | null) =>
  estMessageCoupure(message)
    ? `Pas de connexion : l'étiquette « ${nom} » n'est pas imprimée. Vérifiez le réseau, puis refaites-la.`
    : `L'étiquette « ${nom} » n'est pas imprimée : ${message ?? "erreur inconnue"}`;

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
  const [s, envoyer, pending] = useEnvoiGarde(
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

  /**
   * Fiche touchée et fiche envoyée. Sur un Wi-Fi lent, on ferme et on touche le produit suivant avant la réponse : elle
   * fermait la fiche du suivant, non imprimée, ou y affichait le refus du premier (C12-293).
   */
  const [ouverture, setOuverture] = useState(0);
  const [envoi, setEnvoi] = useState<{
    ouverture: number;
    cle: string;
    nom: string;
    /** Réponse déjà là au départ de l'envoi : celle d'une étiquette d'avant. */
    avant: LabelPrintState;
  } | null>(null);
  const memeFiche = picked !== null && envoi?.ouverture === ouverture;
  const dispatch = (f: FormData) => {
    if (picked)
      setEnvoi({
        ouverture,
        avant: s,
        cle: `${kind}:${picked.key}`,
        nom: String(f.get("productLabel") ?? "") || picked.name,
      });
    envoyer(f);
  };
  const open = (c: Choice) => {
    setPicked(c);
    setOuverture((n) => n + 1);
    ouvrirFenetre(dialog.current);
  };
  const opensWithChoice = useRef(picked !== null);
  useEffect(() => {
    if (opensWithChoice.current) ouvrirFenetre(dialog.current);
  }, []);

  // Après l'enregistrement : impression lancée, fenêtre fermée, produit remonté dans les récents.
  const handled = useRef<LabelPrintState | null>(null);
  useEffect(() => {
    if (s.status === "idle" || handled.current === s) return;
    if (s.status === "error") {
      handled.current = s;
      if (!memeFiche && envoi) showToast(etiquetteManquee(envoi.nom, s.message), "erreur");
      return;
    }
    if (!s.pdf || !s.format) return;
    handled.current = s;
    if (envoi) pushRecent(envoi.cle);
    if (memeFiche) dialog.current?.close();
    imprimer(printer, { pdf: s.pdf, direct: s.direct, format: s.format });
  }, [s, printer, envoi, memeFiche, imprimer]);

  return {
    s,
    etatFiche: memeFiche && s !== envoi.avant ? s : idle,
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

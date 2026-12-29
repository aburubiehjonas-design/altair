"use client";
import { inPhoneBrowser } from "@/lib/pwa/app-files";
import { Search } from "lucide-react";
import { SEARCH_INPUT } from "@/components/ui/primitives";
import type { KitchenLabelKind } from "@/lib/haccp/kitchen-labels";
import { smoothPrintUrl } from "@/lib/haccp/brother";
import { siRienNeSOuvre } from "@/lib/web/appli-absente";
import { showToast } from "@/components/ui/toast";
import type { PrinterSettings } from "./printer";
import { PrinterPanel } from "./printer-panel";
import { fermerFenetre, surAnnulation } from "@/lib/web/fermer-fenetre";
import { fromItems, type LabelFree, type LabelItem, type LabelPreparer, type LabelRecipe } from "./etiquette-commun";
import { CheckSheet } from "./fiche-etiquette";
import { useEtiqueteuse, type LiensEtiquette } from "./label-form-etat";
import { GrilleEtiquettes, ResultatImpression, TypesEtiquette } from "./label-form-parties";

/** Lance l'impression selon le réglage de l'appareil : Smooth Print (un geste) ou PDF au format du rouleau (AirPrint). */
export function launchPrint(p: PrinterSettings, links: LiensEtiquette) {
  if (p.mode === "brother" && links.direct) {
    window.location.href = smoothPrintUrl(links.direct, links.format, p.roll);
    siRienNeSOuvre(() =>
      showToast(
        "Rien ne sort de l'imprimante ? Vérifiez que Brother Smooth Print est installée sur cet appareil, puis relancez l'impression.",
        "erreur",
      ),
    );
    return;
  }
  // Application des stores (AP-01, v0.590) : sa vue web n'imprime pas un PDF ; le lien signé de l'étiquette s'ouvre dans
  // le navigateur du téléphone (Imprimer, AirPrint), même sur une tablette appairée sans compte.
  if (links.direct && /\bAltairApp\//.test(navigator.userAgent)) {
    window.location.href = inPhoneBrowser(links.direct);
    return;
  }
  try {
    window.open(links.pdf, "_blank", "noopener");
  } catch {
    /* fenêtre bloquée : le lien reste affiché */
  }
}

/**
 * Étiqueteuse (v0.319) : on touche le produit, on vérifie (DLC, préparateur, allergènes déjà remplis depuis la fiche
 * ou le produit), on imprime. Rien à taper quand la durée de conservation est réglée.
 */
export function LabelForm({
  kinds,
  establishmentId,
  recipes,
  items,
  free = [],
  canManage,
  sansFiche,
  today,
  defaultService,
  preparers,
  me,
  initialKind = "production",
  initialRecipeId = "",
}: {
  /** Types proposés (H-17 : plat témoin seulement en option). */
  kinds?: KitchenLabelKind[];
  establishmentId: string;
  recipes: LabelRecipe[];
  items: LabelItem[];
  free?: LabelFree[];
  canManage: boolean;
  /** Quoi faire quand il n'y a aucune fiche technique (dépend des modules du restaurant). */
  sansFiche: string;
  today: string;
  defaultService: "midi" | "soir";
  preparers: LabelPreparer[];
  me: string | null;
  initialKind?: KitchenLabelKind;
  initialRecipeId?: string;
}) {
  const etat = useEtiqueteuse({ recipes, items, free, initialKind, initialRecipeId, imprimer: launchPrint });
  const {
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
  } = etat;
  return (
    <div className="space-y-4">
      <TypesEtiquette
        kinds={kinds}
        kind={kind}
        onKind={(k) => {
          setKind(k);
          setQ("");
        }}
      />

      <div className="flex gap-2">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Chercher un produit</span>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={fromItems(kind) ? "Chercher un produit…" : "Chercher une fiche…"}
            type="search"
            {...SEARCH_INPUT}
            className="h-12 w-full rounded-xl border border-border bg-surface pl-10 pr-3 text-base text-fg"
          />
        </label>
        <PrinterPanel printer={printer} onChange={setPrinter} />
      </div>

      <ResultatImpression
        s={s}
        onRelancer={() => launchPrint(printer, { pdf: s.pdf!, direct: s.direct, format: s.format! })}
      />

      <GrilleEtiquettes kind={kind} q={q} choices={choices} shown={shown} sansFiche={sansFiche} open={etat.open} />

      <dialog
        ref={dialog}
        onCancel={surAnnulation}
        aria-label="Vérifier et imprimer"
        onClose={() => setPicked(null)}
        className="m-auto w-[min(560px,calc(100vw-2rem))] rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30"
        onClick={(e) => {
          if (e.target === dialog.current) fermerFenetre(dialog.current);
        }}
      >
        {picked && (
          <CheckSheet
            key={`${kind}:${picked.key}`}
            choice={picked}
            kind={kind}
            establishmentId={establishmentId}
            today={today}
            defaultService={defaultService}
            preparers={preparers}
            me={me}
            canManage={canManage}
            format={printer.format}
            onFormat={(f) => setPrinter({ format: f })}
            dispatch={dispatch}
            pending={pending}
            state={etat.etatFiche}
            onClose={() => fermerFenetre(dialog.current)}
          />
        )}
      </dialog>
    </div>
  );
}

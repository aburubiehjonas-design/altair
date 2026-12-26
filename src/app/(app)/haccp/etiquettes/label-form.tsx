"use client";
import { sansAccent } from "@/lib/format/sans-accent";
import { inPhoneBrowser } from "@/lib/pwa/app-files";
import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, ChefHat, Package, Printer, Search, Snowflake, Soup } from "lucide-react";
import { SEARCH_INPUT } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import {
  KITCHEN_LABEL_KINDS,
  nomLibrePossible,
  type KitchenLabelKind,
  type LabelFormat,
} from "@/lib/haccp/kitchen-labels";
import { smoothPrintUrl } from "@/lib/haccp/brother";
import { printLabelAction, type LabelPrintState } from "./actions";
import { pushRecent, usePrinter, useRecents, type PrinterSettings } from "./printer";
import { PrinterPanel } from "./printer-panel";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { haccpWait, useEnvoiGarde } from "../offline-sync";
import { fermerFenetre, ouvrirFenetre, surAnnulation } from "@/lib/web/fermer-fenetre";
import {
  fromItems,
  idle,
  labelChoices,
  type Choice,
  type LabelFree,
  type LabelItem,
  type LabelPreparer,
  type LabelRecipe,
} from "./etiquette-commun";
import { CheckSheet } from "./fiche-etiquette";

const KIND_ICON = { production: ChefHat, ouverture: Package, temoin: Soup, decongelation: Snowflake } as const;
const KIND_BUTTON = {
  production: "Préparations",
  ouverture: "Produits entamés",
  temoin: "Plat témoin",
  decongelation: "Décongélation",
} as const;

/** Lance l'impression selon le réglage de l'appareil : Smooth Print (un geste) ou PDF au format du rouleau (AirPrint). */
export function launchPrint(p: PrinterSettings, links: { pdf: string; direct?: string | null; format: LabelFormat }) {
  if (p.mode === "brother" && links.direct) {
    window.location.href = smoothPrintUrl(links.direct, links.format, p.roll);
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
    const f = sansAccent(q.trim());
    const rank = (c: Choice) => {
      const i = recents.indexOf(`${kind}:${c.key}`);
      return i < 0 ? 99 : i;
    };
    return choices
      .filter((c) => !f || sansAccent(c.name).includes(f))
      .sort(
        (a, b) =>
          rank(a) - rank(b) || Number(b.days !== null) - Number(a.days !== null) || a.name.localeCompare(b.name, "fr"),
      );
  }, [choices, q, recents, kind]);

  /** Produit ou plat hors de la base ; le nom déjà cherché est repris. */
  const freeChoice = (name: string): Choice => ({
    key: "autre",
    id: "",
    name,
    days: kind === "temoin" ? 5 : null,
    allergens: [],
    toCheck: true,
    traces: [],
    storageNote: null,
    group: "",
  });
  const open = (c: Choice) => {
    setPicked(c);
    ouvrirFenetre(dialog.current);
  };
  /** Base vide ou nom introuvable : l'étiquette se fait quand même, au nom tapé (préparation : allergènes à cocher). */
  const freeButton = (text: string) => (
    <button
      type="button"
      onClick={() => open(freeChoice(q.trim()))}
      className="min-h-11 rounded-btn border border-border bg-surface px-4 font-semibold text-fg shadow-xs touch-manipulation hover:bg-surface-2"
      data-label-free
    >
      {text}
    </button>
  );
  const freeNoun = kind === "temoin" ? "plat" : kind === "production" ? "préparation" : "produit";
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
    launchPrint(printer, { pdf: s.pdf, direct: s.direct, format: s.format });
  }, [s, printer, picked, kind]);

  return (
    <div className="space-y-4">
      <div
        className={cn("grid gap-2", kinds && kinds.length < 4 ? "grid-cols-3" : "grid-cols-2 sm:grid-cols-4")}
        role="group"
        aria-label="Type d'étiquette"
      >
        {KITCHEN_LABEL_KINDS.filter((k) => !kinds || kinds.includes(k.code)).map((k) => {
          const Icon = KIND_ICON[k.code];
          return (
            <button
              key={k.code}
              type="button"
              onClick={() => {
                setKind(k.code);
                setQ("");
              }}
              aria-pressed={kind === k.code}
              className={cn(
                "flex min-h-16 flex-col items-center justify-center gap-1 rounded-2xl border px-1 text-xs font-semibold touch-manipulation sm:flex-row sm:gap-2 sm:px-2 sm:text-sm",
                kind === k.code
                  ? "border-accent bg-accent-soft text-fg"
                  : "border-border bg-surface text-muted shadow-xs hover:border-border-strong hover:bg-surface-2 hover:text-fg",
              )}
            >
              <Icon className="h-5 w-5" aria-hidden />
              {KIND_BUTTON[k.code]}
            </button>
          );
        })}
      </div>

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

      {s.status === "success" && s.recalled && (
        <p
          role="alert"
          data-label-recalled
          className="rounded-xl border-2 border-danger bg-danger/8 px-4 py-3 text-base font-bold text-danger"
        >
          {s.recalled}
        </p>
      )}
      {s.status === "success" && s.message && (
        <div
          className="flex flex-wrap items-center gap-3 rounded-xl border border-success/40 bg-success/7 px-4 py-3 text-sm"
          role="status"
          data-label-printed
        >
          <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden />
          <span className="min-w-0 flex-1 font-medium">{s.message}</span>
          {s.pdf && s.format && (
            <button
              type="button"
              onClick={() => launchPrint(printer, { pdf: s.pdf!, direct: s.direct, format: s.format! })}
              className="inline-flex h-10 items-center gap-1.5 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:bg-surface-2"
            >
              <Printer className="h-4 w-4" aria-hidden /> Relancer l&apos;impression
            </button>
          )}
        </div>
      )}

      {!choices.length ? (
        <div className="space-y-3 rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted">
          <p>
            {fromItems(kind)
              ? "Aucun produit dans la base : ils arrivent avec les factures et les commandes."
              : `Aucune fiche technique. ${sansFiche} L'étiquette se fait aussi sans fiche : tapez le nom.`}
          </p>
          {freeButton(`Taper le nom ${kind === "production" ? "de la préparation" : `du ${freeNoun}`}`)}
        </div>
      ) : !shown.length ? (
        <div className="space-y-3 p-6 text-center text-sm text-muted">
          <p>Aucun résultat pour « {q} ».</p>
          {freeButton("Faire l'étiquette à ce nom")}
        </div>
      ) : (
        <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 2xl:grid-cols-4" aria-label="Produits">
          {nomLibrePossible(
            choices.map((c) => c.name),
            q,
          ) && (
            <li>
              <button
                type="button"
                data-label-free
                onClick={() => open(freeChoice(q.trim()))}
                className="flex h-full min-h-[88px] w-full flex-col items-start justify-center rounded-2xl border border-dashed border-border bg-surface p-3 text-left text-sm text-muted touch-manipulation hover:bg-surface-2"
              >
                <span className="line-clamp-2 max-w-full wrap-anywhere font-semibold text-fg">
                  {q.trim() ? `« ${q.trim()} »` : `Autre ${freeNoun}`}
                </span>
                {kind === "production" ? "sans fiche technique" : "hors de la base"}
                {q.trim() ? ", à ce nom" : ", nom à taper"}
              </button>
            </li>
          )}
          {shown.slice(0, 120).map((c) => (
            <li key={c.key}>
              <button
                type="button"
                onClick={() => open(c)}
                data-label-choice={c.name}
                className="flex h-full min-h-[88px] w-full flex-col items-start justify-between gap-2 rounded-2xl border border-border bg-surface p-3 text-left shadow-xs touch-manipulation hover:border-border-strong hover:bg-surface-2 active:bg-accent-soft"
              >
                <span className="line-clamp-2 min-w-0 max-w-full wrap-anywhere text-body font-semibold leading-snug text-fg">
                  {c.name}
                </span>
                <span className="flex flex-wrap items-center gap-1.5 text-xs">
                  {c.days !== null ? (
                    <span className="rounded-full bg-success/15 px-2 py-0.5 font-semibold text-success">
                      {kind === "temoin" ? "5 jours" : `J+${c.days}`}
                    </span>
                  ) : (
                    <span className="rounded-full bg-warning/15 px-2 py-0.5 font-semibold text-warning">
                      Durée à indiquer
                    </span>
                  )}
                  {c.allergens.length > 0 && (
                    <span className="text-muted">
                      {c.allergens.length} allergène{c.allergens.length > 1 ? "s" : ""}
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
          {shown.length > 120 && (
            <li className="col-span-full p-2 text-center text-sm text-muted">
              120 affichés sur {shown.length}&nbsp;: cherchez le nom pour trouver les autres.
            </li>
          )}
        </ul>
      )}

      <dialog
        ref={dialog}
        onCancel={surAnnulation}
        aria-label="Vérifier et imprimer"
        onClose={() => setPicked(null)}
        className="m-auto w-[min(560px,calc(100vw-2rem))] rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30 backdrop:backdrop-blur-sm"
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
            state={s}
            onClose={() => fermerFenetre(dialog.current)}
          />
        )}
      </dialog>
    </div>
  );
}

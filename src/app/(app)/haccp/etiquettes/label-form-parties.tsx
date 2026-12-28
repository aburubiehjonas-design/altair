"use client";
/** Morceaux de l'étiqueteuse (`label-form.tsx`) : types, résultat de l'impression, produits à toucher. */
import { CheckCircle2, ChefHat, Package, Printer, Snowflake, Soup } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { KITCHEN_LABEL_KINDS, nomLibrePossible, type KitchenLabelKind } from "@/lib/haccp/kitchen-labels";
import type { LabelPrintState } from "./actions";
import { fromItems, type Choice } from "./etiquette-commun";

const KIND_ICON = { production: ChefHat, ouverture: Package, temoin: Soup, decongelation: Snowflake } as const;
const KIND_BUTTON = {
  production: "Préparations",
  ouverture: "Produits entamés",
  temoin: "Plat témoin",
  decongelation: "Décongélation",
} as const;

export function TypesEtiquette({
  kinds,
  kind,
  onKind,
}: {
  kinds?: KitchenLabelKind[];
  kind: KitchenLabelKind;
  onKind: (k: KitchenLabelKind) => void;
}) {
  return (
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
            onClick={() => onKind(k.code)}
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
  );
}

export function ResultatImpression({ s, onRelancer }: { s: LabelPrintState; onRelancer: () => void }) {
  return (
    <>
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
          <span className="min-w-0 flex-1 basis-48 font-medium">{s.message}</span>
          {s.pdf && s.format && (
            <button
              type="button"
              onClick={onRelancer}
              className="inline-flex h-10 items-center gap-1.5 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:bg-surface-2"
            >
              <Printer className="h-4 w-4" aria-hidden /> Relancer l&apos;impression
            </button>
          )}
        </div>
      )}
    </>
  );
}

function Tuile({ c, kind, onOpen }: { c: Choice; kind: KitchenLabelKind; onOpen: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        data-label-choice={c.name}
        className="flex h-full min-h-[88px] w-full flex-col items-start justify-between gap-2 rounded-2xl border border-border bg-surface p-3 text-left shadow-xs touch-manipulation hover:border-border-strong hover:bg-surface-2 active:bg-accent-soft"
      >
        <span className="line-clamp-3 min-w-0 max-w-full wrap-anywhere text-body font-semibold leading-snug text-fg">
          {c.name}
        </span>
        <span className="flex flex-wrap items-center gap-1.5 text-xs">
          {c.days !== null ? (
            <span className="rounded-full bg-success/15 px-2 py-0.5 font-semibold text-success">
              {kind === "temoin" ? "5 jours" : `J+${c.days}`}
            </span>
          ) : (
            <span className="rounded-full bg-warning/15 px-2 py-0.5 font-semibold text-warning">Durée à indiquer</span>
          )}
          {c.allergens.length > 0 && (
            <span className="text-muted">
              {c.allergens.length} allergène{c.allergens.length > 1 ? "s" : ""}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

/** Produits et fiches à toucher ; base vide ou nom introuvable, l'étiquette se fait au nom tapé. */
export function GrilleEtiquettes({
  kind,
  q,
  choices,
  shown,
  sansFiche,
  open,
}: {
  kind: KitchenLabelKind;
  q: string;
  choices: Choice[];
  shown: Choice[];
  sansFiche: string;
  open: (c: Choice) => void;
}) {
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
  return (
    <>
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
                <span className="line-clamp-3 max-w-full wrap-anywhere font-semibold text-fg">
                  {q.trim() ? `« ${q.trim()} »` : `Autre ${freeNoun}`}
                </span>
                {kind === "production" ? "sans fiche technique" : "hors de la base"}
                {q.trim() ? ", à ce nom" : ", nom à taper"}
              </button>
            </li>
          )}
          {shown.slice(0, 120).map((c) => (
            <Tuile key={c.key} c={c} kind={kind} onOpen={() => open(c)} />
          ))}
          {shown.length > 120 && (
            <li className="col-span-full p-2 text-center text-sm text-muted">
              120 affichés sur {shown.length}&nbsp;: cherchez le nom pour trouver les autres.
            </li>
          )}
        </ul>
      )}
    </>
  );
}

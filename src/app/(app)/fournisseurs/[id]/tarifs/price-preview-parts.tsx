"use client";
import { useMemo } from "react";
import type { PreviewRow, PriceImportState } from "./actions";
import { Alert, Badge, Button } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { applicable } from "./price-row";

/** Lignes montrées d'un coup : au-delà, le bouton « Enregistrer » se retrouvait 60 écrans plus bas. */
export const PAGE = 50;

type Preview = Extract<PriceImportState, { status: "preview" }>;

const countsOf = (rows: PreviewRow[]) => {
  const c = { strong: 0, up: 0, down: 0, unknown: 0, unit: 0 };
  for (const x of rows) {
    if (x.status === "hausse_forte") c.strong++;
    if (x.status === "hausse") c.up++;
    if (x.status === "unite_differente") c.unit++;
    if (x.status === "baisse") c.down++;
    if (!applicable(x) && !x.proposal) c.unknown++;
  }
  return c;
};

/** Fichier lu, compte des hausses et des baisses, et ce qu'il faut vérifier avant d'appliquer. */
export function PriceSummary({
  state,
  t,
  onCheck,
}: {
  state: Preview;
  /** Seuil de forte hausse, écrit à la française. */
  t: string;
  /** Tout cocher ou tout décocher. */
  onCheck: (all: boolean) => void;
}) {
  const counts = useMemo(() => countsOf(state.rows), [state.rows]);
  return (
    <>
      <p className="text-xs text-muted">
        {state.supplierName && (
          <span className="mr-1 font-semibold text-fg" data-price-recognized>
            Fournisseur reconnu : {state.supplierName} ·
          </span>
        )}
        {state.fileName} ·{" "}
        {state.sheets.length
          ? `${pluriel(state.sheets.length, "feuille lue")} : ${state.sheets.join(", ")}`
          : state.headerLine
            ? `en-tête ligne ${state.headerLine}`
            : "lu sur la photo, vérifiez les prix"}{" "}
        · colonnes lues : {[state.columns.ref, state.columns.name, state.columns.price].filter(Boolean).join(", ")} ·{" "}
        {pluriel(state.rows.length, "ligne")}
      </p>
      <div className="flex flex-wrap gap-2 text-xs">
        {counts.strong > 0 && (
          <Badge tone="danger">
            {pluriel(counts.strong, "hausse")} &gt; {t} %
          </Badge>
        )}
        <Badge tone="warning">{pluriel(counts.up, "hausse")}</Badge>
        <Badge tone="success">{pluriel(counts.down, "baisse")}</Badge>
        {counts.unknown > 0 && (
          <Badge>{pluriel(counts.unknown, "ligne non applicable", "lignes non applicables")}</Badge>
        )}
      </div>
      {state.notHt && (
        <Alert tone="danger" title={`La colonne « ${state.columns.price} » n'est pas un prix d'achat HT`}>
          <p className="text-sm" data-price-not-ht>
            ALTAIR enregistre des prix hors taxes : ces prix seraient trop élevés dans vos coûts. Demandez à votre
            fournisseur un tarif avec une colonne « Prix HT », puis déposez-le ici.
          </p>
        </Alert>
      )}
      <CheckAll onCheck={onCheck} />
      {counts.unit > 0 && (
        <Alert
          tone="warning"
          title={`${pluriel(counts.unit, "prix", "prix")} dans une autre unité que la fiche produit`}
        >
          <p className="text-sm" data-price-unit-doubt>
            Exemple : prix au carton pour un produit suivi au kilo. Ces lignes sont décochées, et « Tout cocher » ne les
            coche pas. Cochez-les seulement si le nouveau prix affiché est le bon.
          </p>
        </Alert>
      )}
      {counts.strong > 0 && (
        <Alert
          tone="danger"
          title={`${pluriel(counts.strong, "produit augmente", "produits augmentent")} de plus de ${t} %`}
        >
          Vérifiez ces lignes avant d&apos;appliquer : erreur d&apos;unité, de colis, ou vraie hausse à négocier.
        </Alert>
      )}
    </>
  );
}

/** Tout cocher / Tout décocher (Jonas, 13/12/2026) : prix et nouveaux produits ensemble. */
function CheckAll({ onCheck }: { onCheck: (all: boolean) => void }) {
  return (
    <div className="flex gap-2" data-price-check-all>
      <button
        type="button"
        onClick={() => onCheck(true)}
        className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-semibold hover:border-border-strong"
      >
        Tout cocher
      </button>
      <button
        type="button"
        onClick={() => onCheck(false)}
        className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-semibold hover:border-border-strong"
        data-price-uncheck-all
      >
        Tout décocher
      </button>
    </div>
  );
}

export function MoreRows({ shown, total, setShown }: { shown: number; total: number; setShown: (n: number) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" data-price-more>
      <Button type="button" variant="secondary" size="sm" onClick={() => setShown(shown + PAGE)}>
        Voir {Math.min(PAGE, total - shown)} lignes de plus
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => setShown(total)}>
        Tout afficher
      </Button>
      <span className="text-muted">
        {shown} lignes affichées sur {total}. Les lignes cochées plus bas seront aussi enregistrées.
      </span>
    </div>
  );
}

/** Plusieurs prix par ligne : la colonne lue se confirme avant d'enregistrer. */
export function ColumnCheck({ columns }: { columns: NonNullable<Preview["priceColumns"]> }) {
  return (
    <Alert
      tone="warning"
      title={`Ce document a jusqu'à ${columns.count} prix par ligne : vous lisez la colonne ${columns.chosen}.`}
    >
      <p className="text-sm">
        Prix au kilo ou au colis ? Vérifiez quelques lignes. Si ce n&apos;est pas la bonne colonne, choisissez-la
        au-dessus et relisez le document.
      </p>
      <label className="mt-2 flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" required className="h-4 w-4 accent-[var(--accent)]" data-price-column-ok />
        J&apos;ai vérifié que la colonne lue est le bon prix
      </label>
    </Alert>
  );
}

"use client";
import { unitCount } from "@/lib/format/quantite";
import { Button, Input } from "@/components/ui/primitives";
import { Stepper } from "@/components/ui/stepper";
import { D, formatEUR } from "@/lib/finance";
import { closeNote } from "@/lib/purchasing/product-search";
import { fmtQ, okNum } from "./formulaire-commun";
import { type CatalogRow } from "./editeur-produits";
import { type OrderEditorState } from "./editeur-etat";

/** Étiquette courte de la source du prix prérempli (K-122) ; le détail est dans l'infobulle. */
const PRICE_SOURCE_TAG: Record<string, string> = {
  offre: "offre",
  facture: "dernier",
  reception: "dernier",
  transfert: "dernier",
  catalogue: "cat.",
};

/** Colonnes de la liste de commande sur ordinateur ; sur téléphone chaque produit devient une carte. */
const GRID = "xl:grid-cols-[minmax(0,2fr)_6rem_6rem_7rem_13rem_8rem_7rem]";

/** Nom du produit ; sur téléphone, son stock et la quantité conseillée dessous. */
function OrderRowName({ o, r }: { o: OrderEditorState; r: CatalogRow }) {
  const { set } = o;
  return (
    <div className="order-1 min-w-0 flex-1 basis-40 xl:order-none">
      <span className="font-medium">{r.name}</span>
      {r.supplierRef && <span className="ml-2 text-xs text-muted">{r.supplierRef}</span>}
      {r.family && <p className="hidden text-xs text-muted xl:block">{r.family}</p>}
      <p className="text-xs text-muted xl:hidden">
        {r.family && `${r.family} · `}Stock :{" "}
        {r.stock === null ? (
          "inconnu"
        ) : (
          <span className={r.status === "rupture" ? "text-danger" : r.status === "sous_minimum" ? "text-warning" : ""}>
            {unitCount(r.stock, r.unit)}
          </span>
        )}
        {!new D(r.incoming).isZero() && ` · en livraison ${unitCount(r.incoming, r.unit)}`}
        {r.suggested && (
          <>
            {" · "}
            <span className="-my-3 inline-flex items-center gap-1 whitespace-nowrap">
              conseillé
              <button
                type="button"
                className="font-medium text-accent underline underline-offset-2"
                onClick={() => set(r.itemId, { amount: fmtQ(r.suggested!) })}
              >
                {unitCount(r.suggested, r.packSize ? (r.packLabel ?? "colis") : r.unit)}
              </button>
            </span>
          </>
        )}
      </p>
    </div>
  );
}

/** Stock, en livraison et conseillé : trois colonnes sur ordinateur seulement. */
function OrderRowStock({ r }: { r: CatalogRow }) {
  return (
    <>
      <span className="num hidden text-right xl:block">
        {r.stock === null ? (
          <span className="text-xs text-muted">inconnu</span>
        ) : (
          <span className={r.status === "rupture" ? "text-danger" : r.status === "sous_minimum" ? "text-warning" : ""}>
            {unitCount(r.stock, r.unit)}
          </span>
        )}
      </span>
      <span className="num hidden text-right text-muted xl:block">
        {new D(r.incoming).isZero() ? "—" : unitCount(r.incoming, r.unit)}
      </span>
      <span className="num hidden text-right xl:block">
        {r.suggested ? unitCount(r.suggested, r.packSize ? (r.packLabel ?? "colis") : r.unit) : "—"}
      </span>
    </>
  );
}

/** Un produit du bon : stock, quantité conseillée, quantité commandée et prix. */
function OrderRow({ o, r }: { o: OrderEditorState; r: CatalogRow }) {
  const { values, set, lineHt } = o;
  const v = values[r.itemId] ?? { amount: "", price: "" };
  const ht = lineHt(r);
  const orderUnit = r.packSize ? `${r.packLabel ?? "colis"} × ${unitCount(r.packSize, r.unit)}` : r.unit;
  // « kg », « L » : au téléphone et sur iPad, l'unité se lit à côté du prix (« €/kg ») au lieu de prendre une ligne.
  const shortUnit = orderUnit.length <= 2;
  const bad = v.amount !== "" && !okNum(v.amount);
  return (
    <li
      data-ligne={r.itemId}
      className={`${GRID} flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 xl:grid ${ht ? "bg-success/8" : ""}`}
    >
      <OrderRowName o={o} r={r} />
      <OrderRowStock r={r} />
      <div className="order-3 min-w-0 xl:order-none">
        <Stepper
          label={`Quantité ${r.name}`}
          value={v.amount}
          onChange={(x) => set(r.itemId, { amount: x })}
          invalid={bad}
        />
        <p className={`mt-0.5 text-xs text-muted ${shortUnit ? "max-xl:hidden" : ""}`}>{orderUnit}</p>
      </div>
      <div className="order-4 flex grow basis-28 flex-wrap items-center justify-end gap-x-1 xl:order-none xl:justify-start">
        <Input
          aria-label={`Prix ${r.name}`}
          value={v.price}
          onChange={(e) => set(r.itemId, { price: e.target.value })}
          inputMode="decimal"
          aria-invalid={(v.amount !== "" && !okNum(v.price)) || undefined}
          className="h-11 w-20! text-right aria-[invalid=true]:border-danger xl:h-8 xl:w-24!"
          placeholder="0,00"
        />
        <span className="text-xs text-muted">
          {shortUnit && <span className="block xl:hidden">€/{r.unit}</span>}
          {r.priceSource && (
            <span
              className={`text-xs ${r.priceSource === "offre" ? "text-accent" : "text-muted"}`}
              title={r.priceHint ?? undefined}
            >
              {PRICE_SOURCE_TAG[r.priceSource] ?? r.priceSource}
            </span>
          )}
        </span>
        {/* Vendu au colis, le prix reste celui de l'unité : sans elle, on tapait le prix du carton (C03-379). */}
        {!shortUnit && (
          <p className="mt-0.5 basis-full text-right text-xs text-muted xl:hidden" data-price-unit>
            €/{r.unit}
          </p>
        )}
      </div>
      <span className="num order-2 self-start text-right text-sm font-medium empty:hidden xl:order-none xl:self-auto xl:font-normal">
        {ht ? formatEUR(ht) : ""}
      </span>
    </li>
  );
}

/** Liste des produits du fournisseur. */
export function OrderLines({ o }: { o: OrderEditorState }) {
  const { q, shown, close, drawn, showMore } = o;
  return (
    <div className="rounded-xl border border-border">
      <div
        className={`${GRID} hidden gap-x-3 rounded-t-xl border-b border-border bg-surface-2/70 px-3 py-2.5 text-xs font-semibold text-muted xl:grid`}
        aria-hidden
      >
        <span>Produit</span>
        <span className="text-right">En stock</span>
        <span className="text-right">En livraison</span>
        <span className="text-right">Conseillé</span>
        <span>Quantité commandée</span>
        <span>Prix HT / unité</span>
        <span className="text-right">Montant HT</span>
      </div>
      {close && shown.length > 0 && (
        <p className="px-3 pt-3 text-sm text-warning" role="status" data-close-names>
          {closeNote(q)}
        </p>
      )}
      {!shown.length && (
        <p className="px-3 py-4 text-sm text-muted" role="status">
          {q ? `Aucun produit ne correspond à « ${q} ».` : "Aucune quantité saisie pour l'instant."}
        </p>
      )}
      <ul className="divide-y divide-border/60">
        {drawn.map((r) => (
          <OrderRow key={r.itemId} o={o} r={r} />
        ))}
      </ul>
      {shown.length > drawn.length && (
        <div className="border-t border-border p-3">
          <Button type="button" variant="secondary" className="w-full" onClick={showMore} data-order-more>
            Afficher plus de produits ({shown.length - drawn.length})
          </Button>
        </div>
      )}
      <p className="border-t border-border px-3 py-2 text-xs text-muted">
        Prix prérempli : offre de ce fournisseur si elle existe (« offre »), sinon dernier prix connu (« dernier »),
        sinon prix catalogue (« cat. »).
      </p>
    </div>
  );
}

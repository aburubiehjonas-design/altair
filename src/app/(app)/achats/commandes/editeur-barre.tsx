"use client";
import { francoAmount } from "@/lib/purchasing/franco";
import { Badge, Button } from "@/components/ui/primitives";
import { formatEUR } from "@/lib/finance";
import { NumberFault, numberFault } from "@/components/purchasing/number-fault";
import { MinimumBar } from "@/components/purchasing/minimum-bar";
import { Result, okNum } from "./formulaire-commun";
import { type OrderEditorProps, type OrderEditorState } from "./editeur-etat";

/** Produits, frais de livraison, total et minimum du fournisseur. */
function OrderTotals({
  o,
  supplier,
  group,
}: {
  o: OrderEditorState;
  supplier: OrderEditorProps["supplier"];
  group: OrderEditorProps["group"];
}) {
  const { filled, linesHt, fee, franco, fst, below } = o;
  return (
    <dl
      className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 text-sm sm:grid-cols-[auto_auto_auto_auto] sm:gap-x-6"
      aria-live="polite"
    >
      <dt className="text-muted">Produits ({filled.length})</dt>
      <dd className="num text-right">{formatEUR(linesHt)}</dd>
      {group ? (
        <>
          <dt className="text-muted">Frais de livraison</dt>
          <dd className="text-right text-xs text-muted">répartis sur la commande groupée</dd>
        </>
      ) : (
        <>
          <dt className="text-muted">Frais de livraison</dt>
          <dd className="num text-right">{formatEUR(fee)}</dd>
        </>
      )}
      <dt className="font-semibold">{group ? "Produits HT" : "Total HT"}</dt>
      <dd className="num text-right font-semibold">{formatEUR(group ? linesHt : linesHt.add(fee))}</dd>
      {franco && fst && (
        <>
          <dt className="text-muted">Minimum {francoAmount(franco.unit, franco.min).replace(/ HT$/, "")}</dt>
          <dd className="text-right">
            {below ? (
              <Badge tone="danger">manque {francoAmount(franco.unit, fst.missing).replace(/ HT$/, "")}</Badge>
            ) : (
              <Badge tone="success">atteint</Badge>
            )}
          </dd>
        </>
      )}
      {supplier.cutoff && (
        <>
          <dt className="text-muted">Heure limite</dt>
          <dd className="text-right">{supplier.cutoff}</dd>
        </>
      )}
    </dl>
  );
}

/** Enregistrer, valider, ou rejoindre la commande groupée. */
function OrderButtons({
  o,
  supplier,
  group,
}: {
  o: OrderEditorState;
  supplier: OrderEditorProps["supplier"];
  group: OrderEditorProps["group"];
}) {
  const { p, filled, invalid } = o;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {!group &&
        (supplier.email ? (
          <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" name="email" value="1" defaultChecked data-send-email /> Envoyer par e-mail à{" "}
            {supplier.email}
          </label>
        ) : (
          <span className="text-xs text-muted">
            Pas d&apos;adresse e-mail sur la fiche fournisseur : bon à transmettre vous-même.
          </span>
        ))}
      <Button type="submit" name="intent" value="save" variant="secondary" disabled={p || invalid}>
        Enregistrer
      </Button>
      {group ? (
        group.href && (
          <a
            href={group.href}
            className="inline-flex h-10 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
          >
            Commande groupée{group.number ? ` ${group.number}` : ""} →
          </a>
        )
      ) : (
        <Button type="submit" name="intent" value="send" disabled={p || invalid || !filled.length}>
          Valider la commande
        </Button>
      )}
    </div>
  );
}

/** Barre du bas : ce qui bloque, le total et les boutons. */
export function OrderBar({
  o,
  supplier,
  group,
}: {
  o: OrderEditorState;
  supplier: OrderEditorProps["supplier"];
  group: OrderEditorProps["group"];
}) {
  const { s, values, setQ, filled, franco, progress, faulty, invalid } = o;
  return (
    <>
      {/* Écran bas (petit téléphone, paysage) : la barre prenait la moitié de l'écran et cachait les produits ; elle suit la page. */}
      <div className="sticky bottom-[var(--tabbar-h)] [@media(max-height:640px)]:static z-10 -mx-4 border-t border-border bg-surface/95 px-4 py-3 sm:-mx-6 sm:px-6 backdrop-blur">
        <Result s={s} className="mb-3" />
        {faulty[0] && (
          <NumberFault
            id={faulty[0].itemId}
            name={faulty[0].name}
            why={
              okNum(values[faulty[0].itemId]!.amount)
                ? numberFault(values[faulty[0].itemId]!.price, "prix")
                : numberFault(values[faulty[0].itemId]!.amount, "quantité")
            }
            others={faulty.length - 1}
            reveal={() => setQ("")}
          />
        )}
        {!invalid && !filled.length && !group && (
          <p className="mb-2 text-xs text-muted">Notez la quantité d&apos;au moins un produit pour valider.</p>
        )}
        {progress && franco && <MinimumBar progress={progress} min={franco.min} unit={franco.unit} className="mb-3" />}
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <OrderTotals o={o} supplier={supplier} group={group} />
          <OrderButtons o={o} supplier={supplier} group={group} />
        </div>
      </div>
    </>
  );
}

/** Écarts de stock : le tableau, un produit par ligne, les plus gros écarts en tête. */
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { PHONE_CARDS_TABLETTE, vide } from "@/components/ui/phone-cards";
import Link from "next/link";
import { formatUnitPrice } from "@/lib/finance";
import { tableClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { Pager } from "@/components/ui/pager";
import { GAP_PAGE, eur, missing, q, type Ecarts } from "./ecarts-commun";

export function TableauDesEcarts({
  gap,
  est,
  showAll,
  askedPage,
}: {
  gap: Ecarts;
  est: string;
  showAll: boolean;
  askedPage: number;
}) {
  const pages = Math.max(1, Math.ceil(gap.rows.length / GAP_PAGE));
  const page = Math.min(pages, Math.max(1, askedPage));
  const rows = showAll ? gap.rows : gap.rows.slice((page - 1) * GAP_PAGE, page * GAP_PAGE);
  const link = (extra: Record<string, string>) => {
    const u = new URLSearchParams({ e: est, debut: gap.opening.id, fin: gap.closing.id, ...extra });
    return `/stocks/ecarts?${u.toString()}`;
  };
  const sansFiche = gap.rows.filter((r) => !r.covered && !r.closingOldUnit).length;
  return (
    <div className="overflow-x-auto">
      {sansFiche > 0 && (
        <p className="mb-3 text-xs text-muted" data-non-couverts>
          {pluriel(sansFiche, "produit")} « non couvert{sansFiche > 1 ? "s" : ""} » : aucune fiche vendue ne{" "}
          {sansFiche > 1 ? "les " : "l'"}utilise, écart non calculé.
        </p>
      )}
      <table className={`${tableClass} ${PHONE_CARDS_TABLETTE}`}>
        <thead>
          <tr>
            <th>Produit</th>
            <th className="text-right">Stock initial</th>
            <th className="text-right">Entrées</th>
            <th className="text-right" title="Transferts reçus moins transferts envoyés (inclus dans les entrées)">
              dont transferts
            </th>
            <th className="text-right">Stock final</th>
            <th className="text-right">Réel</th>
            <th className="text-right">Pertes</th>
            <th className="text-right">Théorique</th>
            <th className="text-right">Écart inexpliqué</th>
            <th className="text-right">Coût unitaire</th>
            <th className="text-right">Écart valorisé</th>
            <th className="text-right">Rotation</th>
          </tr>
        </thead>
        <tbody>{rows.map((r) => ligneEcart(r, est))}</tbody>
      </table>
      <MotsDuTableau
        mots={{
          Réel: "Ce qui est vraiment sorti du stock : stock initial + entrées − stock final.",
          Pertes: "Ce que vous avez déclaré jeté, cassé ou perdu.",
          Théorique: "Ce que vos ventes auraient dû consommer, d'après vos fiches techniques.",
          "Écart inexpliqué":
            "Ce qui est sorti du stock sans vente ni perte déclarée. Au-dessus de 0 : portions trop généreuses, repas du personnel, oubli, vol ou ventes pas encore importées.",
          "Écart valorisé": "Le même écart, en euros.",
          Rotation:
            "Combien de fois le stock s'est renouvelé sur la période. Entre parenthèses, le nombre de jours que dure votre stock.",
        }}
      />
      <Pager
        className="mt-4"
        page={page}
        pages={pages}
        href={(n) => link(n > 1 ? { p: String(n) } : {})}
        all={pages > 1 || showAll ? { href: link({ tout: "1" }), active: showAll, pagedHref: link({}) } : undefined}
      />
      <p className="mt-3 text-xs text-muted">
        Réel = stock initial + entrées (factures hors commande − avoirs, réceptions) − stock final. Inexpliqué = réel −
        pertes − théorique : positif, plus consommé qu&apos;attendu (portions, gaspillage non déclaré, vol, ventes non
        importées). Produit laissé vide à la fin : hors des totaux ; laissé vide au début : pris à 0. Théorique :
        composition actuelle des fiches appliquée aux ventes de la période. Estimation de gestion, Pennylane reste la
        comptabilité officielle.
      </p>
    </div>
  );
}

/** Une ligne du tableau. Une fonction, pas un composant : le tableau en fiches du téléphone lit ses cellules. */
function ligneEcart(r: Ecarts["rows"][number], est: string) {
  // Compté en fûts puis suivi en litres : « 3 L » serait faux, le nombre n'est pas montré (C12-171).
  const avant = r.openingOldUnit;
  return (
    <tr key={r.item.id} data-gap={r.item.name}>
      <td>
        <Link href={`/stocks/produits/${r.item.id}?e=${est}`} className="font-medium hover:text-accent">
          {r.item.name}
        </Link>
        {r.warnings.length > 0 && (
          <ul className="mt-0.5 text-xs text-warning">
            {r.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}
      </td>
      <td data-label="Stock initial" className="num text-right">
        {avant ? missing : q(r.opening, r.item.unit)}
      </td>
      <td data-label="Entrées" className="num text-right">
        {avant ? missing : q(r.purchased, r.item.unit)}
      </td>
      <td data-label="dont transferts" className={`num text-right text-muted ${vide(r.transfers.isZero())}`}>
        {r.transfers.isZero() ? "—" : avant ? missing : q(r.transfers, r.item.unit)}
      </td>
      <td data-label="Stock final" className="num text-right">
        {/* Tour 87 : jamais compté à la fin = inconnu ; « 0 kg » et une consommation inventée s'affichaient. */}
        {!r.closingOldUnit && (r.countedAtClose || !r.countedAtOpen) ? q(r.closing, r.item.unit) : missing}
      </td>
      <td data-label="Réel" className="num text-right">
        {r.uncountedAtClose || avant ? missing : q(r.actual, r.item.unit)}
      </td>
      <td data-label="Pertes" className="num text-right">
        {avant && !r.lost.isZero() ? missing : q(r.lost, r.item.unit)}
      </td>
      <td data-label="Théorique" className="num text-right">
        <div className="min-w-0">
          {r.covered ? (
            q(r.theoretical, r.item.unit)
          ) : (
            <span className="text-xs text-muted">{r.closingOldUnit ? "—" : "non couvert"}</span>
          )}
        </div>
      </td>
      <td
        data-label="Écart inexpliqué"
        className={`num text-right font-medium ${vide(!r.covered || r.uncountedAtClose)}`}
      >
        <div className="min-w-0">
          {r.uncountedAtClose ? (
            missing
          ) : r.covered ? (
            q(r.unexplained, r.item.unit)
          ) : (
            <span className="text-xs text-muted">—</span>
          )}
        </div>
      </td>
      <td data-label="Coût unitaire" className="num text-right text-muted">
        {r.unitCost && !r.closingOldUnit ? formatUnitPrice(r.unitCost.toDecimalPlaces(4)) : missing}
      </td>
      <td data-label="Écart valorisé" className={`num text-right ${vide(!r.covered || r.uncountedAtClose)}`}>
        <div className="min-w-0">
          {r.uncountedAtClose ? (
            missing
          ) : r.covered ? (
            eur(r.values.unexplained)
          ) : (
            <span className="text-xs text-muted">—</span>
          )}
        </div>
      </td>
      <td data-label="Rotation" className="num text-right text-muted">
        {r.rotation && !r.uncountedAtClose
          ? `${r.rotation.toString().replace(".", ",")} (${r.daysOfStock!.toString().replace(".", ",")} j)`
          : missing}
      </td>
    </tr>
  );
}

/** Détail d'une commande : contrôle de réception, commandé, reçu et facturé. */
import { PHONE_CARDS_TROIS, vide } from "@/components/ui/phone-cards";
import { unitCount } from "@/lib/format/quantite";
import { CONTROL_ORIGIN_LABEL, fmtThreshold } from "@/lib/finance";
import { Badge, CardTitle, tableClass } from "@/components/ui/primitives";
import type { OrderView } from "./view-data";

type Controle = NonNullable<OrderView["control"]>;

/** Le reste est arrivé avec le reliquat et la facture tombe juste : plus rien à réclamer sur cette ligne. */
const inTwoParts = (l: Controle["lines"][number]) =>
  l.receivedLater.gt(0) && !l.control.invoicedOutside && l.received.plus(l.receivedLater).gte(l.ordered);

export function ControleReception({ control, gapPct }: { control: Controle; gapPct: OrderView["gapPct"] }) {
  return (
    <section className="mt-6 border-t border-border pt-4" data-reception-control>
      <CardTitle
        hint={`Tolérance ${control.tolerancePct === null ? "0" : fmtThreshold(control.tolerancePct)} % (${CONTROL_ORIGIN_LABEL[control.toleranceOrigin]}) · quantités en unité de stock (poids pour un produit au kg)`}
        action={
          <Badge tone={control.status === "ok" ? "success" : control.status === "ecart" ? "warning" : "neutral"}>
            {control.status === "ok" ? "Conforme" : control.status === "ecart" ? "Écart" : "Facture attendue"}
          </Badge>
        }
      >
        Contrôle de réception
      </CardTitle>
      <div className="overflow-x-auto">
        <table className={`${tableClass} ${PHONE_CARDS_TROIS}`}>
          <thead>
            <tr>
              <th>Produit</th>
              <th className="text-right">Commandé</th>
              <th className="text-right">Reçu</th>
              <th className="text-right">Écart reçu</th>
              <th className="text-right">Facturé</th>
              <th className="text-right">Écart facturé</th>
              <th>État</th>
            </tr>
          </thead>
          <tbody>{control.lines.map((l) => ligneControle(l, gapPct))}</tbody>
        </table>
      </div>
      {control.status === "ecart" && (
        <p className="mt-3 text-xs text-muted">
          {control.hasBackorder
            ? "Écart hors tolérance : le manquant est suivi par le reliquat, seule une quantité facturée en trop se réclame."
            : "Écart hors tolérance : une demande d'avoir propose les quantités manquantes et la quantité facturée en trop."}
        </p>
      )}
    </section>
  );
}

/** Une ligne du contrôle. Une fonction, pas un composant : le tableau en fiches du téléphone lit ses cellules. */
function ligneControle(l: Controle["lines"][number], gapPct: OrderView["gapPct"]) {
  return (
    <tr key={l.lineId}>
      <td>{l.label}</td>
      <td data-label="Commandé" className="num text-right md:whitespace-nowrap">
        {unitCount(l.ordered, l.unit)}
      </td>
      <td data-label="Reçu" className="num text-right md:whitespace-nowrap">
        <div className="min-w-0">
          {unitCount(l.received, l.unit)}
          {l.receivedLater.gt(0) && (
            <span className="block text-xs text-muted">puis {unitCount(l.receivedLater, l.unit)} en reliquat</span>
          )}
        </div>
      </td>
      <td data-label="Écart reçu" className={`num text-right ${l.control.receivedOutside ? "text-warning" : ""}`}>
        {gapPct(l.control.receivedGapPct)}
      </td>
      <td data-label="Facturé" className={`num text-right ${l.invoiced === null ? "case-large" : ""}`}>
        <div className="min-w-0">
          {l.invoiced === null ? (
            <span className="text-xs text-muted" title={l.invoicedReason ?? undefined}>
              Donnée manquante
            </span>
          ) : (
            unitCount(l.invoiced, l.unit)
          )}
        </div>
      </td>
      <td
        data-label="Écart facturé"
        className={`num text-right ${l.control.invoicedOutside ? "text-warning" : ""} ${vide(l.invoiced === null)}`}
      >
        {l.invoiced === null
          ? "—"
          : l.control.invoicedNotDelivered
            ? "facturé non livré"
            : gapPct(l.control.invoicedGapPct)}
      </td>
      <td
        data-label="État"
        className={vide(l.invoiced === null && !["ok", "ecart"].includes(l.control.status) && !inTwoParts(l))}
      >
        <Badge
          tone={
            l.control.status === "ok" || inTwoParts(l)
              ? "success"
              : l.control.status === "ecart"
                ? "warning"
                : "neutral"
          }
        >
          {l.control.status === "ok"
            ? "OK"
            : l.control.status === "ecart"
              ? inTwoParts(l)
                ? "Livré en deux fois"
                : "Hors tolérance"
              : "Donnée manquante"}
        </Badge>
      </td>
    </tr>
  );
}

/** Retrouver un lot : livraisons contrôlées à réception. */
import Link from "next/link";
import { decisionLabel } from "@/lib/services/haccp/haccp-livraisons";
import { Badge, Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { fmtDateTime } from "@/lib/format/date-heure";
import { PhoneMore } from "@/components/ui/phone-more";
import { pluriel } from "@/lib/format/pluriel";
import { fr, type LotTrouve } from "./lot-commun";

export function Livraisons({ receptions }: Pick<LotTrouve, "receptions">) {
  if (!receptions.length) return null;
  return (
    <Card id="lot-livraisons" className="scroll-mt-24">
      <CardTitle hint="Contrôles à réception">{pluriel(receptions.length, "livraison")}</CardTitle>
      <PhoneMore count={receptions.length} step={10} partout>
        <div className="overflow-x-auto">
          <table data-cartes className={tableClass}>
            <thead>
              <tr>
                <th>Reçu le</th>
                <th>Produit</th>
                <th>Lot</th>
                <th>DLC</th>
                <th>Fournisseur</th>
                <th>Décision</th>
              </tr>
            </thead>
            <tbody>
              {receptions.map((x) => (
                <tr key={x.line.id}>
                  <td className="whitespace-nowrap text-sm">
                    <Link className="text-accent hover:underline" href={`/haccp/receptions/${x.controlId}`}>
                      {fmtDateTime(new Date(x.receivedAt))}
                    </Link>
                    <p className="text-xs text-muted">{x.establishmentName}</p>
                  </td>
                  <td data-label="Produit">
                    {x.line.label}
                    {!x.line.conform && (
                      <>
                        {" "}
                        <Badge tone="danger">Non conforme</Badge>
                      </>
                    )}
                  </td>
                  <td data-label="Lot">
                    <span className="font-mono text-xs">{x.line.lotNumber ?? "—"}</span>
                  </td>
                  <td data-label="DLC">{fr(x.line.dlc)}</td>
                  <td data-label="Fournisseur">{x.supplierName}</td>
                  <td data-label="Décision" className="text-sm">
                    {x.decision === "accepte" ? (
                      decisionLabel(x.decision)
                    ) : (
                      <Badge tone={x.decision === "refuse" ? "danger" : "warning"}>{decisionLabel(x.decision)}</Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </PhoneMore>
    </Card>
  );
}

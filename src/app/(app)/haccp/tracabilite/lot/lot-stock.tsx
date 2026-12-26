/** Retrouver un lot : lots à date limite et historique d'un autre logiciel. */
import { importedMoment, importKindLabel, searchImportedLot } from "@/lib/services/haccp/haccp-import";
import { closeReasonLabel } from "@/lib/services/haccp/stock-expiry";
import { Badge, Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { PhoneMore } from "@/components/ui/phone-more";
import { pluriel } from "@/lib/format/pluriel";
import { lotsEnStock } from "@/lib/haccp/lots-en-stock";
import { fr, type LotTrouve } from "./lot-commun";

export function LotsEnStock({ lots }: Pick<LotTrouve, "lots">) {
  if (!lots.length) return null;
  return (
    <Card id="lot-stock" className="scroll-mt-24">
      <CardTitle hint="Inventaire › Dates limites">{lotsEnStock(lots)}</CardTitle>
      <PhoneMore count={lots.length} step={10} partout>
        <div className="overflow-x-auto">
          <table data-cartes className={tableClass}>
            <thead>
              <tr>
                <th>Produit</th>
                <th>Lot</th>
                <th>Date limite</th>
                <th>Reçu le</th>
                <th>État</th>
              </tr>
            </thead>
            <tbody>
              {lots.map((x) => (
                <tr key={x.id}>
                  <td>
                    {x.item}
                    <p className="text-xs text-muted">{x.establishmentName}</p>
                  </td>
                  <td data-label="Lot">
                    <span className="font-mono text-xs">{x.lotNumber ?? "—"}</span>
                  </td>
                  <td data-label="Date limite">
                    {x.kind.toUpperCase()} {fr(x.expiresOn)}
                  </td>
                  <td data-label="Reçu le">{fr(x.receivedOn)}</td>
                  <td data-label="État">
                    {x.closedReason ? (
                      <Badge>Clos : {closeReasonLabel(x.closedReason)}</Badge>
                    ) : (
                      <Badge tone="warning">Ouvert</Badge>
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

export function LignesImportees({ imported }: { imported: Awaited<ReturnType<typeof searchImportedLot>>["rows"] }) {
  if (!imported.length) return null;
  return (
    <Card id="lot-importes" className="scroll-mt-24">
      <CardTitle hint="Historique d'un autre logiciel">
        {pluriel(imported.length, "ligne importée", "lignes importées")}
      </CardTitle>
      <PhoneMore count={imported.length} step={10} partout>
        <ul className="divide-y divide-border text-sm" data-imported-lots>
          {imported.map((x) => (
            <li key={x.id} className="py-2.5">
              <p className="font-medium text-fg">{x.item}</p>
              <p className="text-xs text-muted">
                {[importedMoment(x), importKindLabel(x.kind), x.detail, x.value, x.establishmentName]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </li>
          ))}
        </ul>
      </PhoneMore>
    </Card>
  );
}

/** Retrouver un lot : préparations faites avec le lot, à vérifier ou certaines. */
import { Badge, Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { fmtLabelTime } from "@/lib/format/date-heure";
import { PhoneMore } from "@/components/ui/phone-more";
import { pluriel } from "@/lib/format/pluriel";
import { Sortie } from "./lot-sortie";
import { fr, type LotTrouve } from "./lot-commun";

export function Preparations({ preparations, sorties }: Pick<LotTrouve, "preparations" | "sorties">) {
  if (!preparations.length) return null;
  return (
    <Card id="lot-preparations" className="scroll-mt-24">
      <CardTitle hint="Étiquettes cuisine">{pluriel(preparations.length, "préparation")}</CardTitle>
      <PhoneMore count={preparations.length} step={10} partout>
        <div className="overflow-x-auto">
          <table data-cartes className={tableClass}>
            <thead>
              <tr>
                <th>Faite le</th>
                <th>Préparation</th>
                <th>Lot</th>
                <th>DLC</th>
                <th>Lien avec le lot</th>
              </tr>
            </thead>
            <tbody>
              {preparations.map((x) => (
                <tr key={x.id}>
                  <td className="whitespace-nowrap text-sm">
                    {fmtLabelTime(new Date(x.producedAt))}
                    <p className="text-xs text-muted">{x.establishmentName}</p>
                  </td>
                  <td data-label="Préparation">{x.productLabel}</td>
                  <td data-label="Lot">
                    <span className="font-mono text-xs">{x.lotNumber}</span>
                  </td>
                  <td data-label="DLC">
                    {fr(x.dlc)}
                    <Sortie s={sorties.get(x.traceLabelId ?? "")} />
                  </td>
                  <td data-label="Lien avec le lot" className="text-sm">
                    {x.link === "lot" ? (
                      <Badge tone="danger">Lot noté sur l&apos;étiquette</Badge>
                    ) : (
                      <>
                        <Badge tone="warning">À vérifier</Badge>{" "}
                        {x.link === "ingredient"
                          ? `contient « ${x.via} », faite pendant la vie du lot`
                          : "production notée sur la photo d'étiquette"}
                      </>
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

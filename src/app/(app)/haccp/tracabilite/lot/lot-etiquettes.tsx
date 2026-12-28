/** Retrouver un lot : photos d'étiquettes. */
import Link from "next/link";
import { traceUsageLabel } from "@/lib/haccp/rules";
import { Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { fmtDateTime } from "@/lib/format/date-heure";
import { PhoneMore } from "@/components/ui/phone-more";
import { pluriel } from "@/lib/format/pluriel";
import { Sortie } from "./lot-sortie";
import { fr, type LotTrouve } from "./lot-commun";

export function Etiquettes({ labels, sorties }: Pick<LotTrouve, "labels" | "sorties">) {
  if (!labels.length) return null;
  return (
    <Card id="lot-etiquettes" className="scroll-mt-24">
      <CardTitle hint="Photos d'étiquettes">{pluriel(labels.length, "étiquette")}</CardTitle>
      <PhoneMore count={labels.length} step={10} partout>
        <div className="overflow-x-auto">
          <table data-cartes className={tableClass}>
            <thead>
              <tr>
                <th>Prise le</th>
                <th>Produit</th>
                <th>Lot</th>
                <th>DLC</th>
                <th>Usage</th>
              </tr>
            </thead>
            <tbody>
              {labels.map((x) => (
                <tr key={x.id}>
                  <td className="whitespace-nowrap text-sm">
                    {fmtDateTime(new Date(x.takenAt))}
                    <p className="text-xs text-muted">{x.establishmentName}</p>
                  </td>
                  <td data-label="Produit">
                    {x.productLabel}
                    {x.brand ? ` · ${x.brand}` : ""}
                    {x.hasPhoto ? (
                      <>
                        {" "}
                        ·{" "}
                        <Link className="text-accent hover:underline" href={`/haccp/tracabilite/photo/${x.id}`}>
                          photo
                        </Link>
                      </>
                    ) : null}
                  </td>
                  <td data-label="Lot">
                    <span className="font-mono text-xs">{x.lotNumber ?? "—"}</span>
                  </td>
                  <td data-label="DLC">
                    {fr(x.dlc)}
                    <Sortie s={sorties.get(x.id)} />
                  </td>
                  <td data-label="Usage" className="text-sm">
                    {traceUsageLabel(x.usage)}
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

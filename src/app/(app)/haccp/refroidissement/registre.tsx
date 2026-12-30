import { StagedRows } from "@/components/ui/staged-rows";
import Link from "next/link";
import { insecable } from "@/lib/format/espaces";
import { coolingSummaryText, dangerExitText } from "@/lib/haccp/cooling-text";
import { Badge, Card, CardTitle, EmptyState, tableClass } from "@/components/ui/primitives";
import { PagesRegistre, pageDuRegistre } from "../pages-registre";
import { PhoneMore } from "@/components/ui/phone-more";
import { fmtDateTime, fmtTime } from "@/lib/format/date-heure";
import type { Suivi } from "./suivi-en-cours";

/** Les refroidissements terminés ou annulés des 30 derniers jours. */
export function RegistreRefroidissements({
  history,
  q,
  p: demandee,
  etablissement,
}: {
  history: Suivi[];
  q: string;
  p: string | string[] | undefined;
  etablissement: string;
}) {
  const registre = pageDuRegistre(history, demandee);
  return (
    <Card id="registre" className="min-w-0 scroll-mt-20 xl:self-start">
      <CardTitle hint="30 derniers jours">Registre</CardTitle>
      {!history.length ? (
        <EmptyState title="Aucun refroidissement terminé">Rien pour l&apos;instant.</EmptyState>
      ) : (
        <PhoneMore count={registre.lignes.length} step={10}>
          <div className="overflow-x-auto">
            <table data-cartes data-serre className={tableClass} data-testid="cooling-register">
              <thead>
                <tr>
                  <th>Début</th>
                  <th>Produit, méthode</th>
                  <th>Courbe mesurée</th>
                  <th>Zone de danger quittée</th>
                  <th>Conformité</th>
                </tr>
              </thead>
              <tbody>
                <StagedRows
                  first={30}
                  rows={registre.lignes.map(({ row: p, by, curve }) => (
                    <tr key={p.id} className={p.cancelledAt ? "ligne-annulee" : undefined}>
                      <td className="num whitespace-nowrap">
                        <Link href={`/haccp/refroidissement/${p.id}${q}`} className="underline underline-offset-2">
                          {fmtDateTime(p.startAt)}
                        </Link>
                        <p className="text-xs font-normal text-muted">par {by}</p>
                      </td>
                      <td data-label="Produit, méthode" data-suite="" className="min-w-44">
                        {p.productLabel}
                        <p className="text-xs text-muted">{coolingSummaryText(p)}</p>
                      </td>
                      <td data-label="Courbe mesurée" className="min-w-28 text-xs leading-relaxed">
                        {curve.map((x, i) => (
                          <span key={i} className="num block">
                            <span className="whitespace-nowrap">
                              {fmtTime(x.at)} · {x.temp.replace(".", ",")} °C
                            </span>
                            {x.note ? <span className="text-muted"> · {x.note}</span> : null}
                          </span>
                        ))}
                      </td>
                      <td data-label="Zone de danger quittée" className="min-w-36 text-xs font-medium">
                        {insecable(dangerExitText(p))}
                      </td>
                      <td data-label="Conformité" data-etat="">
                        {p.conform === null ? (
                          <Badge>Non terminé</Badge>
                        ) : p.conform ? (
                          <Badge tone="success">Conforme</Badge>
                        ) : (
                          <Badge tone="danger">Non conforme</Badge>
                        )}
                        {p.correctiveAction && <p className="text-xs text-muted">Action&nbsp;: {p.correctiveAction}</p>}
                        {p.cancelledAt && (
                          <p className="text-xs">
                            <Badge>Annulé</Badge> {p.cancelReason}
                          </p>
                        )}
                      </td>
                    </tr>
                  ))}
                />
              </tbody>
            </table>
          </div>
        </PhoneMore>
      )}
      <PagesRegistre
        chemin="/haccp/refroidissement"
        etablissement={etablissement}
        page={registre.page}
        pages={registre.pages}
      />
    </Card>
  );
}

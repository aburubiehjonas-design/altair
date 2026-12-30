/** Tous les contrats et avenants, avec la DPAE de chacun. */

import Link from "next/link";
import { amendmentNumber, temporaryUntil } from "@/lib/team/hr";
import { FileText, History } from "lucide-react";
import { Badge } from "@/components/ui/primitives";
import { EmptyRows, KeyValues, Section } from "./fiche-parts";
import { type Contract, type DonneesContrats, longDay, contractRows } from "./contrats-donnees";
import { DpaeBlock } from "./contrats-dpae";
/** Avenant temporaire et retour aux conditions d'avant se lisent comme tels (tour 167). */
function versionLabel(versions: Contract[], i: number) {
  if (i === 0) return "Nouveau contrat";
  if (temporaryUntil(versions[i - 1]!, versions)) return "Retour aux conditions d'avant l'avenant temporaire";
  const until = temporaryUntil(versions[i]!, versions);
  const n = amendmentNumber(versions, i);
  return until ? `Avenant temporaire n° ${n}, jusqu'au ${longDay(until)}` : `Avenant n° ${n}`;
}

/** Du plus récent au plus ancien, avenants compris. */
export function HistoriqueContrats({ v }: { v: DonneesContrats }) {
  const { contracts, current, chains, canManage, canSeePay, today, dpae, base, editable } = v;
  return (
    <Section icon={<History />} title="Tous les contrats et avenants">
      {!contracts.length ? (
        <EmptyRows title="Aucun contrat saisi" />
      ) : (
        <ol className="space-y-6">
          {chains.map(({ root, versions }) => (
            <li key={root.id} className="space-y-4">
              {[...versions].reverse().map((v) => {
                const i = versions.indexOf(v);
                return (
                  <div key={v.id}>
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <p className="flex items-center gap-3">
                        <span
                          aria-hidden
                          className="grid h-10 w-9 place-items-center rounded-btn bg-surface-2 text-muted"
                        >
                          <FileText className="h-4 w-4" />
                        </span>
                        <span>
                          <span className="block text-xs text-muted">{longDay(v.startDate)}</span>
                          <span className="text-sm text-fg">{versionLabel(versions, i)}</span>
                          {v.id === current?.id && (
                            <Badge tone="success" className="ml-2">
                              En cours
                            </Badge>
                          )}
                        </span>
                      </p>
                      <span className="flex gap-3">
                        {canManage && (
                          <Link
                            href={`${base}&fenetre=corriger&contrat=${v.id}`}
                            scroll={false}
                            className="text-xs font-semibold text-muted hover:text-accent hover:underline"
                            data-correct-link
                          >
                            Corriger la saisie
                          </Link>
                        )}
                        <Link
                          href={`${base}&fenetre=detail&contrat=${v.id}`}
                          scroll={false}
                          className="text-xs font-semibold text-accent hover:underline"
                        >
                          Afficher le détail
                        </Link>
                      </span>
                    </div>
                    <div className="ml-12">
                      <KeyValues rows={contractRows(v, root.startDate, canSeePay)} />
                    </div>
                  </div>
                );
              })}
              <div className="ml-12">
                <DpaeBlock contract={root} canManage={editable} today={today} overview={dpae.get(root.id) ?? null} />
              </div>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

import Link from "next/link";
import { cn } from "@/components/ui/cn";
import { PhoneTable } from "@/components/ui/phone-table";
import { Card, EmptyState, buttonClass, tableClass } from "@/components/ui/primitives";
import { visibleFields } from "@/lib/team/month-close";
import { StaffSearch, parNomSimple } from "../../pointeuse/staff-search";
import type { FinDeMois } from "./fin-donnees";

/** Variables par salarié, telles que la comptable les reçoit. */
export function Variables({ m, cherche }: { m: FinDeMois; cherche: string }) {
  const { est, month, v, q } = m;
  // RHP-16 (v0.596) : à l'écran, les colonnes vides pour tous les salariés sont masquées (le fichier Excel les garde).
  const fields = visibleFields(v.sensitive).filter(
    (f) => f.key === "contrat" || f.key === "heures" || v.rows.some((r) => r.values[f.key]),
  );
  const vus = parNomSimple(v.rows, cherche);
  return (
    <section className="mb-6" aria-labelledby="fm-vars">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id="fm-vars" className="text-lead font-semibold">
          2. Variables du mois
        </h2>
        <div className="flex flex-wrap gap-2">
          <a href={`/rh/fin-de-mois/variables?${q}`} className={buttonClass("primary", "sm")} data-variables-xlsx>
            Télécharger pour la comptable (Excel)
          </a>
          <a
            href={`/planning/export-mois?e=${est.id}&mois=${month}`}
            target="_blank"
            rel="noopener"
            className={buttonClass("secondary", "sm")}
          >
            Planning du mois (PDF)
          </a>
        </div>
      </div>
      {!v.rows.length ? (
        <EmptyState title="Rien ce mois-ci">
          Aucun salarié sous contrat ni heure pointée sur ce mois. Vérifiez le mois choisi en haut de la page.
        </EmptyState>
      ) : (
        <>
          <div className="mb-3">
            <StaffSearch
              action="/rh/fin-de-mois"
              ancre="#fm-vars"
              keep={{ e: est.id, mois: month }}
              q={cherche}
              total={v.rows.length}
              found={vus.length}
            />
          </div>
          <Card className="!p-0">
            <div className="overflow-x-auto px-4 lg:px-0">
              <PhoneTable className={cn(tableClass, "text-xs")} data-variables>
                <thead>
                  <tr>
                    <th className="align-bottom">Salarié</th>
                    {fields.map((f) => (
                      <th key={f.key} className={cn("align-bottom", f.key === "absences" ? "min-w-44" : "min-w-22")}>
                        {f.label.replace(/ (?=%|h\b|\d)/g, "\u00a0")}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {vus.map((r) => (
                    <tr key={r.employeeId} data-variable-row={r.name}>
                      <td className="min-w-32 align-top">
                        <Link href={`/equipe/${r.employeeId}`} className="font-medium hover:underline">
                          {r.name}
                        </Link>
                        <span className="block text-xs text-muted">{r.team}</span>
                      </td>
                      {fields.map((f) => (
                        <td
                          key={f.key}
                          className={cn(
                            f.key === "mutuelle" && r.values[f.key] === "Non renseignée" && "text-warning",
                            "align-top",
                          )}
                          data-field={f.key}
                          data-vide={!r.values[f.key] || undefined}
                        >
                          {r.values[f.key] || "—"}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </PhoneTable>
            </div>
          </Card>
        </>
      )}
      <p className="mt-2 text-xs text-muted">7,50 = 7 h 30. Majorations HCR à valider par la comptable.</p>
    </section>
  );
}

import Link from "next/link";
import { addDays, frDate } from "@/lib/team/development";
import { Badge, tableClass } from "@/components/ui/primitives";
import { RetirerPersonneForm, RenewalForm } from "./forms";
import type { Tableau } from "./etat";

const fmtSigned = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });

/** Une ligne par salarié : formation, attestation, rappel, règles signées. */
export function TableauEquipe({
  board,
  estId,
  q,
  today,
  met,
  tablet,
  canManage,
  canRecord,
  gereEquipe,
}: {
  board: Tableau;
  estId: string;
  q: string;
  today: string;
  met: boolean;
  tablet: boolean;
  canManage: boolean;
  canRecord: boolean;
  gereEquipe: boolean;
}) {
  return (
    <div className="overflow-x-auto">
      <table data-cartes className={tableClass}>
        <thead>
          <tr>
            <th>Salarié</th>
            <th>Formation</th>
            <th>Attestation</th>
            <th>Rappel</th>
            <th>Accueil (règles signées)</th>
          </tr>
        </thead>
        <tbody>
          {board.rows.map((r) => (
            <tr key={r.employeeId} data-staff-row={r.employeeId}>
              <td>
                <span className="font-medium">{r.name}</span>
                <span className="block text-xs text-muted">
                  {r.team}
                  {r.arrivesOn && ` · Arrive le ${frDate(r.arrivesOn)}`}
                </span>
                {gereEquipe && <RetirerPersonneForm employeeId={r.employeeId} name={r.name} />}
              </td>
              <td data-label="Formation">
                {r.training ? (
                  <>
                    <Badge tone="success">Formé</Badge>
                    <span className="mt-1 block text-xs text-muted">
                      {r.training.doneOn ? frDate(r.training.doneOn) : "Donnée manquante"}
                    </span>
                  </>
                ) : met ? (
                  <span className="text-xs text-muted">Pas obligatoire</span>
                ) : (
                  <Badge tone="neutral">Non formé</Badge>
                )}
              </td>
              <td data-label="Attestation" data-vide={r.training ? undefined : ""}>
                {r.training?.fileTrainingId && tablet ? (
                  <span className="text-xs text-muted">Enregistrée</span>
                ) : r.training?.fileTrainingId ? (
                  <a
                    href={`/haccp/personnel/attestation/${r.training.fileTrainingId}`}
                    target="_blank"
                    rel="noopener"
                    className="inline-flex min-h-11 items-center text-sm text-accent hover:underline"
                  >
                    Voir
                  </a>
                ) : r.training ? (
                  <span className="text-xs font-semibold text-warning">À photographier</span>
                ) : (
                  <span className="text-xs text-muted">—</span>
                )}
              </td>
              <td data-label="Rappel" data-vide={r.training ? undefined : ""}>
                {r.training ? (
                  canManage ? (
                    <details>
                      <summary className="cursor-pointer text-sm">
                        {r.training.validUntil ? frDate(r.training.validUntil) : "Aucun"}
                      </summary>
                      <div className="mt-2">
                        <RenewalForm
                          establishmentId={estId}
                          trainingId={r.training.id}
                          validUntil={r.training.validUntil}
                          min={r.training.doneOn ? addDays(r.training.doneOn, 1) : today}
                        />
                      </div>
                    </details>
                  ) : (
                    <span className="text-sm">{r.training.validUntil ? frDate(r.training.validUntil) : "Aucun"}</span>
                  )
                ) : (
                  <span className="text-xs text-muted">—</span>
                )}
              </td>
              <td data-label="Accueil (règles signées)">
                {r.signedAt && r.signedVersion === board.version && tablet ? (
                  <span className="text-sm text-success">Signé {fmtSigned(r.signedAt)}</span>
                ) : r.signedAt && r.signedVersion === board.version ? (
                  <a
                    href={`/haccp/personnel/signature/${r.employeeId}`}
                    target="_blank"
                    rel="noopener"
                    className="inline-flex min-h-11 items-center text-sm text-success hover:underline"
                  >
                    Signé {fmtSigned(r.signedAt)}
                  </a>
                ) : canRecord ? (
                  <Link
                    href={`/haccp/personnel${q}${q ? "&" : "?"}signer=${r.employeeId}#signer`}
                    aria-label={`Signer pour ${r.name}`}
                    className="inline-flex min-h-11 items-center text-sm font-semibold text-accent hover:underline"
                  >
                    Signer
                  </Link>
                ) : (
                  <span className="text-xs text-warning">À signer</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

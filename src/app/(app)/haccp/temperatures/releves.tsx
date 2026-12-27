/** Une ligne de l'historique des températures (découpé au tour 124 de l'audit 360°, chantier 12). */
import { insecable } from "@/lib/format/espaces";
import { lateEntryText } from "@/lib/haccp/offline-time";
import type { listReadings } from "@/lib/services/haccp/haccp-temperatures";
import { equipmentKindLabel, formatRange, formatTemperature } from "@/lib/haccp/rules";
import { Badge } from "@/components/ui/primitives";
import { cancelReadingAction } from "../actions";
import { CancelForm } from "../cancel-form";
import { fmtDateTime } from "@/lib/format/date-heure";

type Releve = Awaited<ReturnType<typeof listReadings>>[number];
type Vue = { several: boolean; canManage: boolean };

/** Au téléphone. Une fonction qui rend la ligne, pas un composant : `StagedRows` se place directement dans la liste. */
export const fiche = ({ reading: r, equipmentName, establishmentName, by }: Releve, { several, canManage }: Vue) => (
  <li key={r.id} className={`py-3 ${r.cancelledAt ? "ligne-annulee" : ""}`}>
    <div className="flex items-baseline justify-between gap-3">
      <p className="min-w-0 font-medium text-fg">{equipmentName}</p>
      <p className={`num shrink-0 font-semibold ${r.conform ? "text-fg" : "text-danger"}`}>
        {formatTemperature(r.temperature)}
      </p>
    </div>
    <p className="mt-0.5 text-xs text-muted">
      <span className="num">{fmtDateTime(r.readAt)}</span>
      {several && ` · ${establishmentName}`}
      {by && ` · ${by}`}
    </p>
    <div className="mt-1 flex items-start justify-between gap-2">
      <p className="flex flex-wrap items-center gap-1.5">
        {r.conform ? <Badge tone="success">Conforme</Badge> : <Badge tone="danger">Hors plage</Badge>}
        {lateEntryText(r.readAt, r.createdAt) && <Badge tone="warning">En retard</Badge>}
      </p>
      {canManage && !r.cancelledAt && (
        // C01-243 : à droite du badge ; seul sur sa ligne, « Annuler » allongeait chaque relevé de 44 px.
        <div className="-my-2.5 shrink-0">
          <CancelForm id={r.id} action={cancelReadingAction} quoi={`${equipmentName}, ${fmtDateTime(r.readAt)}`} />
        </div>
      )}
    </div>
    {!r.conform && (
      <p className="mt-1 text-xs text-muted">Plage&nbsp;: {insecable(formatRange(r.tempMin, r.tempMax))}</p>
    )}
    {r.correctiveAction && <p className="mt-1 text-xs text-muted">Action&nbsp;: {r.correctiveAction}</p>}
    {r.comment && <p className="mt-1 text-xs text-muted">{r.comment}</p>}
    {(r.enteredOffline || lateEntryText(r.readAt, r.createdAt)) && (
      <p className="mt-1 text-xs text-muted">
        {[r.enteredOffline && "Saisi hors ligne (heure de l'appareil)", lateEntryText(r.readAt, r.createdAt)]
          .filter(Boolean)
          .join(", ")}
      </p>
    )}
    {r.cancelledAt && (
      <p className="mt-1 text-xs">
        <Badge>Annulé</Badge> {r.cancelReason}
      </p>
    )}
  </li>
);

/** Sur ordinateur et tablette : la même ligne, dans le tableau. */
export const ligne = (
  { reading: r, equipmentName, equipmentKind, establishmentName, by }: Releve,
  { several, canManage }: Vue,
) => (
  <tr key={r.id} className={r.cancelledAt ? "ligne-annulee" : undefined}>
    <td className="num whitespace-nowrap">
      {fmtDateTime(r.readAt)}
      {several && <p className="text-xs text-muted">{establishmentName}</p>}
    </td>
    <td>
      {equipmentName}
      <p className="text-xs text-muted">{equipmentKindLabel(equipmentKind)}</p>
    </td>
    <td className={`num whitespace-nowrap text-right font-medium ${r.conform ? "" : "text-danger"}`}>
      {formatTemperature(r.temperature)}
    </td>
    <td className="whitespace-nowrap text-xs text-muted">
      {formatRange(r.tempMin, r.tempMax).replaceAll(" ", "\u00a0")}
    </td>
    <td>
      {r.conform ? <Badge tone="success">Conforme</Badge> : <Badge tone="danger">Hors plage</Badge>}
      {r.correctiveAction && <p className="mt-1 max-w-64 text-xs text-muted">Action&nbsp;: {r.correctiveAction}</p>}
      {r.comment && <p className="mt-1 max-w-64 text-xs text-muted">{r.comment}</p>}
      {lateEntryText(r.readAt, r.createdAt) ? (
        <p className="mt-1 text-xs text-warning">
          {r.enteredOffline ? "Saisi hors ligne (heure de l'appareil), " : ""}
          {lateEntryText(r.readAt, r.createdAt)}
        </p>
      ) : (
        r.enteredOffline && <p className="mt-1 text-xs text-muted">Saisi hors ligne (heure de l&apos;appareil)</p>
      )}
      {r.cancelledAt && (
        <p className="mt-1 text-xs">
          <Badge>Annulé</Badge> {r.cancelReason}
        </p>
      )}
    </td>
    <td className="text-xs">{by}</td>
    <td className="text-right">
      {canManage && !r.cancelledAt && (
        <CancelForm id={r.id} action={cancelReadingAction} quoi={`${equipmentName}, ${fmtDateTime(r.readAt)}`} />
      )}
    </td>
  </tr>
);

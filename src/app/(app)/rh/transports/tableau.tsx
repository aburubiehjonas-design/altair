/** Navigo et transports : un salarié par ligne. */
import Link from "next/link";
import { type BoardRow } from "@/lib/services/team/transport";
import { TRANSPORT_STATUSES, monthName, type TransportStatus } from "@/lib/team/transport";
import { todayParis } from "@/lib/web/scope";
import "@/components/ui/phone-cards.css";
import { PhoneTable } from "@/components/ui/phone-table";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, tableClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { sendRequestsAction } from "./actions";
import { btn, euros, fr, type Adresse } from "./commun";

const TONE: Record<string, "success" | "warning" | "danger" | "info" | "neutral"> = {
  vert: "success",
  orange: "warning",
  rouge: "danger",
  bleu: "info",
  gris: "neutral",
};
/** Titre montré pour le mois affiché : le dernier commencé, pas celui déjà déposé pour un mois suivant. */
function passShown(r: BoardRow, month: string) {
  const live = r.passes.filter((p) => p.review !== "refuse");
  return live.filter((p) => p.coverStart.slice(0, 7) <= month).at(-1) ?? live.at(-1);
}

function validity(live: BoardRow["passes"][number] | undefined) {
  if (!live) return "—";
  return live.coverStart.slice(0, 7) === live.coverEnd.slice(0, 7)
    ? monthName(live.coverStart.slice(0, 7))
    : `${fr(live.coverStart)} → ${fr(live.coverEnd)}`;
}

/** Abonnement, validité, justificatif, montant et action attendue. */
export function Tableau({
  rows,
  sensitive,
  establishmentId,
  month,
  canManage,
  href,
}: {
  rows: BoardRow[];
  /** Prix et montants visibles pour ce rôle. */ sensitive: boolean;
  establishmentId: string;
  month: string;
  canManage: boolean;
  href: Adresse;
}) {
  return (
    <div className="overflow-x-auto">
      <PhoneTable className={tableClass} compact data-transport-table>
        <thead>
          <tr>
            <th>Salarié</th>
            <th>Abonnement</th>
            <th>Validité</th>
            <th>Justificatif</th>
            {sensitive && <th className="!text-right">Prix · taux</th>}
            {sensitive && <th className="!text-right">Sur la paie</th>}
            <th>Échéance</th>
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const live = passShown(r, month);
            const st = TRANSPORT_STATUSES[r.status as TransportStatus];
            return (
              <tr key={r.employeeId} data-transport-row={r.name} data-status={r.status}>
                <td>
                  <b className="font-semibold">{r.name}</b>
                  <span className="block text-xs text-muted">
                    {r.team} · {r.contract}
                  </span>
                </td>
                <td data-vide={live ? undefined : ""}>{live?.label ?? "—"}</td>
                <td className="whitespace-nowrap" data-vide={live ? undefined : ""}>
                  {validity(live)}
                </td>
                <td>
                  <Badge tone={TONE[st.tone] ?? "neutral"}>{st.label}</Badge>
                  {/* « Justificatif à vérifier » répéterait l'étiquette « À vérifier » juste au-dessus. */}
                  {r.issues
                    .filter((i) => i !== `Justificatif ${st.label.toLowerCase()}`)
                    .map((i) => (
                      <span key={i} className="block text-xs text-muted">
                        {i}
                      </span>
                    ))}
                  {r.lastRequest && r.lastRequest.month === month && (
                    <span className="block text-xs text-muted">
                      {r.lastRequest.answer === "sans_abonnement"
                        ? "Le salarié a déclaré ne plus avoir d'abonnement"
                        : `Demande envoyée le ${fr(todayParis(r.lastRequest.sentAt)).slice(0, 5)}`}
                    </span>
                  )}
                </td>
                {sensitive && (
                  <td className="num whitespace-nowrap text-right" data-vide={live?.amount ? undefined : ""}>
                    {live?.amount
                      ? `${euros(live.amount.replace(/(\.\d\d)\d+$/, "$1"))} · ${live.rate?.replace(/\.00$/, "")} %`
                      : "—"}
                  </td>
                )}
                {sensitive && (
                  <td
                    className="num whitespace-nowrap text-right"
                    data-vide={r.payroll && r.payroll !== "0.00" ? undefined : ""}
                  >
                    {r.payroll && r.payroll !== "0.00" ? euros(r.payroll) : "—"}
                    {r.payrollDetail?.includes("R3261-9") && (
                      <span className="block text-xs text-muted">temps partiel &lt; mi-temps (R3261-9)</span>
                    )}
                  </td>
                )}
                <td className="whitespace-nowrap" data-vide={r.coveredUntil ? undefined : ""}>
                  {r.coveredUntil ? fr(r.coveredUntil) : "—"}
                </td>
                <td className="whitespace-nowrap text-right">
                  <span className="inline-flex gap-2">
                    {canManage &&
                      (r.status === "manquant" || r.status === "expire" || r.status === "expire_bientot") && (
                        <ActionForm
                          action={sendRequestsAction}
                          hidden={{ establishmentId: establishmentId, month, employeeId: r.employeeId }}
                          submit="Relancer"
                          buttonClass={`${btn} bg-accent text-white`}
                          className="space-y-0"
                        />
                      )}
                    <Link
                      href={href({ salarie: r.employeeId }) + "#panneau"}
                      className={cn(
                        btn,
                        r.status === "a_verifier"
                          ? "bg-accent text-white"
                          : "border border-border bg-surface hover:bg-surface-2",
                      )}
                    >
                      {r.status === "a_verifier" ? "Vérifier" : "Voir"}
                    </Link>
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </PhoneTable>
    </div>
  );
}

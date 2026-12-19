import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getPartnerOverview } from "@/lib/services/reservations/partner-bookings";
import { PARTNER_CSV_EXAMPLE } from "@/lib/imports/partner-bookings-csv";
import { partnerLabel } from "@/lib/reservations/partners";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { partnerConnectionAction } from "../actions";
import { PartnerFileForm } from "./file-form";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Plateformes de réservation" };
const ORIGIN = { api: "Connecteur", fichier: "Fichier (secours)", demo: "Démonstration (fictif)" } as const;
const dt = (d: Date) =>
  new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);

export default async function PlatformsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reservations.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const canSettings = hasPermission(s.ctx, "reservations.settings");
  const canManage = hasPermission(s.ctx, "reservations.manage");
  const ov = await getPartnerOverview(s.ctx, est.id);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Réservations"
        title="Plateformes de réservation"
        description="Les réservations prises sur TheFork, OpenTable et Google arrivent seules dans l'agenda, avec leurs modifications et annulations."
        actions={
          <EstablishmentPicker
            action="/reservations/plateformes"
            establishments={scope.establishments}
            selected={est.id}
          />
        }
      />
      {ov.demoTransport && (
        <div className="mb-4 max-w-3xl">
          <Alert
            tone="demo"
            title="Mode démonstration : les plateformes renvoient des réservations fictives (références « DEMO »)."
          />
        </div>
      )}
      <div className="max-w-3xl">
        <div className="min-w-0 space-y-4">
          <h2 className="text-lead font-bold tracking-[-0.02em] text-fg">Réservations reçues des plateformes</h2>
          <Card data-partners>
            <p className="mb-3 text-sm text-muted">
              Une fois reliée, chaque plateforme est lue toutes les 15 minutes : nouvelles réservations, modifications
              et annulations arrivent dans l&apos;agenda, sans doublon (rapprochement par la référence de la
              plateforme), avec leur origine. Une table déjà installée n&apos;est jamais modifiée par une plateforme.
            </p>
            <ul className="space-y-3">
              {ov.partners.map((p) => (
                <li
                  key={p.code}
                  className="rounded-xl border border-border bg-surface-2/60 p-4 text-sm"
                  data-partner={p.code}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong>{p.label}</strong>
                    {p.connected ? (
                      <Badge tone={p.lastError ? "warning" : "success"}>
                        {p.lastError ? "Reliée, lecture en erreur" : "Reliée"}
                      </Badge>
                    ) : p.unavailable ? (
                      <Badge tone="neutral">API non confirmée</Badge>
                    ) : (
                      <Badge tone="neutral">Non reliée</Badge>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    {pluriel(p.upcoming, "réservation")} à venir ({p.upcomingCovers} couverts)
                    {p.lastSyncAt ? ` · dernière lecture ${dt(p.lastSyncAt)}` : ""}
                  </p>
                  {p.lastError && <p className="mt-1 text-xs text-danger">{p.lastError}</p>}
                  {!p.connected && p.unavailable && (
                    <p className="mt-1 text-xs">
                      {p.unavailable} En attendant : fichier de secours ci-dessous, ou page de réservation ALTAIR
                      derrière vos boutons « Réserver » (tout y arrive seul).
                    </p>
                  )}
                  {canSettings &&
                    canManage &&
                    (p.connected ? (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <ActionForm
                          action={partnerConnectionAction}
                          hidden={{ establishmentId: est.id, partner: p.code, op: "sync" }}
                          submit="Lire maintenant"
                          pending="Lecture…"
                        />
                        <ActionForm
                          action={partnerConnectionAction}
                          hidden={{ establishmentId: est.id, partner: p.code, op: "disconnect" }}
                          submit="Arrêter la lecture"
                          buttonClass="inline-flex h-9 items-center justify-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-danger hover:text-danger disabled:cursor-not-allowed disabled:opacity-50"
                          confirm={`Arrêter la lecture de ${p.label} ? Les réservations déjà reçues restent dans l'agenda.`}
                        />
                      </div>
                    ) : (
                      !p.unavailable && (
                        <div className="mt-2">
                          <ActionForm
                            action={partnerConnectionAction}
                            hidden={{ establishmentId: est.id, partner: p.code, op: "connect" }}
                            submit={`Relier ${p.label}`}
                            pending="Connexion…"
                          />
                        </div>
                      )
                    ))}
                </li>
              ))}
            </ul>
          </Card>
          {canManage && (
            <>
              <h2 className="text-lead font-bold tracking-[-0.02em] text-fg">Secours : fichier de réservations</h2>
              <Card>
                <p className="mb-3 text-sm text-muted">
                  À n&apos;utiliser que tant qu&apos;une plateforme ne peut pas être reliée. Format pivot ALTAIR (les
                  exports natifs de TheFork, OpenTable et Google n&apos;ont pas été vérifiés) : colonnes plateforme,
                  reference, statut, date, heure, couverts, nom, prenom, telephone, email, demande. Relire le même
                  fichier ne crée aucun doublon.
                </p>
                <pre className="mb-3 overflow-x-auto whitespace-pre-wrap break-words rounded-xl border border-border bg-surface-2/60 px-4 py-3 text-xs leading-relaxed">
                  {PARTNER_CSV_EXAMPLE}
                </pre>
                <PartnerFileForm establishmentId={est.id} />
              </Card>
            </>
          )}
          <h2 className="text-lead font-bold tracking-[-0.02em] text-fg">Historique des lectures</h2>
          <Card>
            {!ov.imports.length ? (
              <p className="text-sm text-muted">Aucune lecture pour l&apos;instant.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className={tableClass} data-partner-imports>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Plateforme</th>
                      <th>Voie</th>
                      <th>Nouv.</th>
                      <th>Modif.</th>
                      <th>Annul.</th>
                      <th>Non reprises</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ov.imports.map((i) => (
                      <tr key={i.id}>
                        <td>{dt(i.at)}</td>
                        <td>{partnerLabel(i.partner)}</td>
                        <td>{ORIGIN[i.origin]}</td>
                        <td>{i.created}</td>
                        <td>{i.updated}</td>
                        <td>{i.cancelled}</td>
                        <td title={i.notes.map((n) => `${n.ref} : ${n.reason}`).join("\n")}>
                          {i.error ? "Erreur" : i.skipped}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}

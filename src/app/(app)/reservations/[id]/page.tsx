import { manageLink } from "@/lib/reservations/self-cancel";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { ReservationError, getReservation } from "@/lib/services/reservations/reservations";
import { canTransition, formatPhone, isActive, sourceLabel, statusLabel, statusTone } from "@/lib/reservations/rules";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, Input, Label, PageHeader } from "@/components/ui/primitives";
import { fmtDateTime } from "@/lib/format/date-heure";
import { resendAction, statusAction } from "../actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Réservation" };
const fmt = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(`${iso}T12:00:00Z`));
type Tone = "neutral" | "accent" | "success" | "warning" | "danger";
const ACTION_LABEL: Record<string, string> = {
  "reservation.create": "Réservation prise",
  "reservation.update": "Modifiée",
  "reservation.status": "Statut changé",
  "reservation.email": "E-mail de confirmation envoyé",
  "reservation.walk_in": "Client sans réservation installé",
  "reservation.tables": "Changement de table",
};

export default async function ReservationPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("reservations.view");
  const { id } = await params;
  let g;
  try {
    g = await getReservation(s.ctx, id);
  } catch (e) {
    if (e instanceof ReservationError || e instanceof PermissionDeniedError) notFound();
    throw e;
  }
  const r = g.reservation;
  const canManage = hasPermission(s.ctx, "reservations.manage");
  const btn =
    "inline-flex h-11 items-center justify-center rounded-btn border bg-surface px-4 text-sm font-semibold shadow-xs hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 lg:h-9";
  const moves: [string, string, string][] = (
    [
      ["confirmee", "Confirmer", "border-accent text-accent"],
      ["arrivee", "Arrivée", "border-success/60 text-success"],
      ["terminee", "Partie", "border-border"],
      ["no_show", "Non venue", "border-danger/50 text-danger"],
      ["en_attente", "À confirmer", "border-border"],
    ] as [string, string, string][]
  ).filter(([c]) => canTransition(r.status, c));
  const info: [string, React.ReactNode][] = [
    [
      "Date",
      <span key="d" className="first-letter:uppercase">
        {fmt(r.day)} à {r.time.replace(":", " h ")}
      </span>,
    ],
    ["Couverts", r.covers],
    ["Tables", g.tables.length ? g.tables.map((t) => `${t.label} (${t.seats} pl.)`).join(" + ") : "Aucune"],
    [
      "Téléphone",
      r.phone ? (
        <a key="p" href={`tel:${r.phone}`} className="text-accent">
          {formatPhone(r.phone)}
        </a>
      ) : (
        "Donnée manquante"
      ),
    ],
    ["E-mail", r.email ?? "Donnée manquante"],
    ["Provenance", sourceLabel(r.source)],
    ["Demande du client", r.request ?? "—"],
    ["Note interne", r.internalNote ?? "—"],
    ["Prise par", `${g.createdBy}, le ${fmtDateTime(r.createdAt)}`],
    ["Confirmation e-mail", r.confirmationSentAt ? `Envoyée le ${fmtDateTime(r.confirmationSentAt)}` : "Non envoyée"],
    ...(r.reminderSentAt
      ? [["Rappel de la veille", `Envoyé le ${fmtDateTime(r.reminderSentAt)}`] as [string, string]]
      : []),
  ];
  const clientLink = manageLink(r.manageToken);
  if (clientLink && isActive(r.status))
    info.push([
      "Lien du client",
      <a
        key="l"
        href={clientLink}
        target="_blank"
        rel="noreferrer"
        className="break-all text-accent hover:underline"
        title="Lien envoyé dans les e-mails : le client y voit et annule sa réservation"
      >
        {clientLink.replace(/^https?:\/\//, "")}
      </a>,
    ]);
  if (r.arrivedAt) info.push(["Arrivée", fmtDateTime(r.arrivedAt)]);
  if (r.cancelledAt) info.push(["Annulée", `${fmtDateTime(r.cancelledAt)} · ${r.cancelReason ?? ""}`]);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Réservations"
        title={r.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={statusTone(r.status) as Tone}>{statusLabel(r.status)}</Badge>
            {g.visits > 0 && <span>{pluriel(g.visits, "visite")}</span>}
            {g.noShows > 0 && <span className="text-danger">{pluriel(g.noShows, "non-venue")}</span>}
          </span>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {r.customerId && hasPermission(s.ctx, "customers.view") && (
              <Link href={`/clients/${r.customerId}`} className={`${btn} border-border`}>
                Fiche client
              </Link>
            )}
            <Link href={`/reservations?e=${r.establishmentId}&d=${r.day}`} className={`${btn} border-border`}>
              Voir le jour
            </Link>
          </div>
        }
      />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_380px]">
        <Card className="min-w-0">
          <CardTitle
            action={
              canManage && isActive(r.status) ? (
                <Link href={`/reservations/${r.id}/modifier`} className="text-sm text-accent hover:underline">
                  Modifier
                </Link>
              ) : undefined
            }
          >
            Réservation
          </CardTitle>
          <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            {info.map(([k, v]) => (
              <div key={k}>
                <dt className="text-xs text-muted">{k}</dt>
                <dd className="mt-0.5">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>
        {canManage && (
          <div className="space-y-4">
            {moves.length > 0 && (
              <Card>
                <h2 className="mb-3 text-body font-semibold text-fg">Statut</h2>
                <div className="flex flex-wrap gap-2">
                  {moves.map(([code, label, cls]) => (
                    <ActionForm
                      key={code}
                      action={statusAction}
                      hidden={{ id: r.id, status: code }}
                      submit={label}
                      className="space-y-1"
                      buttonClass={`${btn} ${cls}`}
                    />
                  ))}
                </div>
              </Card>
            )}
            {r.email && isActive(r.status) && (
              <Card>
                <h2 className="mb-3 text-body font-semibold text-fg">E-mail au client</h2>
                <ActionForm
                  action={resendAction}
                  hidden={{ id: r.id }}
                  submit={r.confirmationSentAt ? "Renvoyer la confirmation" : "Envoyer la confirmation"}
                  pending="Envoi…"
                  buttonClass={`${btn} border-border`}
                />
              </Card>
            )}
            {canTransition(r.status, "annulee") && (
              <Card>
                <h2 className="mb-3 text-body font-semibold text-fg">Annuler</h2>
                <ActionForm
                  action={statusAction}
                  hidden={{ id: r.id, status: "annulee" }}
                  submit="Annuler la réservation"
                  buttonClass={`${btn} border-danger/50 text-danger`}
                >
                  <div>
                    <Label htmlFor="c-reason" required>
                      Motif
                    </Label>
                    <Input
                      id="c-reason"
                      name="reason"
                      required
                      minLength={3}
                      maxLength={300}
                      placeholder="Ex. le client a appelé"
                    />
                  </div>
                  {r.email && (
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name="notify" value="1" className="h-5 w-5" />
                      Prévenir le client par e-mail
                    </label>
                  )}
                </ActionForm>
              </Card>
            )}
          </div>
        )}
      </div>
      <Card className="mt-6">
        <h2 className="mb-2 text-body font-semibold text-fg">Historique</h2>
        <ul className="space-y-1 text-sm">
          {g.history.map((h, i) => {
            const a = h.after as { status?: string; reason?: string } | null;
            return (
              <li key={i} className="text-muted">
                <span className="text-fg">{fmtDateTime(h.at)}</span> · {ACTION_LABEL[h.action] ?? h.action}
                {h.action === "reservation.status" && a?.status
                  ? ` : ${statusLabel(a.status)}${a.reason ? ` (${a.reason})` : ""}`
                  : ""}{" "}
                · {h.who ?? ""}
              </li>
            );
          })}
        </ul>
      </Card>
    </>
  );
}

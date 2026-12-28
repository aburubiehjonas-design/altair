import { LienIci, RestaurantFiche } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { GroupBookingError, getGroupBooking } from "@/lib/services/marketing/group-bookings";
import { changeText, paidPax, serviceLabel, stateLabel, totalMismatch, vatSummary } from "@/lib/groups/club";
import { closedAmong } from "@/lib/services/reservations/reservations-fermetures";
import { todayParis } from "@/lib/web/scope";
import { Money, formatEUR } from "@/lib/finance";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { dateFr, premierDuMois } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Groupe" };
const longDay = (iso: string) =>
  premierDuMois(
    new Intl.DateTimeFormat("fr-FR", {
      timeZone: "UTC",
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(new Date(`${iso}T12:00:00Z`)),
  );
const stamp = (d: Date) =>
  dateFr({
    timeZone: "Europe/Paris",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
const eur = (v: string | null) => (v === null ? "Donnée manquante" : formatEUR(Money.of(v)));
const KIND: Record<string, string> = {
  creation: "Reçu",
  modification: "Modifié par le Club",
  annulation: "Annulé par le Club",
  reprise: "Remis par le Club",
};
const Row = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <div className="flex justify-between gap-3 py-1.5 text-sm">
    <span className="text-muted">{k}</span>
    <span className="num text-right font-medium">{v}</span>
  </div>
);

export default async function GroupePage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("reservations.view");
  let d;
  try {
    d = await getGroupBooking(s.ctx, (await params).id);
  } catch (e) {
    if (e instanceof GroupBookingError || e instanceof PermissionDeniedError)
      return (
        <EmptyState
          title={e.message}
          action={
            <LienIci href="/groupes" className="text-accent underline">
              Retour aux groupes
            </LienIci>
          }
        />
      );
    throw e;
  }
  const g = d.group;
  // Ouverte depuis l'alerte ou « Aujourd'hui », la fiche taisait la fermeture que la liste signale (C04-348).
  const shut =
    g.state !== "annulee" && !d.over && (await closedAmong(s.ctx, d.establishmentId, todayParis(), [g.day])).size > 0;
  const mismatch = d.prices ? totalMismatch(g) : null;
  const vat = d.prices ? vatSummary(g) : null;
  return (
    <>
      <RestaurantFiche id={d.establishmentId} />
      <PageHeader
        eyebrow="Marketing › Groupes"
        title={[g.agency, g.groupName].filter(Boolean).join(" · ") || "Groupe"}
        description={
          <span className="first-letter:uppercase">
            {longDay(g.day)} · {g.time.replace(":", " h ")} {serviceLabel(g.service)}
          </span>
        }
        actions={
          <Link href={`/groupes?e=${d.establishmentId}`} className="text-sm text-accent underline max-sm:hidden">
            Tous les groupes
          </Link>
        }
      />
      {g.state === "annulee" && (
        <div className="mb-4">
          <Alert tone="danger" title="Groupe annulé par le Club">
            {d.cancelledAt ? `Annulation reçue le ${stamp(d.cancelledAt)}.` : null} Il n&apos;est plus compté au
            planning.
          </Alert>
        </div>
      )}
      {shut && (
        <div className="mb-4" data-group-closed>
          <Alert tone="warning" title="Restaurant noté fermé ce jour-là">
            Prévenez le Club, ou corrigez vos fermetures si vous ouvrez pour ce groupe.
          </Alert>
        </div>
      )}
      {d.goneSince && !d.over && (
        <div className="mb-4" data-group-gone>
          <Alert tone="warning" title="Ce groupe n'est plus sur le site du Club">
            Vu pour la dernière fois le {stamp(d.goneSince)}, sans annulation annoncée. Demandez au Club s&apos;il vient
            toujours : ses couverts restent comptés au planning.
          </Alert>
        </div>
      )}
      {g.toValidate && !d.over && g.state !== "annulee" && (
        <div className="mb-4">
          <Alert tone="warning" title="Fiche à valider sous 48 h sur le site du Club">
            Validez-la avec le bouton « OK » du site du Club.
          </Alert>
        </div>
      )}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <Card data-group-people>
            <div className="mb-2 flex items-center gap-2">
              <h2 className="text-lead font-bold">Personnes</h2>
              <Badge tone={g.state === "annulee" ? "danger" : g.state === "option" ? "info" : "success"}>
                {stateLabel(g.state)}
              </Badge>
            </div>
            <Row k="Adultes" v={g.pax} />
            <Row k="Dont gratuits" v={g.freePax} />
            {(g.childPax > 0 || g.childFreePax > 0) && (
              <>
                <Row k="Enfants" v={g.childPax} />
                <Row k="Dont gratuits" v={g.childFreePax} />
              </>
            )}
            {g.nationality && <Row k="Nationalité" v={g.nationality} />}
            {g.arrivals.length > 0 && (
              <div className="mt-3 rounded-btn bg-warning/8 px-3 py-2 text-sm">
                <p className="mb-1 font-semibold">
                  Arrivée en {g.arrivals.length} créneau{g.arrivals.length > 1 ? "x" : ""}
                </p>
                <ul>
                  {g.arrivals.map((a, i) => (
                    <li key={i} className="num">
                      Groupe {i + 1} : {a.pax ?? "?"} pers. · arrivée {a.arrival?.replace(":", " h ") ?? "?"}
                      {a.departure && ` · départ ${a.departure.replace(":", " h ")}`}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {g.info && (
              <p className="mt-3 whitespace-pre-line text-sm">
                <b>Infos :</b> {g.info}
              </p>
            )}
          </Card>
          <Card data-group-menu>
            <h2 className="mb-2 text-lead font-bold">{g.menuTitle ?? "Menu"}</h2>
            {g.menu ? (
              <p className="whitespace-pre-line text-sm" data-group-menu-text>
                {g.menu}
              </p>
            ) : (
              <p className="text-sm text-muted">
                Donnée manquante
                {!d.hasPdf && g.state !== "annulee" && " : la fiche PDF du Club n'est pas encore reçue."}
              </p>
            )}
          </Card>
        </div>
        <div className="min-w-0 space-y-4">
          {d.prices ? (
            <Card data-group-prices>
              <h2 className="mb-1 text-lead font-bold">
                Tarif{" "}
                <span className="text-xs font-normal text-muted">
                  (confidentiel, à ne jamais montrer aux clients ni aux guides)
                </span>
              </h2>
              <Row k="Prix par personne TTC" v={eur(g.pricePerPax)} />
              {g.vat10PerPax !== null && <Row k="dont TTC à TVA 10 %" v={eur(g.vat10PerPax)} />}
              {g.vat20PerPax !== null && <Row k="dont TTC à TVA 20 %" v={eur(g.vat20PerPax)} />}
              <Row k="Personnes facturées" v={paidPax(g)} />
              {g.childPrice !== null && <Row k="Prix enfant" v={eur(g.childPrice)} />}
              {(g.divers10 !== null || g.divers20 !== null) && (
                <Row
                  k="Divers"
                  v={[
                    g.divers10 !== null && `${eur(g.divers10)} (10 %)`,
                    g.divers20 !== null && `${eur(g.divers20)} (20 %)`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                />
              )}
              <div className="mt-2 border-t border-border pt-2">
                <Row k="Total TTC annoncé par le Club" v={<b>{eur(g.totalTtc)}</b>} />
              </div>
              {vat && (
                <div className="mt-2 border-t border-border pt-2" data-group-vat>
                  <Row k="TTC à 10 %" v={formatEUR(vat.ttc10)} />
                  <Row k="TTC à 20 %" v={formatEUR(vat.ttc20)} />
                  <Row k="Montant HT" v={formatEUR(vat.ht)} />
                  <Row k="Total TVA" v={formatEUR(vat.vat)} />
                  <p className="text-xs text-muted">Synthèse recalculée par ALTAIR depuis la fiche du Club.</p>
                </div>
              )}
              {mismatch && (
                <p className="mt-2 text-xs text-warning">
                  Le total annoncé ne correspond pas au calcul personnes facturées × prix : vérifiez avec le Club.
                </p>
              )}
              {g.billing && (
                <p className="mt-2 text-xs text-muted">
                  Facturation : <span className="lowercase first-letter:uppercase">{g.billing}</span>
                </p>
              )}
              {!d.hasPdf && g.state !== "annulee" && (
                <div className="mt-3 text-xs text-muted" data-group-no-pdf>
                  <p>
                    Fiche PDF du Club pas encore reçue : menu, infos et TVA s&apos;afficheront dès qu&apos;elle arrive.
                  </p>
                  {d.clubRead?.pdfReason && (
                    <p className="mt-1 font-medium text-fg" data-group-pdf-reason>
                      {d.clubRead.pdfReason}
                    </p>
                  )}
                  {d.clubRead?.lastError && <p className="mt-1 text-warning">{d.clubRead.lastError}</p>}
                  <p className="mt-1">
                    {d.clubRead?.reading
                      ? `ALTAIR la redemande à chaque lecture du compte du Club (toutes les 15 minutes)${
                          d.clubRead.lastSyncAt ? `, dernière lecture le ${stamp(d.clubRead.lastSyncAt)}` : ""
                        }.`
                      : "La lecture automatique du compte du Club est arrêtée pour cet établissement : reliez-le de nouveau dans Réglages › Connexions."}
                  </p>
                </div>
              )}
              {d.hasPdf && (
                <a
                  href={`/groupes/${d.id}/pdf`}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-3 inline-block text-sm text-accent underline"
                >
                  Voir la fiche PDF du Club
                </a>
              )}
            </Card>
          ) : (
            <Card>
              <p className="text-sm text-muted">Tarifs réservés à la direction.</p>
            </Card>
          )}
          <Card data-group-history>
            <h2 className="mb-2 text-lead font-bold">Historique</h2>
            <ul className="space-y-3">
              {d.changes.map((c, i) => (
                <li key={i} className="text-sm">
                  <p>
                    <b>{KIND[c.kind] ?? c.kind}</b>{" "}
                    <span className="text-muted">
                      · {stamp(c.at)} · {c.origin === "pdf" ? "fiche PDF" : "compte du Club"}
                    </span>
                  </p>
                  {c.note && <p className="text-xs">Motif du Club : {c.note}</p>}
                  {c.changes.length > 0 && (
                    <ul className="mt-1 text-xs text-muted">
                      {c.changes.map((x) => (
                        <li key={x.field}>
                          {x.label} : <s>{changeText(x.field, x.before)}</s> →{" "}
                          <b className="text-fg">{changeText(x.field, x.after)}</b>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}

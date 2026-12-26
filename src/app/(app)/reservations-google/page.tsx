import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { LienIci } from "@/components/ui/lien-ici";
import { headers } from "next/headers";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { publicOrigin } from "@/lib/http/public-origin";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import { todayParis } from "@/lib/web/scope";
import { listServices, upcomingExceptions } from "@/lib/services/reservations/reservations-services";
import { getOnlineSettings, isPublicBookingOpen } from "@/lib/services/reservations/online-booking";
import { getGoogleButton } from "@/lib/services/marketing/google-booking-button";
import { bookingClients, upcomingReservations, UPCOMING_DAYS } from "@/lib/services/reservations/reservations-google";
import { BOOKING_TARGETS } from "@/lib/reservations/channels";
import { isCounted, openDays } from "@/lib/reservations/rules";
import { pluriel } from "@/lib/format/pluriel";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, EmptyState, Input, Label, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { ServiceForm } from "./service-form";
import { BookingDay, BookingRow, CancelledRow, FoldedDay } from "./booking-rows";
import { AddBooking } from "./booking-form";
import { googleListingInfo } from "@/lib/services/marketing/seo";
import { closedButBookable, closedStatus, upcomingSpecialDays } from "@/lib/seo/opening-ld";
import { ClosedDays } from "./closed-days";
import { googleButtonAction, openPageAction, servicesAction } from "./actions";

export const metadata: Metadata = { title: "Réservations" };
const DAY = ["", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];
/** Venues à noter montrées d'un coup. */
const TO_RECORD_SHOWN = 40;
const small =
  "inline-flex h-11 items-center justify-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold shadow-xs hover:bg-surface-2 disabled:opacity-50 lg:h-9";
const H2 = ({ n, children }: { n?: number; children: React.ReactNode }) => (
  <h2 className="mb-2 text-lead font-bold tracking-[-0.02em] text-fg">
    {n ? `${n}. ` : ""}
    {children}
  </h2>
);

export default async function ReservationsGooglePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  if (!hasPermission(s.ctx, "reservations.view"))
    return (
      <EmptyState title="Accès aux réservations non accordé">
        Demandez à la direction le droit de voir les réservations.
      </EmptyState>
    );
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  /** Audit Marketing MK-30 : la liste montre toutes les réservations, un filtre garde celles venues de Google. */
  const onlyGoogle = sp.v === "google";
  /** Jour visé par une notification : le volet qui le contient s'ouvre. */
  const jour = typeof sp.j === "string" ? sp.j : null;
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const today = todayParis();
  const origin = publicOrigin(await headers());
  const canSettings = hasPermission(s.ctx, "reservations.settings");
  const canPlace = canSettings && hasPermission(s.ctx, "marketing.manage");
  const canManage = hasPermission(s.ctx, "reservations.manage");
  const [services, online, upcoming, clients, exceptions, listing] = await Promise.all([
    listServices(s.ctx, est.id),
    getOnlineSettings(s.ctx, est.id),
    upcomingReservations(s.ctx, est.id, today),
    bookingClients(s.ctx, est.id, today),
    upcomingExceptions(s.ctx, est.id, today),
    googleListingInfo(s.ctx.organizationId, est.id),
  ]);
  // Fermé sur la fiche Google mais encore réservable : le client trouverait porte close.
  const closedOnGoogle = online.enabled
    ? closedButBookable(upcomingSpecialDays(listing?.specialDays, today), services, exceptions)
    : [];
  /** Ouverte dans les réglages, mais coupée pour les clients (C21-129). */
  const pageCut = online.enabled && Boolean(online.token) && !(await isPublicBookingOpen(online.token!));
  const pageUrl = online.token ? `${origin}/reserver/${online.token}` : null;
  const covers = upcoming.days.reduce((a, d) => a + d.covers, 0);
  const bySource = (list: typeof upcoming.days) =>
    onlyGoogle
      ? list
          .map((d) => {
            const rows = d.rows.filter((r) => r.source === "google");
            return { ...d, rows, covers: rows.reduce((a, r) => a + (isCounted(r.status) ? r.covers : 0), 0) };
          })
          .filter((d) => d.rows.length)
      : list;
  const days = bySource(upcoming.days),
    later = bySource(upcoming.later);
  const laterRows = later.flatMap((d) => d.rows);
  const laterPending = laterRows.filter((r) => r.status === "en_attente").length;
  // Un restaurant très demandé : quelques jours en entier, les autres repliés (1 000 réservations pesaient 5,5 Mo, C04-198).
  const shownDays = openDays(days, jour),
    shownLater = openDays(later, jour);
  const dayBlock = (d: (typeof days)[number], shown: Set<string>) =>
    shown.has(d.day) ? (
      <BookingDay key={d.day} d={d} today={today} manage={canManage} />
    ) : (
      <FoldedDay
        key={d.day}
        d={d}
        href={`/reservations-google?${new URLSearchParams({ e: est.id, ...(onlyGoogle ? { v: "google" } : {}), j: d.day })}#jour-${d.day}`}
      />
    );
  const toRecord = upcoming.toRecord.slice(0, TO_RECORD_SHOWN),
    toRecordRest = upcoming.toRecord.length - toRecord.length;
  const ready = online.enabled && services.some((x) => x.active);
  return (
    <>
      <PageHeader
        eyebrow="Marketing · Réservations"
        title="Réservations"
        description="Google, votre site, le téléphone : vos réservations à venir au même endroit."
        actions={
          <EstablishmentPicker action="/reservations-google" establishments={scope.establishments} selected={est.id} />
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Card>
          <p className="text-xs text-muted">Couverts réservés</p>
          <p className="num mt-2 text-h2 font-bold leading-none text-fg" data-covers-total>
            {covers}
          </p>
          <p className="text-xs text-muted">{UPCOMING_DAYS} prochains jours</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Venues de Google</p>
          <p className="num mt-2 text-h2 font-bold leading-none text-fg">{upcoming.fromGoogle}</p>
          <p className="text-xs text-muted">réservations à venir</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">À confirmer</p>
          <p className="num mt-2 text-h2 font-bold leading-none text-fg">{upcoming.pending}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Clients d&apos;accord</p>
          {clients ? (
            <>
              <p className="num mt-2 text-h2 font-bold leading-none text-fg">
                {clients.email} · {clients.whatsapp}
              </p>
              <p className="text-xs text-muted">e-mail · WhatsApp</p>
            </>
          ) : (
            <p className="mt-2 text-sm text-muted">Donnée manquante</p>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <H2 n={1}>Votre page de réservation</H2>
          <Card data-booking-page>
            {pageCut && (
              <div className="mb-3" data-page-cut>
                <Alert tone="warning" title="Page coupée : vos clients ne peuvent pas réserver en ligne.">
                  La personne qui l&apos;avait ouverte n&apos;a plus l&apos;accès nécessaire.{" "}
                  {canSettings && canManage
                    ? "Appuyez sur «\u00a0Enregistrer\u00a0» ci-dessous pour la rouvrir à votre nom."
                    : "Demandez à la direction de l'ouvrir de nouveau."}
                </Alert>
              </div>
            )}
            {!services.length ? (
              canSettings ? (
                <>
                  <p className="mb-3 text-sm text-muted">
                    Commencez par vos services : midi 12 h–14 h et soir 19 h–22 h tous les jours, avec le nombre de
                    couverts que la salle peut prendre ; tout se modifie ensuite.
                  </p>
                  <ActionForm action={servicesAction} hidden={{ establishmentId: est.id }} submit="Créer Midi et Soir">
                    <div className="max-w-48">
                      <Label htmlFor="rg-cap">Couverts par service</Label>
                      <Input id="rg-cap" name="serviceCapacity" type="number" min={1} max={5000} required />
                    </div>
                  </ActionForm>
                </>
              ) : (
                <p className="text-sm text-muted">Aucun service réglé.</p>
              )
            ) : (
              <>
                <ul className="mb-3 space-y-1 text-sm">
                  {services.map((x) => (
                    <li key={x.id} className={x.active ? "" : "text-muted line-through"}>
                      <b>{x.name}</b> · {x.weekdays.map((d) => DAY[d]).join(" ")} · {x.firstTime}–{x.lastTime} ·{" "}
                      {x.serviceCapacity ?? "sans limite de"} couv.
                    </li>
                  ))}
                </ul>
                {!online.enabled && services.some((x) => x.active && !x.slotCapacity && !x.serviceCapacity) && (
                  <p className="mb-3 text-sm text-warning" data-capacity-needed>
                    Avant d&apos;ouvrir la page, indiquez combien de couverts chaque service peut prendre (Modifier les
                    horaires) : sinon toutes les réservations de Google seraient acceptées.
                  </p>
                )}
                {canSettings && (
                  <details className="mb-3">
                    <summary className="cursor-pointer text-sm text-accent">Modifier les horaires</summary>
                    <div className="mt-3 space-y-4">
                      {services.map((x) => (
                        <ServiceForm
                          key={x.id}
                          establishmentId={est.id}
                          initial={{
                            id: x.id,
                            name: x.name,
                            weekdays: x.weekdays,
                            firstTime: x.firstTime,
                            lastTime: x.lastTime,
                            slotMinutes: x.slotMinutes,
                            slotCapacity: x.slotCapacity ? String(x.slotCapacity) : "",
                            serviceCapacity: x.serviceCapacity ? String(x.serviceCapacity) : "",
                            durationMinutes: x.durationMinutes,
                            active: x.active,
                          }}
                        />
                      ))}
                    </div>
                  </details>
                )}
                {canSettings ? (
                  <ActionForm
                    action={openPageAction}
                    hidden={{
                      establishmentId: est.id,
                      [CHAMPS_LUS]: champsLus({
                        enabled: online.enabled ? "1" : "",
                        autoConfirm: online.autoConfirm ? "1" : "",
                        maxCovers: String(online.maxCovers),
                        leadMinutes: String(online.leadMinutes),
                        days: String(online.days),
                        message: online.message,
                        ...(hasPermission(s.ctx, "quotes.manage") ? { groups: online.groups ? "1" : "" } : {}),
                      }),
                    }}
                    submit="Enregistrer"
                  >
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        name="enabled"
                        value="1"
                        defaultChecked={online.enabled}
                        className="h-5 w-5 shrink-0"
                      />
                      Page ouverte
                    </label>
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        name="autoConfirm"
                        value="1"
                        defaultChecked={online.autoConfirm}
                        className="h-5 w-5 shrink-0"
                      />
                      Confirmer tout de suite
                    </label>
                    {hasPermission(s.ctx, "quotes.manage") && (
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          name="groups"
                          value="1"
                          defaultChecked={online.groups}
                          className="h-5 w-5 shrink-0"
                        />
                        <span>
                          Accepter les demandes de groupe (reçues dans{" "}
                          <Link href={`/groupes?e=${est.id}`} className="text-accent underline">
                            Groupes
                          </Link>
                          )
                        </span>
                      </label>
                    )}
                    <div className="max-w-40">
                      <Label htmlFor="rg-max">Personnes max.</Label>
                      <Input
                        id="rg-max"
                        name="maxCovers"
                        type="number"
                        min={1}
                        max={50}
                        defaultValue={online.maxCovers}
                      />
                    </div>
                    <details>
                      <summary className="cursor-pointer text-sm text-accent">Délai, horizon et message</summary>
                      <div className="mt-3 space-y-3">
                        <div className="grid max-w-md grid-cols-2 gap-3">
                          <div>
                            <Label htmlFor="rg-lead">Délai minimum (minutes)</Label>
                            <Input
                              id="rg-lead"
                              name="leadMinutes"
                              type="number"
                              min={0}
                              max={2880}
                              defaultValue={online.leadMinutes}
                            />
                          </div>
                          <div>
                            <Label htmlFor="rg-days">Jours ouverts d&apos;avance</Label>
                            <Input
                              id="rg-days"
                              name="days"
                              type="number"
                              min={1}
                              max={365}
                              defaultValue={online.days}
                            />
                          </div>
                        </div>
                        <div>
                          <Label htmlFor="rg-message">Message affiché aux clients</Label>
                          <Input id="rg-message" name="message" maxLength={400} defaultValue={online.message ?? ""} />
                        </div>
                      </div>
                    </details>
                  </ActionForm>
                ) : (
                  <p className="text-sm">{pageCut ? "Coupée." : online.enabled ? "Ouverte." : "Fermée."}</p>
                )}
              </>
            )}
            {services.length > 0 && (
              <ClosedDays
                establishmentId={est.id}
                today={today}
                exceptions={exceptions}
                services={services.filter((x) => x.active).map((x) => ({ id: x.id, name: x.name }))}
                manage={canSettings}
                closedOnGoogle={closedOnGoogle}
              />
            )}
            {online.enabled && closedStatus(listing?.openStatus) && (
              <div className="mt-3" data-google-closed>
                <Alert tone="warning" title="Votre fiche Google indique que le restaurant est fermé.">
                  La page de réservation accepte encore des clients : fermez-la ici, ou corrigez votre fiche dans{" "}
                  <Link href={`/referencement?e=${est.id}`} className="text-accent underline">
                    Référencement
                  </Link>
                  .
                </Alert>
              </div>
            )}
            {online.enabled && !pageCut && pageUrl && (
              <p className="mt-3 text-sm">
                Votre page :{" "}
                <a
                  href={pageUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="break-all text-accent underline"
                  data-page-link
                >
                  {pageUrl}
                </a>
              </p>
            )}
          </Card>

          <H2 n={2}>Bouton « Réserver » sur Google</H2>
          <Card data-google-button>
            {/* Relu en direct chez Google : la page et ses réservations s'affichent sans l'attendre (appli MARKETING, tour 40). */}
            <Suspense
              key={est.id}
              fallback={
                <p role="status" className="text-sm text-muted">
                  Lecture de votre fiche Google…
                </p>
              }
            >
              <GoogleButtonState
                read={() => getGoogleButton(s.ctx, est.id, origin)}
                establishmentId={est.id}
                canPlace={canPlace}
                ready={ready}
              />
            </Suspense>
          </Card>

          <H2>Clients</H2>
          <Card data-clients>
            {clients ? (
              <>
                <p className="text-sm">
                  <b className="num">{pluriel(clients.total, "client")}</b> {clients.total >= 2 ? "ont" : "a"} réservé,
                  dont <b className="num">{pluriel(clients.recent, "nouveau", "nouveaux")}</b> ces 30 derniers jours.
                </p>
                <p className="mt-1 text-xs text-muted">
                  Nom, téléphone, e-mail et historique sont gardés à chaque réservation. Les nouvelles ne partent
                  qu&apos;aux clients qui ont coché la case.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link href="/clients" className={small}>
                    Voir les clients
                  </Link>
                  {hasPermission(s.ctx, "marketing.manage") && (
                    <Link href={`/marketing/nouvelle?e=${est.id}`} className={small}>
                      Newsletter
                    </Link>
                  )}
                  <LienIci href="/whatsapp" className={small}>
                    WhatsApp
                  </LienIci>
                </div>
              </>
            ) : (
              <p className="text-sm text-muted">Donnée manquante : demandez le droit de voir les clients.</p>
            )}
          </Card>
        </div>

        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <H2>Réservations à venir</H2>
            <nav className="mb-2 flex gap-1.5 text-xs" aria-label="Filtrer les réservations" data-source-filter>
              {[
                { v: null, label: "Toutes" },
                { v: "google", label: "Venues de Google" },
              ].map((o) => {
                const on = (o.v === "google") === onlyGoogle;
                const q = new URLSearchParams({ e: est.id, ...(o.v ? { v: o.v } : {}) });
                return (
                  <Link
                    key={o.label}
                    href={`/reservations-google?${q}`}
                    aria-current={on ? "page" : undefined}
                    className={`${small} ${on ? "border-accent bg-accent/10 text-accent" : ""}`}
                  >
                    {o.label}
                  </Link>
                );
              })}
            </nav>
          </div>
          {canManage && <AddBooking establishmentId={est.id} today={today} buttonClass={small} />}
          {!days.length ? (
            <EmptyState title={onlyGoogle ? "Aucune réservation venue de Google" : "Aucune réservation à venir"}>
              Elles apparaissent ici dès qu&apos;un client réserve depuis Google, votre site ou par téléphone.
            </EmptyState>
          ) : (
            days.map((d) => dayBlock(d, shownDays))
          )}
          {later.length > 0 && (
            <details data-later open={later.some((d) => d.day === jour)}>
              <summary className={`${small} cursor-pointer list-none`}>
                Plus tard : {pluriel(laterRows.length, "réservation")}
                {laterPending ? ` · ${laterPending} à confirmer` : ""}
              </summary>
              <div className="mt-3 space-y-4">{later.map((d) => dayBlock(d, shownLater))}</div>
            </details>
          )}
          {upcoming.cancelled.length > 0 && !onlyGoogle && (
            <details data-cancelled-list open={upcoming.cancelled.some((r) => r.day === jour)}>
              <summary className={`${small} cursor-pointer list-none`}>
                Annulées : {pluriel(upcoming.cancelled.length, "réservation")}
              </summary>
              <Card className="mt-3 !p-0">
                <ul className="divide-y divide-border">
                  {upcoming.cancelled.map((r) => (
                    <CancelledRow key={r.id} r={r} manage={canManage} />
                  ))}
                </ul>
              </Card>
            </details>
          )}
          {canManage && upcoming.toRecord.length > 0 && (
            <details data-to-record>
              <summary className={`${small} cursor-pointer list-none`}>
                Venues à noter : {pluriel(upcoming.toRecord.length, "réservation passée", "réservations passées")}
              </summary>
              <Card className="mt-3 !p-0">
                <p className="border-b border-border px-5 py-3 text-xs text-muted">
                  Notez qui est venu : les visites comptent dans la fiche client et la fidélité.
                </p>
                <ul className="divide-y divide-border">
                  {toRecord.map((r) => (
                    <BookingRow key={r.id} r={r} today={today} manage showDay />
                  ))}
                </ul>
                {toRecordRest > 0 && (
                  <p className="border-t border-border px-5 py-3 text-xs text-muted" data-to-record-rest>
                    {toRecordRest === 1 ? "Une autre s'affichera" : `${toRecordRest} autres s'afficheront`} ici à mesure
                    que vous notez celles-ci.
                  </p>
                )}
              </Card>
            </details>
          )}
        </div>
      </div>
    </>
  );
}

async function GoogleButtonState({
  read,
  establishmentId,
  canPlace,
  ready,
}: {
  read: () => ReturnType<typeof getGoogleButton>;
  establishmentId: string;
  canPlace: boolean;
  ready: boolean;
}) {
  const button = await read();
  return (
    <>
      {button.google === "non_relie" ? (
        <Alert tone="info" title="Fiche Google pas encore reliée">
          <LienIci href="/administration/connexions" className="text-accent underline">
            Reliez votre fiche Google
          </LienIci>
          , puis revenez ici : un clic suffit pour poser le bouton.
        </Alert>
      ) : (
        <>
          {button.error && (
            <div className="mb-3">
              <Alert tone="warning" title="Google ne répond pas">
                {button.error}
              </Alert>
            </div>
          )}
          {button.placed && !button.leadsTo ? (
            <div className="mb-3">
              <Alert tone="warning" title="Bouton posé, mais page de réservation fermée">
                Un client qui appuie sur « Réserver » depuis Google ne peut pas réserver. Rouvrez votre page (étape 1).
              </Alert>
            </div>
          ) : button.placed ? (
            <p className="mb-3 text-sm">
              <Badge tone="success">Posé</Badge> Votre fiche Google mène à{" "}
              {button.leadsTo === "altair"
                ? "votre page ALTAIR"
                : `votre page ${BOOKING_TARGETS.find((t) => t.code === button.leadsTo)?.label}`}
              .
            </p>
          ) : button.error ? (
            <p className="mb-3 text-sm text-muted">
              ALTAIR ne sait pas si le bouton est posé tant que Google ne répond pas : rechargez la page plus tard.
            </p>
          ) : (
            <p className="mb-3 text-sm text-muted">
              Pas encore posé : un clic et le bouton « Réserver une table » de votre fiche mène à votre page ALTAIR.
            </p>
          )}
          {button.links.filter((l) => l.uri !== button.ours).length > 0 && (
            <div className="mb-3 text-xs text-muted">
              <p className="mb-1">Autres liens de réservation sur votre fiche :</p>
              <ul className="space-y-0.5">
                {button.links
                  .filter((l) => l.uri !== button.ours)
                  .map((l) => (
                    <li key={l.name} className="break-all">
                      {l.provider === "plateforme" ? "Plateforme" : "Votre lien"} · {l.uri}
                      {l.preferred ? " (affiché en premier)" : ""}
                    </li>
                  ))}
              </ul>
            </div>
          )}
          {canPlace &&
            !button.placed &&
            !button.error &&
            (ready ? (
              <ActionForm
                action={googleButtonAction}
                hidden={{ establishmentId: establishmentId }}
                submit="Poser le bouton sur Google"
                pending="Envoi à Google…"
              />
            ) : (
              <p className="text-sm text-warning">Ouvrez d&apos;abord votre page de réservation (étape 1).</p>
            ))}
        </>
      )}
    </>
  );
}

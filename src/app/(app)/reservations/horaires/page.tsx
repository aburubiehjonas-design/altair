import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  SELF_CANCEL_CHOICES,
  getReminderSettings,
  listExceptions,
  listServices,
} from "@/lib/services/reservations/reservations";
import { establishmentTables } from "@/lib/services/reservations/floor-plan";
import { addDays } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, EmptyState, Input, Label, PageHeader, Select } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import {
  addExceptionAction,
  defaultServicesAction,
  reminderSettingsAction,
  removeExceptionAction,
  selfCancelSettingsAction,
} from "../actions";
import { ServiceForm } from "./service-form";
import { headers } from "next/headers";
import QRCode from "qrcode";
import { getOnlineSettings } from "@/lib/services/reservations/online-booking";
import { onlineSettingsAction } from "../actions";
import { getBookingChannels } from "@/lib/services/reservations/booking-channels";
import { BookingButtonCard } from "./booking-button";
import { publicOrigin } from "@/lib/http/public-origin";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Horaires et capacité" };
const DAY = ["", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];
const fmt = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(
    new Date(`${iso}T12:00:00Z`),
  );

export default async function HoursPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reservations.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const canEdit = hasPermission(s.ctx, "reservations.settings");
  const today = todayParis();
  const [services, exceptions, tables, reminder] = await Promise.all([
    listServices(s.ctx, est.id),
    listExceptions(s.ctx, est.id, today, addDays(today, 730)),
    hasPermission(s.ctx, "floor.view") ? establishmentTables(s.ctx, est.id) : Promise.resolve([]),
    getReminderSettings(s.ctx, est.id),
  ]);
  const online = await getOnlineSettings(s.ctx, est.id);
  const channels = await getBookingChannels(s.ctx, est.id);
  const h = await headers();
  const origin = publicOrigin(h);
  const publicUrl = online.token ? `${origin}/reserver/${online.token}` : null;
  const qr = publicUrl && online.enabled ? await QRCode.toString(publicUrl, { type: "svg", margin: 1 }) : null;
  const seats = tables.reduce((a, t) => a + (t.seats ?? 0), 0);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Réservations"
        title="Horaires et capacité"
        description="Vos services, les jours d'ouverture, le nombre de couverts acceptés et les fermetures exceptionnelles."
        actions={
          <EstablishmentPicker
            action="/reservations/horaires"
            establishments={scope.establishments}
            selected={est.id}
          />
        }
      />
      {tables.length > 0 && (
        <div className="mb-4 max-w-3xl">
          <Alert
            tone="info"
            title={`Votre plan de salle compte ${pluriel(tables.length, "table")} et ${pluriel(seats, "place")} assises.`}
          >
            Servez-vous-en pour fixer les couverts par service (en comptant la rotation des tables).
          </Alert>
        </div>
      )}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <h2 className="text-lead font-bold tracking-[-0.02em] text-fg">Services</h2>
          {!services.length &&
            (canEdit ? (
              <Card>
                <p className="mb-3 text-sm text-muted">
                  Commencez avec un service du midi (12 h–14 h) et du soir (19 h–22 h) tous les jours, puis ajustez.
                </p>
                <ActionForm
                  action={defaultServicesAction}
                  hidden={{ establishmentId: est.id }}
                  submit="Créer Midi et Soir"
                />
              </Card>
            ) : (
              <EmptyState title="Aucun service réglé" />
            ))}
          {services.map((x) => (
            <Card key={x.id} className={x.active ? "" : "opacity-70"}>
              {canEdit ? (
                <ServiceForm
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
              ) : (
                <p className="text-sm">
                  <b>{x.name}</b> · {x.weekdays.map((d) => DAY[d]).join(" ")} · {x.firstTime}–{x.lastTime} ·{" "}
                  {x.serviceCapacity ?? "sans limite"} couv.
                </p>
              )}
            </Card>
          ))}
          {canEdit && services.length > 0 && (
            <Card>
              <h3 className="mb-3 text-body font-semibold text-fg">Ajouter un service</h3>
              <ServiceForm
                establishmentId={est.id}
                initial={{
                  name: "",
                  weekdays: [1, 2, 3, 4, 5, 6, 7],
                  firstTime: "",
                  lastTime: "",
                  slotMinutes: 30,
                  slotCapacity: "",
                  serviceCapacity: "",
                  durationMinutes: 120,
                  active: true,
                }}
              />
            </Card>
          )}
        </div>
        <div className="min-w-0 space-y-4">
          <h2 className="text-lead font-bold tracking-[-0.02em] text-fg">Exceptions du calendrier</h2>
          {canEdit && services.length > 0 && (
            <Card>
              <ActionForm action={addExceptionAction} hidden={{ establishmentId: est.id }} submit="Ajouter" reset>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="x-day" required>
                      Date
                    </Label>
                    <Input id="x-day" name="day" type="date" required min={today} />
                  </div>
                  <div>
                    <Label htmlFor="x-svc">Service</Label>
                    <Select id="x-svc" name="serviceId" defaultValue="">
                      <option value="">Toute la journée</option>
                      {services.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="x-kind">Type</Label>
                    <Select id="x-kind" name="kind" defaultValue="ferme">
                      <option value="ferme">Fermé</option>
                      <option value="capacite">Capacité différente</option>
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="x-cap">Couverts (si capacité)</Label>
                    <Input id="x-cap" name="serviceCapacity" inputMode="numeric" />
                  </div>
                </div>
                <div>
                  <Label htmlFor="x-note">Motif</Label>
                  <Input id="x-note" name="note" maxLength={200} placeholder="Ex. jour férié, privatisation, travaux" />
                </div>
              </ActionForm>
            </Card>
          )}
          <Card>
            {exceptions.length ? (
              <ul className="divide-y divide-border">
                {exceptions.map(({ x, service }) => (
                  <li key={x.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                    <span>
                      <span className="first-letter:uppercase">{fmt(x.day)}</span> · {service ?? "toute la journée"} ·{" "}
                      {x.closed ? <b className="text-warning">fermé</b> : <b>{x.serviceCapacity} couverts</b>}
                      {x.note ? ` · ${x.note}` : ""}
                    </span>
                    {canEdit && (
                      <ActionForm
                        action={removeExceptionAction}
                        hidden={{ id: x.id }}
                        submit="Retirer"
                        className="space-y-1"
                        buttonClass="inline-flex h-9 items-center justify-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold shadow-xs hover:border-danger hover:text-danger disabled:cursor-not-allowed disabled:opacity-50"
                      />
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">Aucune exception à venir.</p>
            )}
          </Card>
          <h2 className="text-lead font-bold tracking-[-0.02em] text-fg">Rappel la veille</h2>
          <Card data-reminder>
            <p className="mb-3 text-sm text-muted">
              Un e-mail part la veille à chaque client dont la réservation est confirmée et qui a laissé son e-mail. Il
              l&apos;invite à prévenir s&apos;il ne vient pas : moins de tables vides.
            </p>
            {!reminder.mailReady && (
              <div className="mb-3">
                <Alert tone="warning" title="Aucune boîte d'envoi configurée">
                  Le rappel ne partira qu&apos;une fois la boîte Gmail réglée dans Équipe › E-mails et signature.
                </Alert>
              </div>
            )}
            {canEdit ? (
              <ActionForm
                action={reminderSettingsAction}
                hidden={{ establishmentId: est.id }}
                submit="Enregistrer le rappel"
              >
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="reminderEmail"
                    value="1"
                    defaultChecked={reminder.reminderEmail}
                    className="h-5 w-5 shrink-0"
                  />
                  Envoyer le rappel par e-mail la veille
                </label>
                <div className="max-w-48">
                  <Label htmlFor="rm-hour">À partir de</Label>
                  <Select id="rm-hour" name="reminderHour" defaultValue={String(reminder.reminderHour)}>
                    {Array.from({ length: 15 }, (_, i) => i + 7).map((h) => (
                      <option key={h} value={h}>
                        {h} h
                      </option>
                    ))}
                  </Select>
                </div>
              </ActionForm>
            ) : (
              <p className="text-sm">
                {reminder.reminderEmail ? `Activé, à partir de ${reminder.reminderHour} h.` : "Désactivé."}
              </p>
            )}
          </Card>
          <h2 className="text-lead font-bold tracking-[-0.02em] text-fg">Annulation par le client</h2>
          <Card data-self-cancel>
            <p className="mb-3 text-sm leading-relaxed text-muted">
              Les e-mails de confirmation, d&apos;accusé de réception et de rappel contiennent un lien personnel : le
              client voit sa réservation et l&apos;annule en un clic. Les tables se libèrent, vous êtes prévenu dans la
              cloche et la place est proposée à la liste d&apos;attente.
            </p>
            {!reminder.linkReady && (
              <div className="mb-3">
                <Alert tone="warning" title="Adresse publique du site non configurée">
                  Le lien n&apos;apparaît dans les e-mails qu&apos;une fois l&apos;adresse du site connue du serveur
                  (APP_URL).
                </Alert>
              </div>
            )}
            {canEdit ? (
              <ActionForm action={selfCancelSettingsAction} hidden={{ establishmentId: est.id }} submit="Enregistrer">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="selfCancelEnabled"
                    value="1"
                    defaultChecked={reminder.selfCancelEnabled}
                    className="h-5 w-5"
                  />
                  Le client peut annuler lui-même depuis le lien
                </label>
                <div className="max-w-64">
                  <Label htmlFor="sc-min">Jusqu&apos;à</Label>
                  <Select id="sc-min" name="selfCancelMinutes" defaultValue={String(reminder.selfCancelMinutes)}>
                    {SELF_CANCEL_CHOICES.map((m) => (
                      <option key={m} value={m}>
                        {m === 0
                          ? "l'heure de la réservation"
                          : m < 1440
                            ? `${m / 60} h avant`
                            : `${m / 1440} jour${m > 1440 ? "s" : ""} avant`}
                      </option>
                    ))}
                  </Select>
                </div>
              </ActionForm>
            ) : (
              <p className="text-sm text-fg">
                {reminder.selfCancelEnabled
                  ? `Activée, jusqu'à ${reminder.selfCancelMinutes / 60} h avant.`
                  : "Désactivée : le client appelle le restaurant."}
              </p>
            )}
          </Card>
          <h2 className="text-lead font-bold tracking-[-0.02em] text-fg">Réservation en ligne</h2>
          <Card data-online>
            <p className="mb-3 text-sm text-muted">
              Une page à mettre sur votre site, Google, Instagram ou un QR code : vos clients voient les heures libres
              (selon vos services, capacités et tables) et réservent eux-mêmes. Rien n&apos;est ouvert tant que vous ne
              l&apos;activez pas.
            </p>
            {online.enabled && publicUrl && (
              <div className="mb-4 flex flex-wrap items-start gap-4 rounded-xl border border-accent/40 bg-accent-soft p-4">
                {qr && (
                  <div className="h-28 w-28 shrink-0 rounded bg-white p-1" dangerouslySetInnerHTML={{ __html: qr }} />
                )}
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-medium">Page ouverte</p>
                  <a
                    href={publicUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="break-all text-accent underline"
                    data-online-link
                  >
                    {publicUrl}
                  </a>
                  <p className="mt-1 text-xs text-muted">
                    {online.autoConfirm
                      ? "Les réservations sont confirmées tout de suite."
                      : "Les réservations arrivent « à confirmer » dans l'agenda."}{" "}
                    Vous êtes prévenu(e) dans la cloche.
                  </p>
                  {online.groups && (
                    <p className="mt-1 text-xs">
                      Groupes et privatisations :{" "}
                      <a
                        href={`${publicUrl}/groupe`}
                        target="_blank"
                        rel="noreferrer"
                        className="break-all text-accent underline"
                        data-online-groups-link
                      >
                        {publicUrl}/groupe
                      </a>
                    </p>
                  )}
                </div>
              </div>
            )}
            {canEdit ? (
              <ActionForm action={onlineSettingsAction} hidden={{ establishmentId: est.id }} submit="Enregistrer">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="enabled"
                    value="1"
                    defaultChecked={online.enabled}
                    className="h-5 w-5 shrink-0"
                  />
                  Ouvrir la réservation en ligne
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="autoConfirm"
                    value="1"
                    defaultChecked={online.autoConfirm}
                    className="h-5 w-5 shrink-0"
                  />
                  Confirmer automatiquement (sinon : à confirmer par l&apos;équipe)
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="groups"
                    value="1"
                    defaultChecked={online.groups}
                    className="h-5 w-5 shrink-0"
                  />
                  Accepter aussi les demandes de groupe et de privatisation (elles arrivent dans Commercial)
                </label>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <Label htmlFor="on-max">Personnes max.</Label>
                    <Input
                      id="on-max"
                      name="maxCovers"
                      type="number"
                      min={1}
                      max={50}
                      defaultValue={online.maxCovers}
                    />
                  </div>
                  <div>
                    <Label htmlFor="on-lead">Délai (heures)</Label>
                    <Input
                      id="on-lead"
                      name="leadHours"
                      type="number"
                      min={0}
                      max={48}
                      defaultValue={Math.round(online.leadMinutes / 60)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="on-days">Jusqu&apos;à (jours)</Label>
                    <Input id="on-days" name="days" type="number" min={1} max={365} defaultValue={online.days} />
                  </div>
                </div>
                <div>
                  <Label htmlFor="on-msg">Message affiché sur la page</Label>
                  <Input
                    id="on-msg"
                    name="message"
                    maxLength={400}
                    defaultValue={online.message ?? ""}
                    placeholder="Ex. Terrasse ouverte dès le printemps. Groupes : appelez-nous."
                  />
                </div>
                {online.token && (
                  <label className="flex items-center gap-2 text-xs text-muted">
                    <input type="checkbox" name="newLink" value="1" className="h-4 w-4" />
                    Créer un nouveau lien (l&apos;ancien cesse de fonctionner)
                  </label>
                )}
              </ActionForm>
            ) : (
              <p className="text-sm">{online.enabled ? "Ouverte." : "Fermée."}</p>
            )}
          </Card>
          <h2 className="text-lead font-bold tracking-[-0.02em] text-fg">
            Bouton « Réserver » (Instagram, Google, site)
          </h2>
          <BookingButtonCard data={channels} establishmentId={est.id} origin={origin} canEdit={canEdit} />
        </div>
      </div>
    </>
  );
}

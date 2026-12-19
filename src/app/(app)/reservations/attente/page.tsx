import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { formatPhone, waitlistLabel, waitlistTone } from "@/lib/reservations/rules";
import { getWaitlistAutoOffer, listWaitlist } from "@/lib/services/reservations/waitlist";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Select,
} from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import {
  addWaitlistAction,
  convertWaitlistAction,
  offerWaitlistAction,
  removeWaitlistAction,
  waitlistSettingsAction,
} from "./actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Liste d'attente" };
const frDay = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(
    new Date(`${iso}T12:00:00Z`),
  );
const small =
  "inline-flex h-8 items-center justify-center rounded-btn border border-border px-3 text-meta font-semibold bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50";
const h = (t: string) => t.replace(":", " h ");

export default async function AttentePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reservations.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const manage = hasPermission(s.ctx, "reservations.manage"),
    settings = hasPermission(s.ctx, "reservations.settings");
  const today = todayParis();
  const [rows, auto] = est
    ? await Promise.all([listWaitlist(s.ctx, est.id, today), getWaitlistAutoOffer(s.ctx, est.id)])
    : [[], true];
  const open = rows.filter((r) => r.status === "en_attente" || r.status === "proposee");
  const closed = rows.filter((r) => !open.includes(r));
  const days = [...new Set(open.map((r) => r.day))];
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Réservations"
        title="Liste d'attente"
        description="Les clients qui n'ont pas trouvé de place. Dès qu'une réservation est annulée, la place est proposée par e-mail à la première personne qui convient ; les places encore libres sont signalées pour rappeler les autres."
        actions={
          <EstablishmentPicker
            action="/reservations/attente"
            establishments={scope.establishments}
            selected={est?.id ?? ""}
          />
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
          <div className="min-w-0 space-y-6">
            <Alert
              tone={auto ? "info" : "warning"}
              title={auto ? "Proposition automatique activée" : "Proposition automatique coupée"}
            >
              {auto
                ? "À chaque annulation, ALTAIR envoie un e-mail à la première inscription du jour dont la plage horaire et le nombre de couverts conviennent (dans l'ordre d'inscription), si l'envoi d'e-mails est activé."
                : "Les annulations ne préviennent plus personne : proposez les places à la main."}
            </Alert>
            {!open.length ? (
              <Card>
                <EmptyState title="Personne en attente">Inscrivez un client quand un service est complet.</EmptyState>
              </Card>
            ) : (
              days.map((day) => (
                <Card key={day} data-day={day}>
                  <CardTitle
                    hint={`${pluriel(
                      open.filter((r) => r.day === day).reduce((n, r) => n + r.covers, 0),
                      "couvert",
                    )} en attente`}
                  >
                    <span className="capitalize">{frDay(day)}</span>
                  </CardTitle>
                  <ul className="divide-y divide-border text-sm">
                    {open
                      .filter((r) => r.day === day)
                      .map((r, i) => (
                        <li key={r.id} className="py-3" data-waitlist={r.name}>
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-medium">
                                <span className="num mr-2 text-xs text-muted">{i + 1}.</span>
                                {r.name} · {pluriel(r.covers, "couvert")} · entre {h(r.timeFrom)} et {h(r.timeTo)}
                              </p>
                              <p className="text-xs text-muted">
                                {[r.phone ? formatPhone(r.phone) : null, r.email].filter(Boolean).join(" · ")}
                                {r.note ? ` · ${r.note}` : ""}
                              </p>
                              {r.status === "proposee" && r.offeredTime && (
                                <p className="text-xs text-warning">
                                  Place de {h(r.offeredTime)} proposée par e-mail
                                  {r.offeredAt
                                    ? ` le ${r.offeredAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })}`
                                    : ""}{" "}
                                  : en attente de sa réponse.
                                </p>
                              )}
                              {r.freeSlots.length > 0 ? (
                                <p className="text-xs text-success">
                                  Place libre maintenant à {r.freeSlots.slice(0, 6).map(h).join(", ")} :{" "}
                                  {r.email ? "proposez-la ou réservez directement." : "appelez le client."}
                                </p>
                              ) : (
                                <p className="text-xs text-muted">
                                  Aucune place libre dans sa plage pour l&apos;instant.
                                </p>
                              )}
                            </div>
                            <Badge tone={waitlistTone(r.status)}>{waitlistLabel(r.status)}</Badge>
                          </div>
                          {manage && (
                            <div className="mt-2 flex flex-wrap gap-2">
                              <ActionForm
                                action={convertWaitlistAction}
                                hidden={{ id: r.id, sendEmail: r.email ? "1" : "0" }}
                                submit="Réserver"
                                buttonClass={small}
                                className="flex items-center gap-2 space-y-0"
                              >
                                <Select
                                  name="time"
                                  aria-label="Heure"
                                  className="h-8 text-xs"
                                  defaultValue={r.offeredTime ?? r.freeSlots[0] ?? r.timeFrom}
                                >
                                  {[
                                    ...new Set(
                                      [r.offeredTime, ...r.freeSlots, r.timeFrom, r.timeTo].filter(
                                        (x): x is string => !!x,
                                      ),
                                    ),
                                  ]
                                    .sort()
                                    .map((t) => (
                                      <option key={t} value={t}>
                                        {h(t)}
                                      </option>
                                    ))}
                                </Select>
                                <label className="flex items-center gap-1 text-xs">
                                  <input type="checkbox" name="force" value="1" /> Accepter quand même
                                </label>
                              </ActionForm>
                              {r.email && r.freeSlots.length > 0 && (
                                <ActionForm
                                  action={offerWaitlistAction}
                                  hidden={{ id: r.id, time: r.freeSlots[0]! }}
                                  submit={`Proposer ${h(r.freeSlots[0]!)} par e-mail`}
                                  buttonClass={small}
                                  className="space-y-0"
                                />
                              )}
                              <details>
                                <summary className="cursor-pointer py-1.5 text-xs text-muted">Retirer</summary>
                                <ActionForm
                                  action={removeWaitlistAction}
                                  hidden={{ id: r.id }}
                                  submit="Retirer de la liste"
                                  buttonClass={small}
                                  className="mt-1 space-y-1"
                                >
                                  <Input
                                    name="reason"
                                    maxLength={300}
                                    placeholder="Motif (a trouvé ailleurs, ne répond pas…)"
                                    aria-label="Motif"
                                  />
                                </ActionForm>
                              </details>
                            </div>
                          )}
                        </li>
                      ))}
                  </ul>
                </Card>
              ))
            )}
            {closed.length > 0 && (
              <Card>
                <CardTitle hint="à partir d'aujourd'hui">Traitées</CardTitle>
                <ul className="divide-y divide-border text-sm">
                  {closed.map((r) => (
                    <li key={r.id} className="flex flex-wrap justify-between gap-2 py-2">
                      <span>
                        {r.name} · {pluriel(r.covers, "couvert")} · <span className="capitalize">{frDay(r.day)}</span>
                        {r.closeReason ? ` · ${r.closeReason}` : ""}
                      </span>
                      <Badge tone={waitlistTone(r.status)}>{waitlistLabel(r.status)}</Badge>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>
          <div className="min-w-0 space-y-6">
            {manage && (
              <Card className="h-fit">
                <CardTitle>Inscrire un client</CardTitle>
                <ActionForm action={addWaitlistAction} hidden={{ establishmentId: est.id }} submit="Inscrire" reset>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <Label htmlFor="w-day" required>
                        Jour
                      </Label>
                      <Input id="w-day" name="day" type="date" required min={today} defaultValue={today} />
                    </div>
                    <div>
                      <Label htmlFor="w-cov" required>
                        Couverts
                      </Label>
                      <Input id="w-cov" name="covers" type="number" min={1} max={500} required defaultValue={2} />
                    </div>
                    <div>
                      <Label htmlFor="w-from" required>
                        À partir de
                      </Label>
                      <Input id="w-from" name="timeFrom" type="time" required defaultValue="19:30" />
                    </div>
                    <div>
                      <Label htmlFor="w-to" required>
                        Jusqu&apos;à
                      </Label>
                      <Input id="w-to" name="timeTo" type="time" required defaultValue="21:30" />
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="w-name" required>
                      Nom
                    </Label>
                    <Input id="w-name" name="name" required maxLength={80} />
                  </div>
                  <div>
                    <Label htmlFor="w-phone">Téléphone</Label>
                    <Input id="w-phone" name="phone" type="tel" maxLength={30} />
                  </div>
                  <div>
                    <Label htmlFor="w-email">E-mail (pour la proposition automatique)</Label>
                    <Input id="w-email" name="email" type="email" maxLength={200} />
                  </div>
                  <div>
                    <Label htmlFor="w-note">Note</Label>
                    <Input id="w-note" name="note" maxLength={500} placeholder="Ex. terrasse si possible" />
                  </div>
                </ActionForm>
              </Card>
            )}
            {settings && (
              <Card className="h-fit">
                <CardTitle>Réglage</CardTitle>
                <ActionForm
                  action={waitlistSettingsAction}
                  hidden={{ establishmentId: est.id, auto: auto ? "0" : "1" }}
                  submit={auto ? "Couper la proposition automatique" : "Activer la proposition automatique"}
                  buttonClass={small}
                />
              </Card>
            )}
          </div>
        </div>
      )}
    </>
  );
}

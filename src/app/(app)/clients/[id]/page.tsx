import { KeptSelect } from "@/components/ui/kept-select";
import { OpenedSince } from "@/components/ui/opened-since";
import { channelProof } from "@/lib/reservations/consent-proof";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, Star } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  CONSENT_SOURCES,
  CustomerError,
  consentSourceLabel,
  customerTags,
  getCustomer,
  possibleDuplicates,
} from "@/lib/services/reservations/customers";
import { reservationsOpen } from "@/lib/reservations/links";
import { viewOf } from "@/lib/modules/packs";
import { formatPhone, sourceLabel, statusLabel, statusTone } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { PhoneFold } from "@/components/ui/phone-fold";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Input, Label, PageHeader } from "@/components/ui/primitives";
import { fmtDateTime } from "@/lib/format/date-heure";
import {
  adjustLoyaltyAction,
  anonymizeAction,
  consentAction,
  createCardAction,
  mergeCustomerAction,
  redeemRewardAction,
  updateCustomerAction,
} from "../actions";
import { customerLoyalty } from "@/lib/services/marketing/loyalty";
import { MAX_ADJUSTMENT, loyaltySummary } from "@/lib/loyalty/rules";
import { formatCode } from "@/lib/services/marketing/loyalty-cards";
import { CustomerFields } from "../customer-fields";
import { RowHistory } from "@/components/ui/row-history";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Fiche client" };
type Tone = "neutral" | "accent" | "success" | "warning" | "danger";
const fmt = (iso: string, o: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" }) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", ...o }).format(new Date(`${iso}T12:00:00Z`));
/** Réservations montrées d'emblée ; les plus anciennes s'ouvrent d'un toucher. */
const HISTORY_FIRST = 8;
const btn =
  "inline-flex h-12 items-center justify-center rounded-btn px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 lg:h-10";

/** Ligne de l'historique : lien vers la réservation seulement quand le module Réservations est ouvert. */
function ReservationRow({
  h,
}: {
  h: {
    day: string;
    time: string;
    covers: number;
    tables: (string | number)[];
    status: Parameters<typeof statusLabel>[0];
    source: Parameters<typeof sourceLabel>[0];
    request: string | null;
  };
}) {
  return (
    <>
      <span className="w-40 text-muted first-letter:uppercase">
        {fmt(h.day, { weekday: "short", day: "numeric", month: "short", year: "numeric" })} · {h.time}
      </span>
      <Badge tone="neutral">{h.covers} couv.</Badge>
      {h.tables.length > 0 && <Badge tone="accent">T. {h.tables.join(" + ")}</Badge>}
      <Badge tone={statusTone(h.status) as Tone}>{statusLabel(h.status)}</Badge>
      <span className="text-xs text-muted">
        {sourceLabel(h.source)}
        {h.request ? ` · ${h.request}` : ""}
      </span>
    </>
  );
}

export default async function CustomerPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("customers.view");
  // Réservations hors des packs (masquées) : ni bouton ni lien vers une page fermée (MKT-04, v0.541).
  const resOpen = reservationsOpen(viewOf(s.org));
  const { id } = await params;
  const sp = await searchParams;
  const today = todayParis();
  let g;
  try {
    g = await getCustomer(s.ctx, id, today);
  } catch (e) {
    if (e instanceof CustomerError) notFound();
    throw e;
  }
  const c = g.customer,
    st = g.stats;
  const canManage = hasPermission(s.ctx, "customers.manage") && !c.anonymizedAt;
  const name = [c.firstName, c.lastName].filter(Boolean).join(" ");
  // Export RGPD complet : seulement avec un accès à toute l'organisation (K-137).
  const canPrivacyExport =
    hasPermission(s.ctx, "privacy.manage") &&
    hasPermission(s.ctx, "customers.manage") &&
    s.ctx.establishmentIds === null;
  const [dups, known] = canManage
    ? await Promise.all([possibleDuplicates(s.ctx, c.id), customerTags(s.ctx)])
    : [[], []];
  const loyalty = await customerLoyalty(s.ctx, c.id, today);
  const tiles: [string, string][] = [
    ["Visites", String(st.visits)],
    ["Couverts servis", String(st.covers)],
    ["Non venues", String(st.noShows)],
    ["Annulations", String(st.cancelled)],
    ["Première visite", st.firstVisit ? fmt(st.firstVisit) : "—"],
    ["Dernière visite", st.lastVisit ? fmt(st.lastVisit) : "—"],
  ];
  const row = (h: (typeof g.history)[number]) => (
    <li key={h.id}>
      {resOpen ? (
        <Link
          href={`/reservations/${h.id}`}
          className="flex flex-wrap items-center gap-2 py-2.5 text-sm hover:text-accent"
        >
          <ReservationRow h={h} />
        </Link>
      ) : (
        <div className="flex flex-wrap items-center gap-2 py-2.5 text-sm">
          <ReservationRow h={h} />
        </div>
      )}
    </li>
  );
  return (
    <>
      <PageHeader
        eyebrow="Marketing · Clients"
        title={name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {c.vip && (
              <Badge tone="accent">
                <Star className="mr-0.5 inline h-3.5 w-3.5" aria-hidden />
                VIP
              </Badge>
            )}
            {c.tags.map((t) => (
              <Link key={t} href={`/clients?tag=${encodeURIComponent(t)}`} data-tag={t}>
                <Badge tone="neutral">{t}</Badge>
              </Link>
            ))}
            {c.anonymizedAt && <Badge tone="neutral">Anonymisée le {fmtDateTime(c.anonymizedAt)}</Badge>}
            {[formatPhone(c.phone), c.email].filter(Boolean).join(" · ")}
          </span>
        }
        actions={
          (!c.anonymizedAt && resOpen && hasPermission(s.ctx, "reservations.manage")) || canPrivacyExport ? (
            <div className="flex flex-wrap items-start gap-2">
              {!c.anonymizedAt && resOpen && hasPermission(s.ctx, "reservations.manage") && (
                <Link
                  href={`/reservations/nouvelle?client=${c.id}`}
                  className={`${btn} bg-accent text-white shadow-accent hover:bg-accent-strong`}
                >
                  Nouvelle réservation
                </Link>
              )}
              {canPrivacyExport && (
                <details className="text-sm" data-privacy-export>
                  <summary
                    className={`${btn} border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 cursor-pointer list-none`}
                  >
                    Export RGPD (ZIP)
                  </summary>
                  <div className="mt-2 max-w-xs rounded-2xl border border-border bg-surface p-4 text-xs leading-relaxed shadow-xs">
                    <p className="mb-2">
                      Toutes les données de ce client dans l&apos;organisation (fiche, réservations, devis, demandes,
                      campagnes). L&apos;export est tracé ; vérifiez-le avant de le remettre.
                    </p>
                    <a
                      href={`/conformite/rgpd/export?client=${c.id}`}
                      className="font-medium text-accent hover:underline"
                    >
                      Télécharger l&apos;export
                    </a>
                  </div>
                </details>
              )}
            </div>
          ) : undefined
        }
      />
      <RowHistory ctx={s.ctx} entityType="customer" entityId={id} className="-mt-3 mb-4" />
      {sp.ok === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Fiche créée." />
        </div>
      )}
      {c.allergies && (
        <div className="mb-4 flex items-start gap-2 rounded-tile border border-danger/25 bg-danger/8 px-4 py-3 text-sm font-semibold text-danger">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          Allergies : {c.allergies}
        </div>
      )}
      {st.next && (
        <div className="mb-4">
          <Alert
            tone="info"
            title={`Prochaine réservation : ${fmt(st.next.day, { weekday: "long", day: "numeric", month: "long" })} à ${st.next.time.replace(":", " h ")}, ${pluriel(st.next.covers, "couvert")}.`}
          />
        </div>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {tiles.map(([k, v]) => (
          <div key={k} className="min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-xs">
            <p className="text-xs font-medium text-muted">{k}</p>
            <p className="num mt-1.5 text-xl font-bold leading-tight tracking-[-0.025em] text-fg">{v}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardTitle hint={st.favouriteTable ? `Table habituelle : ${st.favouriteTable}` : undefined}>
              Fiche
            </CardTitle>
            {canManage ? (
              <PhoneFold label="Modifier les coordonnées et les notes">
                <ActionForm
                  action={updateCustomerAction}
                  hidden={{ id: c.id }}
                  submit="Enregistrer la fiche"
                  buttonClass={`${btn} w-full bg-accent text-white shadow-accent hover:bg-accent-strong sm:w-auto`}
                >
                  <OpenedSince />
                  <CustomerFields c={c} knownTags={known.map((t) => t.tag)} />
                </ActionForm>
              </PhoneFold>
            ) : (
              <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                {(
                  [
                    ["Anniversaire", c.birthday ? fmt(c.birthday, { day: "numeric", month: "long" }) : "—"],
                    ["Préférences", c.preferences ?? "—"],
                    ["Notes", c.notes ?? "—"],
                  ] as [string, string][]
                ).map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-xs text-muted">{k}</dt>
                    <dd className="mt-0.5">{v}</dd>
                  </div>
                ))}
              </dl>
            )}
          </Card>
          <Card>
            <h2 className="mb-2 text-lead font-semibold text-fg">
              Historique des réservations <span className="text-sm font-normal text-muted">({st.bookings})</span>
            </h2>
            {g.history.length ? (
              <>
                <ul className="divide-y divide-border">{g.history.slice(0, HISTORY_FIRST).map(row)}</ul>
                {g.history.length > HISTORY_FIRST && (
                  <details className="mt-2" data-history-more>
                    <summary className="flex min-h-11 cursor-pointer items-center text-sm text-accent">
                      Voir les {g.history.length - HISTORY_FIRST} précédentes
                    </summary>
                    <ul className="divide-y divide-border">{g.history.slice(HISTORY_FIRST).map(row)}</ul>
                  </details>
                )}
              </>
            ) : (
              <p className="text-sm text-muted">Aucune réservation.</p>
            )}
          </Card>
        </div>

        <div className="space-y-4">
          {loyalty.map((l) => (
            <Card key={l.program.id} data-loyalty-card={l.establishment}>
              <h2 className="mb-1 text-lead font-semibold text-fg">
                Fidélité{loyalty.length > 1 ? ` · ${l.establishment}` : ""}
              </h2>
              <p className="mb-2 text-xs text-muted">
                {l.program.visitsPerReward} visites = {l.program.rewardLabel}
                {l.program.active ? "" : " · programme en pause"}
              </p>
              <div className="mb-2 h-2 overflow-hidden rounded-full bg-surface-3">
                <div
                  className="h-full rounded-full bg-accent"
                  style={{ width: `${Math.round((l.state.progress * 100) / l.program.visitsPerReward)}%` }}
                />
              </div>
              <p className="mb-3 text-sm" data-loyalty-summary>
                {loyaltySummary(l.state, l.program.visitsPerReward)}
              </p>
              {l.card ? (
                <Link
                  href={`/carte/${l.card}`}
                  className="mb-3 inline-block text-sm text-accent hover:underline"
                  data-customer-card
                >
                  Voir sa carte de fidélité ({formatCode(l.card)})
                </Link>
              ) : (
                canManage && (
                  <ActionForm
                    action={createCardAction}
                    hidden={{ establishmentId: l.program.establishmentId, customerId: c.id }}
                    submit="Créer sa carte de fidélité"
                    buttonClass={`${btn} mb-3 w-full border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
                  />
                )
              )}
              {canManage && l.program.active && l.state.available > 0 && (
                <ActionForm
                  action={redeemRewardAction}
                  hidden={{ establishmentId: l.program.establishmentId, customerId: c.id }}
                  submit={`Remettre : ${l.program.rewardLabel}`}
                  buttonClass={`${btn} mb-3 w-full bg-accent text-white shadow-accent hover:bg-accent-strong`}
                  confirm={`Remettre « ${l.program.rewardLabel} » ? ${l.program.visitsPerReward} visites seront retirées du solde.`}
                />
              )}
              {canManage && l.program.active && (
                <details className="mb-2 text-sm">
                  <summary className="cursor-pointer text-accent">Ajuster le nombre de visites</summary>
                  <ActionForm
                    action={adjustLoyaltyAction}
                    hidden={{ establishmentId: l.program.establishmentId, customerId: c.id }}
                    submit="Enregistrer l'ajustement"
                    buttonClass={`${btn} mt-2 w-full border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
                    reset
                  >
                    <div>
                      <Label htmlFor={`la-v-${l.program.id}`} required>
                        Visites (+ ou −)
                      </Label>
                      <Input
                        id={`la-v-${l.program.id}`}
                        name="visits"
                        type="number"
                        inputMode="numeric"
                        min={-MAX_ADJUSTMENT}
                        max={MAX_ADJUSTMENT}
                        step={1}
                        required
                        placeholder="Ex. 1 ou -1"
                      />
                    </div>
                    <div>
                      <Label htmlFor={`la-r-${l.program.id}`} required>
                        Motif
                      </Label>
                      <Input
                        id={`la-r-${l.program.id}`}
                        name="reason"
                        required
                        minLength={3}
                        maxLength={120}
                        placeholder="Ex. Visite sans réservation"
                      />
                    </div>
                  </ActionForm>
                </details>
              )}
              {l.history.length > 0 && (
                <ul className="divide-y divide-border text-xs">
                  {l.history.map((h) => (
                    <li key={h.id} className="flex justify-between gap-2 py-1.5">
                      <span>
                        {h.kind === "recompense" ? `Récompense remise : ${h.label}` : `Ajustement : ${h.label}`}
                        <span className="block text-muted">
                          {fmtDateTime(h.createdAt)}
                          {h.by ? ` · ${h.by}` : ""}
                        </span>
                      </span>
                      <span className="num shrink-0 font-medium">
                        {h.visits > 0 ? "+" : ""}
                        {h.visits}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          ))}
          <Card>
            <h2 className="mb-1 text-lead font-semibold text-fg">Consentements marketing</h2>
            <p className="mb-3 text-xs text-muted">
              Sans accord, le client ne reçoit que les messages liés à ses réservations (confirmation, modification,
              annulation).
            </p>
            <p className="mb-3 text-sm">
              E-mail : <b>{c.consentEmail ? "accepté" : "non"}</b> · SMS : <b>{c.consentSms ? "accepté" : "non"}</b> ·
              WhatsApp : <b>{c.consentWhatsapp ? "accepté" : "non"}</b> · Mesure des ouvertures :{" "}
              <b data-consent-tracking>{c.consentEmailTracking ? "acceptée" : "non"}</b>
              {(["email", "sms", "whatsapp"] as const).map((ch) => {
                const pr = channelProof(c, ch);
                return pr.at ? (
                  <span key={ch} className="block text-xs text-muted" data-consent-proof={ch}>
                    {ch === "email" ? "E-mail" : ch === "sms" ? "SMS" : "WhatsApp"} : changé le {fmtDateTime(pr.at)}
                    {pr.source
                      ? ` · ${pr.source === "retrait" ? "retrait de l'accord" : consentSourceLabel(pr.source)}`
                      : ""}
                  </span>
                ) : null;
              })}
            </p>
            {canManage && (
              <PhoneFold label="Modifier les consentements">
                <ActionForm
                  // Après une fusion, les cases reprennent les accords enregistrés : une case périmée les retirerait au prochain enregistrement.
                  key={[
                    c.consentEmail,
                    c.consentEmailTracking,
                    c.consentSms,
                    c.consentWhatsapp,
                    c.consentSource,
                  ].join()}
                  action={consentAction}
                  hidden={{ id: c.id }}
                  submit="Enregistrer les consentements"
                  buttonClass={`${btn} w-full border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
                >
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      name="consentEmail"
                      value="1"
                      defaultChecked={c.consentEmail}
                      className="h-5 w-5"
                    />
                    Accepte les e-mails (offres, événements)
                  </label>
                  <label className="flex items-center gap-2 pl-7 text-sm">
                    <input
                      type="checkbox"
                      name="consentEmailTracking"
                      value="1"
                      defaultChecked={c.consentEmailTracking}
                      className="h-5 w-5"
                    />
                    Accepte qu&apos;on mesure l&apos;ouverture et les clics
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      name="consentSms"
                      value="1"
                      defaultChecked={c.consentSms}
                      className="h-5 w-5"
                    />
                    Accepte les SMS
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      name="consentWhatsapp"
                      value="1"
                      defaultChecked={c.consentWhatsapp}
                      className="h-5 w-5"
                    />
                    Accepte WhatsApp
                  </label>
                  <div>
                    <Label htmlFor="c-src">Comment l&apos;accord a été donné</Label>
                    <KeptSelect
                      id="c-src"
                      name="source"
                      defaultValue={
                        c.consentSource && CONSENT_SOURCES.some((x) => x.code === c.consentSource)
                          ? c.consentSource
                          : ""
                      }
                      className="h-11 w-full rounded-btn border border-border px-3 text-sm text-fg lg:h-10"
                    >
                      <option value="">—</option>
                      {CONSENT_SOURCES.map((x) => (
                        <option key={x.code} value={x.code}>
                          {x.label}
                        </option>
                      ))}
                    </KeptSelect>
                  </div>
                </ActionForm>
              </PhoneFold>
            )}
          </Card>
          {canManage && dups.length > 0 && (
            <Card data-duplicates>
              <h2 className="mb-1 text-lead font-semibold text-fg">Doublons possibles</h2>
              <p className="mb-3 text-xs text-muted">
                Même nom de famille. Si c&apos;est le même client, fusionnez : réservations, devis et demandes passent
                sur cette fiche, les champs vides sont complétés et les allergies conservées. Irréversible.
              </p>
              <ul className="space-y-3">
                {dups.map((d) => (
                  <li key={d.id} className="rounded-xl border border-border bg-surface-2/60 p-4">
                    <Link href={`/clients/${d.id}`} className="block py-1 text-sm font-medium hover:text-accent">
                      {[d.firstName, d.lastName].filter(Boolean).join(" ")}
                    </Link>
                    <p className="text-xs text-muted">
                      {[formatPhone(d.phone), d.email].filter(Boolean).join(" · ") || "Sans coordonnées"}
                    </p>
                    <ActionForm
                      action={mergeCustomerAction}
                      hidden={{ id: c.id, other: d.id }}
                      submit="Fusionner dans cette fiche"
                      buttonClass={`${btn} mt-2 w-full border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
                      confirm={`Fusionner la fiche « ${[d.firstName, d.lastName].filter(Boolean).join(" ")} » dans celle-ci ? Elle disparaîtra.`}
                    />
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {canManage && (
            <Card>
              <h2 className="mb-1 text-lead font-semibold text-fg">Effacer les données (RGPD)</h2>
              <PhoneFold label="Voir et effacer">
                <p className="mb-3 text-xs text-muted">
                  À la demande du client : nom, téléphone, e-mail, allergies, préférences et notes sont effacés de la
                  fiche, de ses réservations, des newsletters et des e-mails envoyés, et sa carte de fidélité est
                  désactivée. Les réservations restent dans les chiffres, sans nom ; un devis accepté est gardé 10 ans
                  (pièce comptable). Irréversible.
                </p>
                <ActionForm
                  action={anonymizeAction}
                  hidden={{ id: c.id }}
                  submit="Anonymiser la fiche"
                  buttonClass={`${btn} w-full border border-danger/50 bg-surface text-danger shadow-xs hover:bg-danger/8`}
                  confirm="Anonymiser définitivement cette fiche client ? Son nom, son téléphone, son e-mail et ses notes sont effacés, sans retour possible."
                >
                  <div>
                    <Label htmlFor="c-confirm" required>
                      Tapez ANONYMISER pour confirmer
                    </Label>
                    <Input id="c-confirm" name="confirm" required autoComplete="off" />
                  </div>
                </ActionForm>
              </PhoneFold>
            </Card>
          )}
          <p className="text-xs text-muted">Fiche créée le {fmtDateTime(c.createdAt)}.</p>
        </div>
      </div>
    </>
  );
}

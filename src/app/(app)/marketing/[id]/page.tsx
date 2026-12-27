import { RestaurantFiche } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import { versionCampagne } from "@/lib/marketing/version-vue";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { MAX_PER_CAMPAIGN, RESULT_DAYS, personalize, rate, segmentLabel, smsParts } from "@/lib/marketing/rules";
import { FigureCard } from "@/components/finance/figure";
import { CampaignError, campaignReturn, getCampaign } from "@/lib/services/marketing/marketing";
import { activeMailConfig } from "@/lib/services/core/mail";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, Input, Label, PageHeader } from "@/components/ui/primitives";
import {
  deleteCampaignAction,
  duplicateCampaignAction,
  resendCampaignAction,
  sendCampaignAction,
  testCampaignAction,
} from "../actions";
import { pluriel } from "@/lib/format/pluriel";
import { nombre } from "@/lib/format/nombre";
import { dateFr } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Campagne" };
const jourMois = dateFr({ day: "numeric", month: "long", timeZone: "UTC" });
const jour = (iso: string) => jourMois.format(new Date(`${iso}T12:00:00Z`));
const stamp = (d: Date) =>
  d.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const btn =
  "inline-flex h-11 items-center gap-1.5 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 lg:h-9";
const small =
  "h-11 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 lg:h-9";

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("marketing.view");
  const { id } = await params;
  const c = await getCampaign(s.ctx, id, todayParis()).catch((e) => {
    if (e instanceof CampaignError) notFound();
    throw e;
  });
  const manage = hasPermission(s.ctx, "marketing.manage");
  const draft = c.status === "brouillon";
  const mail = manage ? await activeMailConfig(s.ctx.organizationId) : null;
  const ret = await campaignReturn(s.ctx, c, todayParis());
  // Boîte refusée par Gmail ou déliée : la file attend, « Envoi en cours » n'était plus vrai (C04-279).
  const stopped = manage && !mail && !s.org.isDemo && !!c.delivery?.pending;
  const hid = { id: c.id };
  // Au-delà de la limite, le service refuse : pas de bouton qui échoue à coup sûr (C04-114).
  const tooMany = (c.audienceCount ?? 0) > MAX_PER_CAMPAIGN;
  return (
    <>
      <RestaurantFiche id={c.establishmentId} />
      <PageHeader
        eyebrow={`Marketing · Newsletter · ${c.establishment}`}
        title={c.title}
        meta={`${segmentLabel(c.segment)}${c.sentAt ? ` · envoyée le ${stamp(c.sentAt)}` : ""}`}
        actions={
          manage && draft ? (
            <Link href={`/marketing/${c.id}/modifier`} className={btn}>
              <Pencil className="h-4 w-4" aria-hidden />
              Modifier
            </Link>
          ) : undefined
        }
      />
      <div className="mb-4">
        <Badge tone={draft ? "neutral" : c.delivery?.pending ? "warning" : "success"}>
          {draft ? "Brouillon" : c.delivery?.pending ? (stopped ? "Envoi arrêté" : "Envoi en cours") : "Envoyée"}
        </Badge>
      </div>
      {c.delivery && c.delivery.pending + c.delivery.failed > 0 && (
        <div className="mb-4" data-delivery>
          <Alert
            tone={c.delivery.failed || stopped ? "warning" : "info"}
            title={[
              c.delivery.pending ? `${pluriel(c.delivery.pending, "e-mail")} encore à envoyer` : "",
              c.delivery.failed ? `${pluriel(c.delivery.failed, "e-mail non remis", "e-mails non remis")}` : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          >
            {stopped &&
              "La boîte Gmail d'envoi ne répond plus : reliez-la dans Réglages › Connexions dans les 7 jours après l'envoi, sinon ces e-mails ne partiront pas. "}
            {c.delivery.pending > 0 &&
              !stopped &&
              "Les e-mails partent par lots ; ceux que Gmail refuse sont réessayés. "}
            {c.delivery.failed > 0 &&
              "Le détail est dans « Derniers e-mails » (Réglages › Connexions › Boîte Gmail d'envoi)."}
            {manage && mail && c.delivery.resendable > 0 && !s.org.isDemo && (
              <ActionForm
                action={resendCampaignAction}
                hidden={hid}
                submit={`Renvoyer ${pluriel(c.delivery.resendable, "e-mail")}`}
                pending="Envoi…"
                confirm={`Renvoyer « ${c.subject} » à ${pluriel(c.delivery.resendable, "client")} qui ne l'${c.delivery.resendable > 1 ? "ont" : "a"} pas reçu ? Le texte ne change pas : vérifiez que ses dates sont encore à venir.`}
                className="mt-2 space-y-1"
                buttonClass={small}
              />
            )}
          </Alert>
        </div>
      )}
      {manage && c.away && (
        <div className="mb-4" data-campaign-closed>
          <Alert
            tone="warning"
            title={
              c.away.now
                ? `Le restaurant est fermé jusqu'au ${jour(c.away.to)}`
                : `Le restaurant ferme du ${jour(c.away.from)} au ${jour(c.away.to)}`
            }
          >
            Vos clients liront cette newsletter pendant la fermeture. Si elle les invite à venir, dites-leur la date de
            réouverture ou envoyez-la plus tard.
          </Alert>
        </div>
      )}
      {manage && c.bookingClosed && (
        <div className="mb-4" data-campaign-booking-closed>
          <Alert tone="warning" title="La réservation en ligne est fermée">
            Le lien « Réserver » de cette newsletter mène à une page fermée.{" "}
            <Link href={`/reservations-google?e=${c.establishmentId}`} className="underline">
              Rouvrez-la
            </Link>{" "}
            ou retirez le lien avant l&apos;envoi.
          </Alert>
        </div>
      )}
      <div className="grid items-start gap-6 xl:grid-cols-[1fr_380px]">
        <Card className="min-w-0">
          <h2 className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">
            Aperçu (pour une cliente prénommée Camille)
          </h2>
          <p className="mb-3 font-medium" data-preview-subject>
            {personalize(c.subject, "Camille", c.establishment)}
          </p>
          {/\{pr[ée]nom\}/i.test(c.subject) && (
            <p className="-mt-2 mb-3 text-xs text-muted" data-preview-sans-prenom>
              Objet reçu par un client sans prénom connu : « {personalize(c.subject, null, c.establishment)} »
            </p>
          )}
          <p className="whitespace-pre-line text-sm" data-preview>
            {c.preview}
          </p>
          {c.sms && (
            <div className="mt-4 border-t border-border pt-3" data-sms>
              <h2 className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">
                Version SMS ({[...personalize(c.sms, "Camille", c.establishment)].length} caractères,{" "}
                {smsParts(personalize(c.sms, "Camille", c.establishment))} SMS)
              </h2>
              <p className="whitespace-pre-line text-sm" data-sms-preview>
                {personalize(c.sms, "Camille", c.establishment)}
              </p>
              {manage && (
                <p className="mt-2 text-sm">
                  <span className="num font-semibold" data-sms-audience>
                    {c.smsAudienceCount}
                  </span>{" "}
                  {(c.smsAudienceCount ?? 0) >= 2 ? "clients" : "client"} d&apos;accord SMS avec un numéro de mobile
                  dans ce segment.{" "}
                  {c.smsAudienceCount ? (
                    <a href={`/marketing/${c.id}/sms`} className="text-accent hover:underline">
                      Exporter les numéros et messages (CSV)
                    </a>
                  ) : null}
                </p>
              )}
              <p className="mt-1 text-xs text-muted">
                ALTAIR n&apos;envoie aucun SMS : l&apos;export sert à votre outil d&apos;envoi. Il est tracé dans le
                journal.
              </p>
            </div>
          )}
        </Card>
        <div className="min-w-0 space-y-6">
          {ret && (
            <div>
              <FigureCard figure={ret} />
            </div>
          )}
          {c.results && (
            <Card className="min-w-0 space-y-2 text-sm" data-tracking-results>
              <h2 className="text-lead font-semibold text-fg">Ouvertures et clics</h2>
              {c.results.measured === 0 ? (
                <p className="text-muted" data-no-tracking>
                  Donnée manquante : aucun destinataire n&apos;avait accepté la mesure des ouvertures et des clics.
                </p>
              ) : (
                <>
                  <dl className="space-y-1">
                    <div className="flex justify-between gap-3">
                      <dt>Destinataires mesurés</dt>
                      <dd className="num">
                        {nombre(c.results.measured)} sur {nombre(c.recipientsCount)}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt>Ont ouvert</dt>
                      <dd className="num" data-opened>
                        {c.results.opened} ({rate(c.results.opened, c.results.measured)} %)
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt>Ont cliqué un lien</dt>
                      <dd className="num" data-clicked>
                        {c.results.clicked} ({rate(c.results.clicked, c.results.measured)} %)
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt>Ont réservé après un clic</dt>
                      <dd className="num" data-booked-after-click>
                        {c.results.bookedAfterClick}
                      </dd>
                    </div>
                  </dl>
                  <p className="text-xs text-muted">
                    Seulement chez les clients qui ont accepté la mesure. Les ouvertures sont approximatives : certaines
                    messageries ouvrent les images toutes seules, d&apos;autres les bloquent.
                  </p>
                </>
              )}
            </Card>
          )}
          {c.results && (
            <Card className="min-w-0 space-y-2 text-sm">
              <h2 className="text-lead font-semibold text-fg">Ce que l&apos;envoi a donné</h2>
              <dl className="space-y-1">
                <div className="flex justify-between gap-3">
                  <dt>Destinataires</dt>
                  <dd className="num">{nombre(c.recipientsCount)}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>Réservations des destinataires, hors annulées ({RESULT_DAYS} jours)</dt>
                  <dd className="num" data-result-bookings>
                    {c.results.bookings}
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>dont honorées</dt>
                  <dd className="num">{c.results.honored}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>Couverts réservés</dt>
                  <dd className="num">{c.results.covers}</dd>
                </div>
                {c.results.walkIns !== null && (
                  <div className="flex justify-between gap-3">
                    <dt>Clients revenus sans réserver (carte tamponnée)</dt>
                    <dd className="num" data-result-walkins>
                      {c.results.walkIns}
                    </dd>
                  </div>
                )}
                {c.results.groupRequests !== null && (
                  <div className="flex justify-between gap-3">
                    <dt>Demandes de groupe</dt>
                    <dd className="num" data-result-groups>
                      {c.results.groupRequests}
                    </dd>
                  </div>
                )}
                <div className="flex justify-between gap-3">
                  <dt>Désabonnements</dt>
                  <dd className="num">{c.results.unsubscribed}</dd>
                </div>
              </dl>
              <p className="text-xs text-muted">
                Ce que les destinataires ont fait après l&apos;envoi : un indice d&apos;efficacité, pas une preuve que
                l&apos;e-mail en est la cause. Le chiffre d&apos;affaires par client n&apos;est pas connu (la caisse ne
                relie pas les tickets aux clients).
              </p>
            </Card>
          )}
          {manage && draft && (
            <Card className="min-w-0 space-y-4">
              <h2 className="text-lead font-semibold text-fg">Envoi</h2>
              <p className="text-sm">
                <span className="num font-semibold" data-audience>
                  {nombre(c.audienceCount ?? 0)}
                </span>{" "}
                {(c.audienceCount ?? 0) >= 2 ? "clients" : "client"} d&apos;accord dans ce segment aujourd&apos;hui.
              </p>
              {!mail && (
                <Alert tone="warning" title="Boîte d'envoi non configurée">
                  Configurez-la dans Réglages › Connexions pour envoyer.
                </Alert>
              )}
              {s.org.isDemo && (
                <Alert tone="info" title="Organisation de démonstration : aucun e-mail n'est envoyé à des clients." />
              )}
              {tooMany && (
                <Alert
                  tone="warning"
                  title={`${MAX_PER_CAMPAIGN} destinataires au plus par campagne (limite de Gmail) : l'envoi est bloqué.`}
                >
                  <Link href={`/marketing/${c.id}/modifier`} className="underline">
                    Choisissez des destinataires plus précis
                  </Link>
                  .
                </Alert>
              )}
              <ActionForm
                action={testCampaignAction}
                hidden={hid}
                submit="M'envoyer un test"
                pending="Envoi…"
                buttonClass={small}
              >
                <Label htmlFor="t-to">Adresse de test</Label>
                <Input id="t-to" name="to" type="email" required defaultValue={s.user.email} />
              </ActionForm>
              {!c.audienceCount ? (
                <p className="text-sm text-muted" data-no-audience>
                  Personne à qui envoyer pour l&apos;instant :{" "}
                  <Link href={`/marketing/${c.id}/modifier`} className="text-accent underline underline-offset-2">
                    choisissez d&apos;autres destinataires
                  </Link>{" "}
                  ou recueillez l&apos;accord de vos clients.
                </p>
              ) : tooMany ? null : (
                <ActionForm
                  action={sendCampaignAction}
                  hidden={{ ...hid, vue: versionCampagne(c) }}
                  submit={`Envoyer à ${pluriel(c.audienceCount, "client")}`}
                  pending="Envoi…"
                  confirm={`Envoyer « ${c.subject} » à ${pluriel(c.audienceCount, "client")} ? L'envoi ne peut pas être annulé.`}
                  buttonClass="inline-flex h-11 w-full items-center justify-center rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-5 text-sm font-semibold text-white disabled:opacity-50"
                />
              )}
            </Card>
          )}
          {manage && (
            <div className="flex flex-wrap gap-2">
              <ActionForm
                action={duplicateCampaignAction}
                hidden={hid}
                submit="Dupliquer"
                pending="…"
                className="space-y-1"
                buttonClass={small}
              />
              {draft && (
                <ActionForm
                  action={deleteCampaignAction}
                  hidden={hid}
                  submit="Supprimer le brouillon"
                  pending="…"
                  className="space-y-1"
                  buttonClass={`${small} text-danger hover:border-danger`}
                  confirm="Supprimer ce brouillon ? Son texte est perdu. Rien n'a été envoyé aux clients."
                />
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

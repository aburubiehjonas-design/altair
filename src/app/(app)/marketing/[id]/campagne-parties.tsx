/** Parties de la page d'une newsletter : remise, aperçu, envoi et résultats. */
import Link from "next/link";
import { versionCampagne } from "@/lib/marketing/version-vue";
import { departNewsletter } from "@/lib/marketing/heures-envoi";
import { RESULT_DAYS, personalize, rate, smsParts } from "@/lib/marketing/rules";
import type { getCampaign } from "@/lib/services/marketing/marketing";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, Input, Label } from "@/components/ui/primitives";
import {
  deleteCampaignAction,
  duplicateCampaignAction,
  resendCampaignAction,
  sendCampaignAction,
  stopCampaignAction,
  suiteCampaignAction,
  testCampaignAction,
} from "../actions";
import { pluriel } from "@/lib/format/pluriel";
import { nombre } from "@/lib/format/nombre";
import { dateFr } from "@/lib/format/premier-du-mois";

type Campagne = Awaited<ReturnType<typeof getCampaign>>;
type Res = NonNullable<Campagne["results"]>;
const jourMois = dateFr({ day: "numeric", month: "long", timeZone: "UTC" });
const jour = (iso: string) => jourMois.format(new Date(`${iso}T12:00:00Z`));
const small =
  "h-11 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 lg:h-9";

/** E-mails encore à envoyer ou non remis. */
export function Remise({
  c,
  delivery,
  stopped,
  resend,
  manage,
}: {
  c: Campagne;
  delivery: NonNullable<Campagne["delivery"]>;
  stopped: boolean;
  resend: boolean;
  manage: boolean;
}) {
  return (
    <div className="mb-4" data-delivery>
      <Alert
        tone={delivery.failed || stopped ? "warning" : "info"}
        title={[
          delivery.pending ? `${pluriel(delivery.pending, "e-mail")} encore à envoyer` : "",
          delivery.failed ? `${pluriel(delivery.failed, "e-mail non remis", "e-mails non remis")}` : "",
        ]
          .filter(Boolean)
          .join(" · ")}
      >
        {stopped &&
          "La boîte Gmail d'envoi ne répond plus : reliez-la dans Réglages › Connexions. Après 2 jours d'attente, rien ne part plus tout seul : vous aurez 7 jours après l'envoi pour renvoyer ces e-mails ici. "}
        {delivery.pending > 0 &&
          !stopped &&
          (c.heldUntil
            ? "Validée la nuit : elle part à 9 h, pour ne réveiller personne. "
            : "Les e-mails partent par lots ; ceux que Gmail refuse sont réessayés. ")}
        {delivery.failed > 0 &&
          "Le détail est dans « Derniers e-mails » (Réglages › Connexions › Boîte Gmail d'envoi)."}
        {manage && delivery.pending > 0 && (
          <ActionForm
            action={stopCampaignAction}
            hidden={{ id: c.id }}
            submit="Arrêter l'envoi"
            pending="Arrêt…"
            confirm={`Arrêter « ${c.subject} » ? ${delivery.pending > 1 ? `Les ${nombre(delivery.pending)} clients qui ne l'ont pas encore reçue ne la recevront pas` : "Le client qui ne l'a pas encore reçue ne la recevra pas"}. Si personne ne l'a reçue, elle redevient un brouillon.`}
            className="mt-2 space-y-1"
            buttonClass={small}
          />
        )}
        {resend && delivery.resendable > 0 && (
          <ActionForm
            action={resendCampaignAction}
            hidden={{ id: c.id }}
            submit={`Renvoyer ${pluriel(delivery.resendable, "e-mail")}`}
            pending="Envoi…"
            confirm={`Renvoyer « ${c.subject} » à ${pluriel(delivery.resendable, "client")} qui ne l'${delivery.resendable > 1 ? "ont" : "a"} pas reçu ? Le texte ne change pas : vérifiez que ses dates sont encore à venir.`}
            className="mt-2 space-y-1"
            buttonClass={small}
          />
        )}
      </Alert>
    </div>
  );
}

/** Envoyée à une partie du groupe seulement : grande liste envoyée en plusieurs jours, ou envoi arrêté (C04-435). */
export function Suite({ c }: { c: Campagne }) {
  const n = c.restants;
  return (
    <div className="mb-4" data-suite>
      <Alert
        tone="info"
        title={`${pluriel(n, "client d'accord n'a pas reçu", "clients d'accord n'ont pas reçu")} cette newsletter`}
      >
        Le même texte est prêt pour {n > 1 ? "eux" : "lui"} seulement : vous le relisez, puis vous l&apos;envoyez.
        <ActionForm
          action={suiteCampaignAction}
          hidden={{ id: c.id }}
          submit={n > 1 ? `Écrire à ces ${nombre(n)} clients` : "Écrire à ce client"}
          pending="…"
          className="mt-2 space-y-1"
          buttonClass={small}
        />
      </Alert>
    </div>
  );
}

/** Brouillon : fermeture proche, ou réservation en ligne fermée. */
export function Fermetures({ c }: { c: Campagne }) {
  return (
    <>
      {c.away && (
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
      {c.bookingClosed && (
        <div className="mb-4" data-campaign-booking-closed>
          <Alert tone="warning" title="La réservation en ligne est fermée">
            Le lien «&nbsp;Réserver&nbsp;» de cette newsletter mène à une page fermée.{" "}
            <Link href={`/reservations-google?e=${c.establishmentId}`} className="underline">
              Rouvrez-la
            </Link>{" "}
            ou retirez le lien avant l&apos;envoi.
          </Alert>
        </div>
      )}
    </>
  );
}

export function Apercu({ c, manage }: { c: Campagne; manage: boolean }) {
  return (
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
      {c.sms && <VersionSms c={c} sms={c.sms} manage={manage} />}
    </Card>
  );
}

function VersionSms({ c, sms, manage }: { c: Campagne; sms: string; manage: boolean }) {
  return (
    <div className="mt-4 border-t border-border pt-3" data-sms>
      <h2 className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">
        Version SMS ({[...personalize(sms, "Camille", c.establishment)].length} caractères,{" "}
        {smsParts(personalize(sms, "Camille", c.establishment))} SMS)
      </h2>
      <p className="whitespace-pre-line text-sm" data-sms-preview>
        {personalize(sms, "Camille", c.establishment)}
      </p>
      {manage && (
        <p className="mt-2 text-sm">
          <span className="num font-semibold" data-sms-audience>
            {c.smsAudienceCount}
          </span>{" "}
          {(c.smsAudienceCount ?? 0) >= 2 ? "clients" : "client"} d&apos;accord SMS avec un numéro de mobile dans ce
          segment.{" "}
          {c.smsAudienceCount ? (
            <a href={`/marketing/${c.id}/sms`} className="text-accent hover:underline">
              Exporter les numéros et messages (CSV)
            </a>
          ) : null}
        </p>
      )}
      <p className="mt-1 text-xs text-muted">
        ALTAIR n&apos;envoie aucun SMS : l&apos;export sert à votre outil d&apos;envoi. Il est tracé dans le journal.
      </p>
    </div>
  );
}

export function OuverturesEtClics({ results, recipients }: { results: Res; recipients: number }) {
  return (
    <Card className="min-w-0 space-y-2 text-sm" data-tracking-results>
      <h2 className="text-lead font-semibold text-fg">Ouvertures et clics</h2>
      {results.measured === 0 ? (
        <p className="text-muted" data-no-tracking>
          Donnée manquante : aucun destinataire n&apos;avait accepté la mesure des ouvertures et des clics.
        </p>
      ) : (
        <>
          <dl className="space-y-1">
            <div className="flex justify-between gap-3">
              <dt>Destinataires mesurés</dt>
              <dd className="num">
                {nombre(results.measured)} sur {nombre(recipients)}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt>Ont ouvert</dt>
              <dd className="num" data-opened>
                {results.opened} ({rate(results.opened, results.measured)} %)
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt>Ont cliqué un lien</dt>
              <dd className="num" data-clicked>
                {results.clicked} ({rate(results.clicked, results.measured)} %)
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt>Ont réservé après un clic</dt>
              <dd className="num" data-booked-after-click>
                {results.bookedAfterClick}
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
  );
}

export function Resultats({ results, recipients }: { results: Res; recipients: number }) {
  return (
    <Card className="min-w-0 space-y-2 text-sm">
      <h2 className="text-lead font-semibold text-fg">Ce que l&apos;envoi a donné</h2>
      <dl className="space-y-1">
        <div className="flex justify-between gap-3">
          <dt>Destinataires</dt>
          <dd className="num">{nombre(recipients)}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt>Réservations des destinataires, hors annulées ({RESULT_DAYS} jours)</dt>
          <dd className="num" data-result-bookings>
            {results.bookings}
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt>dont honorées</dt>
          <dd className="num">{results.honored}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt>Couverts réservés</dt>
          <dd className="num">{results.covers}</dd>
        </div>
        {results.walkIns !== null && (
          <div className="flex justify-between gap-3">
            <dt>Clients revenus sans réserver (carte tamponnée)</dt>
            <dd className="num" data-result-walkins>
              {results.walkIns}
            </dd>
          </div>
        )}
        {results.groupRequests !== null && (
          <div className="flex justify-between gap-3">
            <dt>Demandes de groupe</dt>
            <dd className="num" data-result-groups>
              {results.groupRequests}
            </dd>
          </div>
        )}
        <div className="flex justify-between gap-3">
          <dt>Désabonnements</dt>
          <dd className="num">{results.unsubscribed}</dd>
        </div>
      </dl>
      <p className="text-xs text-muted">
        Ce que les destinataires ont fait après l&apos;envoi : un indice d&apos;efficacité, pas une preuve que
        l&apos;e-mail en est la cause. Le chiffre d&apos;affaires par client n&apos;est pas connu (la caisse ne relie
        pas les tickets aux clients).
      </p>
    </Card>
  );
}

export function Envoi({ c, mail, isDemo, email }: { c: Campagne; mail: boolean; isDemo: boolean; email: string }) {
  const hid = { id: c.id };
  // Limite du jour atteinte, boîte non reliée ou démonstration : pas de bouton qui échoue à coup sûr (C04-114, C12-307).
  const tous = c.audienceCount ?? 0;
  const n = Math.min(tous, c.possibles ?? 0);
  const partie = n < tous;
  return (
    <Card className="min-w-0 space-y-4">
      <h2 className="text-lead font-semibold text-fg">Envoi</h2>
      <p className="text-sm">
        <span className="num font-semibold" data-audience>
          {nombre(c.audienceCount ?? 0)}
        </span>{" "}
        {(c.audienceCount ?? 0) >= 2 ? "clients" : "client"} d&apos;accord dans ce segment aujourd&apos;hui.
      </p>
      {!!c.refusedCount && (
        <p className="text-sm text-muted" data-refused>
          {pluriel(c.refusedCount, "adresse refusée", "adresses refusées")} par Gmail et hors de cet envoi : à corriger
          sur la fiche du client.
        </p>
      )}
      {!mail && (
        <Alert tone="warning" title="Boîte d'envoi non configurée">
          <Link href={`/administration/connexions?e=${c.establishmentId}`} className="underline">
            Reliez-la dans Réglages › Connexions
          </Link>{" "}
          pour envoyer un test ou la newsletter.
        </Alert>
      )}
      {isDemo && <Alert tone="info" title="Organisation de démonstration : aucun e-mail n'est envoyé à des clients." />}
      {mail && !isDemo && partie && (
        <div data-limite-jour>
          {n > 0 ? (
            <Alert tone="info" title={`Gmail laisse encore partir ${pluriel(n, "e-mail")} aujourd'hui`}>
              Les autres clients la recevront demain : un brouillon sera prêt pour eux, sans récrire à ceux qui
              l&apos;ont déjà reçue.
            </Alert>
          ) : (
            <Alert tone="warning" title="Gmail ne laisse plus rien partir aujourd'hui">
              Votre boîte a déjà envoyé beaucoup d&apos;e-mails en 24 h. Votre brouillon est gardé : envoyez-le demain.
            </Alert>
          )}
        </div>
      )}
      {mail && (
        <ActionForm
          action={testCampaignAction}
          hidden={hid}
          submit="M'envoyer un test"
          pending="Envoi…"
          buttonClass={small}
        >
          <Label htmlFor="t-to">Adresse de test</Label>
          <Input id="t-to" name="to" type="email" required defaultValue={email} />
        </ActionForm>
      )}
      {!c.audienceCount ? (
        <p className="text-sm text-muted" data-no-audience>
          Personne à qui envoyer pour l&apos;instant :{" "}
          <Link href={`/marketing/${c.id}/modifier`} className="text-accent underline underline-offset-2">
            choisissez d&apos;autres destinataires
          </Link>{" "}
          ou recueillez l&apos;accord de vos clients.
        </p>
      ) : !n || !mail || isDemo ? null : (
        <ActionForm
          action={sendCampaignAction}
          hidden={{ ...hid, vue: versionCampagne(c), ...(partie ? { premiers: String(n) } : {}) }}
          submit={
            partie ? `Envoyer à ${pluriel(n, "client")} sur ${nombre(tous)}` : `Envoyer à ${pluriel(n, "client")}`
          }
          pending="Envoi…"
          confirm={`Envoyer « ${c.subject} » à ${pluriel(n, "client")} ? ${departNewsletter(new Date()) ? "Elle partira à 9 h. " : ""}Un e-mail parti ne se reprend pas ; « Arrêter l'envoi » retient ceux qui attendent encore.`}
          buttonClass="inline-flex h-11 w-full items-center justify-center rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-5 text-sm font-semibold text-white disabled:opacity-50"
        />
      )}
    </Card>
  );
}

export function AutresGestes({ id, draft }: { id: string; draft: boolean }) {
  const hid = { id };
  return (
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
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { googleOAuthConfig } from "@/lib/services/account/google-account";
import { getGoogleStatus, listGoogleLocations } from "@/lib/services/marketing/google-business";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, PageHeader, Select } from "@/components/ui/primitives";
import { setLocationAction, syncNowAction } from "../google-actions";
import { GoogleConnectTutorial } from "@/components/google/google-connect-tutorial";
import { GoogleError } from "@/lib/google/business";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Connexion Google" };
export const dynamic = "force-dynamic";
const btn =
  "inline-flex h-11 items-center justify-center rounded-btn border border-border px-3 text-sm font-semibold bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 lg:h-9";
const stamp = (d: Date | string) =>
  new Date(d).toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

export default async function GooglePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const flash = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string).slice(0, 300) : null);
  const s = await requirePage("reviews.view");
  const st = await getGoogleStatus(s.ctx);
  // Connexion directe (v0.280) : retour sur cette page, sans passer par la page « Comptes à relier » (masquée).
  const connectHref = "/connect/oauth/google?retour=/reputation/google";
  // Relier le compte Google : bouton unique « Se connecter avec Google » (Comptes à relier, ADR-142). Ici : fiche par établissement.
  const canConnect = hasPermission(s.ctx.role, "connect.manage");
  const canSync = hasPermission(s.ctx.role, "reviews.manage");
  let locations: Awaited<ReturnType<typeof listGoogleLocations>> = [];
  let locError: string | null = null;
  // Compte relié mais Google n'a pas encore ouvert les API Business Profile au projet d'ALTAIR (quota 0 ou API non activées).
  let apiPending = false;
  if (st.connected && canConnect) {
    try {
      locations = await listGoogleLocations(s.ctx);
    } catch (e) {
      locError = e instanceof Error ? e.message : "Liste des établissements Google indisponible.";
      apiPending = (e instanceof GoogleError && e.detail === "quota") || /quota 0/.test(locError);
    }
  }
  const gcfg = googleOAuthConfig();
  const redirectUri = gcfg.ok
    ? gcfg.redirectUri
    : `${process.env.APP_URL?.replace(/\/$/, "") ?? "https://<votre-domaine>"}/connect/oauth/google/retour`;
  return (
    <>
      <PageHeader
        eyebrow="Marketing · Google"
        title="Connexion Google"
        description="Avis Google lus automatiquement (chaque minute) et, si vous l'activez, réponses publiées automatiquement selon la note."
      />
      {flash("relie") && (
        <div className="mb-4">
          <Alert tone="success" title={flash("relie")!} />
        </div>
      )}
      {flash("erreur") && (
        <div className="mb-4">
          <Alert tone="danger" title={flash("erreur")!} />
        </div>
      )}

      {st.isDemo ? (
        <Card>
          <Alert tone="demo" title="Organisation de démonstration : aucune connexion à Google.">
            Rien n&apos;est lu ni publié sur Google depuis une organisation de démonstration.
          </Alert>
        </Card>
      ) : !st.configured ? (
        <div className="space-y-6">
          <GoogleConnectTutorial available={false} canConnect={canConnect} connectHref={connectHref} step="account" />
          {s.user.platformAdmin && (
            <Card data-google-state="pending">
              <div className="mb-3 flex items-center gap-2">
                <Badge tone="warning">En attente d&apos;accès Google</Badge>
              </div>
              <p className="mb-3 text-sm">
                ALTAIR est prêt à lire vos avis Google et à publier les réponses, mais Google doit d&apos;abord ouvrir
                l&apos;accès. Trois étapes, à faire par le porteur du projet :
              </p>
              <ol className="list-decimal space-y-2 pl-5 text-sm">
                <li>
                  Créer un projet sur Google Cloud (console.cloud.google.com) et noter son{" "}
                  <strong>numéro de projet</strong>.
                </li>
                <li>
                  Demander l&apos;accès aux API Business Profile avec le formulaire « Application for Basic API Access »
                  (fiche Google vérifiée et active depuis plus de 60 jours, site web renseigné sur la fiche). Tant que
                  Google n&apos;a pas répondu, le quota est de 0 ; il passe à 300 requêtes par minute une fois
                  l&apos;accès accordé.
                </li>
                <li>
                  Activer les API (My Business Account Management, Business Information, Google My Business) dans
                  l&apos;application Google d&apos;ALTAIR (la même que pour « Se connecter avec Google », URI de
                  redirection{" "}
                  <code className="break-all rounded-md bg-surface-2 px-1.5 py-0.5 text-meta">{redirectUri}</code>) et
                  renseigner ses identifiants sur le serveur (docs/exploitation/DEPLOYMENT.md : GOOGLE_OAUTH_CLIENT_ID,
                  GOOGLE_OAUTH_CLIENT_SECRET).
                </li>
              </ol>
              <p className="mt-3 text-xs text-muted">
                Visible par l&apos;administration ALTAIR seulement. En attendant : saisissez ou importez vos avis dans{" "}
                <Link href="/reputation" className="text-accent underline">
                  Avis
                </Link>
                , les réponses se préparent selon vos{" "}
                <Link href="/reputation/reponses" className="text-accent underline">
                  règles
                </Link>{" "}
                et se copient sur Google.
              </p>
            </Card>
          )}
        </div>
      ) : !st.hasToken ? (
        <div data-google-state="ready">
          <GoogleConnectTutorial available canConnect={canConnect} connectHref={connectHref} step="account" />
        </div>
      ) : (
        <div className="space-y-6" data-google-state={st.connected ? "connected" : "error"}>
          {apiPending && (
            <Card data-google-state="api-pending">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <Badge tone="success">Compte Google relié</Badge>
                <Badge tone="warning">Accès Google en attente</Badge>
              </div>
              <p className="text-sm">
                Votre compte Google est bien relié et vous gérez votre fiche. Il manque une seule chose, côté ALTAIR :
                Google doit autoriser l&apos;application ALTAIR à lire et gérer les fiches (avis, réponses, actualités).
                Tant que ce n&apos;est pas fait, la liste de vos fiches reste vide et rien n&apos;est lu ni publié.{" "}
                <strong>Vous n&apos;avez rien à faire</strong> : vos avis peuvent être saisis ou importés dans{" "}
                <Link href="/reputation" className="text-accent underline">
                  Avis
                </Link>{" "}
                en attendant.
              </p>
              {s.user.platformAdmin && (
                <div className="mt-4 rounded-xl border border-border bg-surface-2 p-4 text-sm" data-google-api-request>
                  <p className="mb-2 font-semibold">
                    Pour l&apos;administration ALTAIR : demander l&apos;accès aux API Business Profile (une seule fois,
                    gratuit)
                  </p>
                  <ol className="list-decimal space-y-2 pl-5">
                    <li>
                      Dans la console Google Cloud (console.cloud.google.com), ouvrez le projet de l&apos;application «
                      Se connecter avec Google » d&apos;ALTAIR et notez son <strong>numéro de projet</strong> (carte «
                      Informations sur le projet » du tableau de bord).
                    </li>
                    <li>
                      Ouvrez le formulaire Google{" "}
                      <a
                        href="https://support.google.com/business/contact/api_default"
                        target="_blank"
                        rel="noreferrer"
                        className="text-accent underline"
                      >
                        support.google.com/business/contact/api_default
                      </a>{" "}
                      et choisissez « Application for Basic API Access ».
                    </li>
                    <li>
                      Remplissez-le avec l&apos;adresse e-mail propriétaire ou gérante de la fiche (celle du
                      restaurant), le numéro de projet et une description claire : « ALTAIR, logiciel de gestion de mon
                      restaurant : lecture des avis, réponses aux avis et publications sur ma fiche ». Conditions de
                      Google : fiche vérifiée et active depuis plus de 60 jours, site web renseigné sur la fiche.
                    </li>
                    <li>
                      Attendez l&apos;e-mail de Google (quelques jours, sans délai garanti). Pour vérifier : console
                      Google Cloud › API et services › « My Business Account Management API » › Quotas.{" "}
                      <strong>0</strong> requête par minute = pas encore accordé ; <strong>300</strong> = accordé.
                    </li>
                    <li>
                      Une fois accordé, activez dans ce même projet : My Business Account Management API, My Business
                      Business Information API et Google My Business API. Revenez ici : vos fiches apparaissent dans la
                      liste.
                    </li>
                  </ol>
                  <p className="mt-2 text-xs text-muted">
                    Visible par l&apos;administration ALTAIR seulement. Source : documentation Google Business Profile
                    APIs, « Prerequisites » (vérifiée le 08/12/2026).
                  </p>
                </div>
              )}
            </Card>
          )}
          {st.connected && !apiPending && st.establishments.some((e) => !e.location) && (
            <GoogleConnectTutorial available canConnect={canConnect} connectHref={connectHref} step="location" />
          )}
          <Card>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {st.connected ? <Badge tone="success">Connecté</Badge> : <Badge tone="danger">En erreur</Badge>}
              {st.account && <span className="text-sm">{st.account}</span>}
              {st.connectedBy && st.connectedAt && (
                <span className="text-xs text-muted">
                  Relié par {st.connectedBy} le {stamp(st.connectedAt)}
                </span>
              )}
            </div>
            {st.lastError && <Alert tone="danger" title={st.lastError} />}
            {!st.businessScope && (
              <Alert
                tone="warning"
                title="Le compte Google relié n'a pas accordé la gestion des fiches d'établissement : reliez-le à nouveau en acceptant ce droit sur l'écran de Google."
              />
            )}
            {st.emergencyStop && (
              <div className="mt-3">
                <Alert tone="warning" title="Arrêt d'urgence des automatisations actif : aucune réponse n'est publiée.">
                  Reprise depuis{" "}
                  <Link href="/automatisations" className="underline">
                    Automatisations
                  </Link>
                  .
                </Alert>
              </div>
            )}
            {canConnect && (
              <p className="mt-3 text-sm">
                {!st.connected && (
                  <>
                    <a href={connectHref} className="text-accent underline">
                      Relier à nouveau le compte Google
                    </a>{" "}
                    ·{" "}
                  </>
                )}
                <Link href={st.manageHref} className="text-accent underline">
                  Gérer ou déconnecter le compte Google
                </Link>
              </p>
            )}
            <p className="mt-2 text-xs text-muted">
              Déconnecter le compte Google (réservé à une personne ayant accès à tous les établissements) annule les
              réponses prévues, désactive la publication automatique et retire d&apos;ALTAIR les avis lus chez Google ;
              les avis saisis ou importés à la main restent. Rien n&apos;est supprimé sur Google.
            </p>
          </Card>
          <Card>
            <CardTitle hint="Chaque établissement ALTAIR suit une fiche Google. Changer de fiche retire les avis lus de l'ancienne.">
              Établissements
            </CardTitle>
            {locError && !apiPending && (
              <div className="mb-3">
                <Alert tone="danger" title={locError} />
              </div>
            )}
            <ul className="space-y-5">
              {st.establishments.map((e) => (
                <li key={e.id} className="space-y-2" data-establishment={e.name}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{e.name}</span>
                    {e.location ? (
                      <Badge tone="success">{e.title ?? "Fiche Google reliée"}</Badge>
                    ) : apiPending ? (
                      <Badge tone="warning">Fiche à choisir dès que Google ouvre l&apos;accès</Badge>
                    ) : (
                      <Badge tone="neutral">Aucune fiche Google</Badge>
                    )}
                  </div>
                  {e.location && (
                    <p className="text-xs text-muted">
                      {e.lastSyncAt ? `Dernière lecture : ${stamp(e.lastSyncAt)}` : "Jamais lu"}
                      {e.lastSync
                        ? ` · ${pluriel(e.lastSync.added, "ajouté")}, ${e.lastSync.updated} mis à jour, ${pluriel(e.lastSync.linked, "rattaché")}${e.lastSync.truncated ? " · anciens avis en cours d'import (1 000 de plus à chaque lecture, chaque minute)" : ""}`
                        : ""}
                    </p>
                  )}
                  {e.lastError && <Alert tone="danger" title={e.lastError} />}
                  {!e.lastError && e.backfillError && (
                    <Alert tone="warning" title={`Import des anciens avis interrompu : ${e.backfillError}`} />
                  )}
                  <div className="flex flex-wrap items-end gap-3">
                    {canConnect && st.connected && !locError && (
                      <ActionForm
                        action={setLocationAction}
                        hidden={{ establishmentId: e.id }}
                        submit="Enregistrer"
                        buttonClass={btn}
                        className="flex flex-wrap items-end gap-2 space-y-0"
                      >
                        <div>
                          <label htmlFor={`loc-${e.id}`} className="mb-1 block text-xs text-muted">
                            Fiche Google
                          </label>
                          <Select
                            key={e.location ?? "aucune"}
                            id={`loc-${e.id}`}
                            name="location"
                            defaultValue={e.location ?? ""}
                          >
                            {[
                              <option key="" value="">
                                Aucune
                              </option>,
                              ...locations.map((l) => (
                                <option key={l.locationName} value={l.locationName}>
                                  {l.title}
                                  {l.address ? ` (${l.address})` : ""}
                                </option>
                              )),
                            ]}
                          </Select>
                        </div>
                      </ActionForm>
                    )}
                    {canSync && st.connected && e.location && (
                      <ActionForm
                        action={syncNowAction}
                        hidden={{ establishmentId: e.id }}
                        submit="Synchroniser maintenant"
                        pending="Lecture…"
                        buttonClass={btn}
                      />
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-xs text-muted">
              Publication automatique des réponses : à régler par établissement dans{" "}
              <Link href="/reputation/reponses" className="text-accent underline">
                Règles de réponse
              </Link>{" "}
              (désactivée par défaut).
            </p>
          </Card>
        </div>
      )}
    </>
  );
}

import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin, listPlatformMailboxes, platformMailState } from "@/lib/services/platform/platform";
import { getPlatformSettings } from "@/lib/services/platform/platform-settings";
import { overall, systemChecks, type Check, type CheckStatus } from "@/lib/services/platform/supervision";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Label, Select } from "@/components/ui/primitives";
import { LAUNCH_MONTHS, LAUNCH_PLACES, TRIAL_MONTHS, placesLeft } from "@/lib/billing/pricing";
import { paymentReady } from "@/lib/billing/stripe-client";
import { countRealAccounts } from "@/lib/services/billing/offer";
import { membersWithoutOffer } from "@/lib/services/billing/billing-run";
import { stripeReadiness } from "@/lib/services/billing/readiness";
import { pluriel } from "@/lib/format/pluriel";
import { openOfferAction, setPlatformMailAction, setSignupOpenAction } from "../actions";
import { dateTimeFr as dateTime } from "../tabs";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR · Site");
export const dynamic = "force-dynamic";

const CHECK_TONE: Record<CheckStatus, "success" | "warning" | "danger" | "neutral"> = {
  ok: "success",
  attention: "warning",
  panne: "danger",
  inconnu: "neutral",
};
const DOT: Record<CheckStatus, string> = {
  ok: "bg-success",
  attention: "bg-warning",
  panne: "bg-danger",
  inconnu: "bg-border-strong",
};
const RANK: Record<CheckStatus, number> = { panne: 0, attention: 1, inconnu: 2, ok: 3 };
const CHECK_LABEL: Record<CheckStatus, string> = {
  ok: "OK",
  attention: "À surveiller",
  panne: "En panne",
  inconnu: "Non mesuré",
};

/** Contrôles du plus grave au plus simple (ordre d'origine gardé à gravité égale). */
function CheckList({ checks }: { checks: readonly Check[] }) {
  return (
    <ul className="divide-y divide-border">
      {[...checks]
        .sort((x, y) => RANK[x.status] - RANK[y.status])
        .map((c) => (
          <li key={c.code} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
            <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${DOT[c.status]}`} aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="text-sm font-medium text-fg">{c.label}</span>
                <Badge tone={CHECK_TONE[c.status]}>{CHECK_LABEL[c.status]}</Badge>
              </span>
              <span className="block break-words text-xs text-muted">{c.detail}</span>
            </span>
          </li>
        ))}
    </ul>
  );
}

/** Compte Stripe relu en direct : affiché à part, pour ne pas retarder la page si Stripe tarde. */
async function StripeChecks({ adminUserId }: { adminUserId: string }) {
  const checks = await stripeReadiness(adminUserId);
  return checks.length ? (
    <div className="mb-3" data-stripe-pret={overall(checks)}>
      <CheckList checks={checks} />
    </div>
  ) : null;
}

/** Réglages du site : supervision, inscriptions, boîte d'envoi (administrateur ALTAIR seulement, relu en base). */
export default async function PlatformSitePage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const [settings, boxes, mail, checks, accounts, waiting] = await Promise.all([
    getPlatformSettings(),
    listPlatformMailboxes(s.user.id),
    platformMailState(s.user.id),
    systemChecks(s.user.id),
    countRealAccounts(),
    membersWithoutOffer(s.user.id),
  ]);
  const health = overall(checks);
  const selectable = boxes.filter((b) => b.active);
  return (
    <>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Card data-supervision>
          <CardTitle
            hint="Contrôles techniques d'ALTAIR, relus à chaque affichage."
            action={<Badge tone={CHECK_TONE[health]}>{CHECK_LABEL[health]}</Badge>}
          >
            Santé du site
          </CardTitle>
          <CheckList checks={checks} />
        </Card>
        <div className="grid gap-6">
          <Card>
            <CardTitle
              hint={settings.updatedAt ? `Dernière modification : ${dateTime(settings.updatedAt)}` : undefined}
              action={
                settings.signupOpen ? <Badge tone="success">Ouvertes</Badge> : <Badge tone="warning">Fermées</Badge>
              }
            >
              Inscriptions
            </CardTitle>
            <p className="mb-3 text-sm text-muted">
              {settings.signupOpen
                ? "De nouveaux restaurants peuvent créer leur compte."
                : "La page d'inscription l'indique aux visiteurs."}
            </p>
            {settings.signupOpen && !mail.usable && (
              <p className="mb-3 text-sm text-warning">
                Aucune boîte d&apos;envoi utilisable : inscription indisponible.
              </p>
            )}
            <ActionForm
              action={setSignupOpenAction}
              hidden={{ open: settings.signupOpen ? "0" : "1" }}
              submit={settings.signupOpen ? "Fermer les inscriptions" : "Ouvrir les inscriptions"}
              pending="Enregistrement…"
              confirm={
                settings.signupOpen
                  ? "Fermer les inscriptions de nouveaux restaurants ?"
                  : "Ouvrir les inscriptions à tous les restaurants ?"
              }
            />
          </Card>
          <Card data-offre-payante>
            <CardTitle
              hint={`${pluriel(accounts, "compte")} aujourd'hui. Le site affiche ce nombre de places, jamais un autre.`}
              action={
                <Badge tone="accent">
                  {placesLeft(accounts)} place{placesLeft(accounts) > 1 ? "s" : ""} sur {LAUNCH_PLACES}
                </Badge>
              }
            >
              Offre payante
            </CardTitle>
            <p className="mb-3 text-sm text-muted">
              {paymentReady()
                ? "Paiement ouvert : un compte sans abonnement à la fin de sa période gratuite perd l'accès."
                : "Paiement pas encore branché (clés Stripe absentes du serveur) : personne n'est coupé et aucun rappel ne part."}
            </p>
            <Suspense fallback={<p className="mb-3 text-sm text-muted">Vérification du compte Stripe…</p>}>
              <StripeChecks adminUserId={s.user.id} />
            </Suspense>
            {waiting.length > 0 ? (
              <>
                <p className="mb-3 text-sm">
                  {pluriel(waiting.length, "membre")} déjà inscrit{waiting.length > 1 ? "s" : ""} avant l&apos;offre :{" "}
                  {waiting.map((w) => w.name).join(", ")}.
                </p>
                <ActionForm
                  action={openOfferAction}
                  submit="Leur donner l'offre de lancement"
                  pending="Enregistrement…"
                  confirm={`Donner ${LAUNCH_MONTHS} mois gratuits à partir d'aujourd'hui à ${pluriel(waiting.length, "membre")} et leur envoyer un e-mail d'information ?`}
                />
              </>
            ) : (
              <p className="text-sm text-muted">
                Tous les membres ont leur offre. Après les {LAUNCH_PLACES} premiers, un nouveau membre a {TRIAL_MONTHS}{" "}
                mois d&apos;essai.
              </p>
            )}
          </Card>
          <Card>
            <CardTitle hint="E-mails envoyés par ALTAIR (mot de passe oublié…).">Boîte d&apos;envoi</CardTitle>
            <div className="mb-3">
              {mail.usable && mail.isTest ? (
                <Alert tone="success" title={`${mail.address ?? "Boîte"} · ${mail.name ?? ""}`} />
              ) : mail.usable ? (
                <Alert tone="warning" title={`${mail.name ?? "Boîte choisie"} : pas une organisation de test`} />
              ) : (
                <Alert tone="danger" title="Aucune boîte utilisable">
                  Connectez le Gmail de votre société de test (Équipe › E-mails et signature), puis choisissez-la ici.
                </Alert>
              )}
            </div>
            {boxes.length === 0 ? (
              <p className="text-sm text-muted">Aucune organisation de test.</p>
            ) : (
              <>
                <ul className="mb-3 divide-y divide-border text-sm">
                  {boxes.map((b) => (
                    <li key={b.organizationId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <span>
                        <span className="font-medium">{b.name}</span> ·{" "}
                        <span className="text-muted">{b.address || "Aucune adresse Gmail enregistrée"}</span>
                      </span>
                      <span className="flex items-center gap-2">
                        {mail.organizationId === b.organizationId && <Badge tone="info">Choisie</Badge>}
                        {b.active ? (
                          <Badge tone="success">Connectée</Badge>
                        ) : (
                          <Badge tone="warning">Non connectée</Badge>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
                <ActionForm
                  action={setPlatformMailAction}
                  submit="Enregistrer"
                  pending="Enregistrement…"
                  confirm="Changer la boîte d'envoi ?"
                >
                  <Label htmlFor="pf-mail">Boîte</Label>
                  <Select
                    id="pf-mail"
                    name="organizationId"
                    defaultValue={
                      settings.mailOrganizationId &&
                      selectable.some((b) => b.organizationId === settings.mailOrganizationId)
                        ? settings.mailOrganizationId
                        : ""
                    }
                  >
                    <option value="">Aucune</option>
                    {selectable.map((b) => (
                      <option key={b.organizationId} value={b.organizationId}>
                        {b.name} · {b.address}
                      </option>
                    ))}
                  </Select>
                </ActionForm>
              </>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}

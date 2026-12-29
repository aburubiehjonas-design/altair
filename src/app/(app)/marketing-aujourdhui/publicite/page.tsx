import { deLieu } from "@/lib/format/lieu";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { lireMessage } from "@/lib/web/message-signe";
import { hasPermission } from "@/lib/auth/permissions";
import { formatEUR, Money } from "@/lib/finance/money";
import { todayParis } from "@/lib/web/scope";
import { adsOverview } from "@/lib/services/marketing/ads";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle, EmptyState, Input, PageHeader, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { chooseAdAccountAction, disconnectAdsAction, setAdBudgetAction } from "./actions";

export const metadata: Metadata = { title: "Publicité" };

const missing = <span className="text-sm font-normal text-muted">Donnée manquante</span>;
const eur = (v: string | null) => (v === null ? null : formatEUR(Money.of(v)));

/** Dépense du mois lue chez Meta. */
function DepenseMeta({ m, pct }: { m: Awaited<ReturnType<typeof adsOverview>>["meta"]; pct: string | null }) {
  return (
    <>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-muted">Dépensé ce mois</dt>
          <dd className="text-lg font-semibold" data-ads-spend>
            {m.spend ? (m.currency === "EUR" ? formatEUR(m.spend) : `${m.spend.toFixed()} ${m.currency}`) : missing}
          </dd>
        </div>
        <div>
          <dt className="text-muted">Budget prévu</dt>
          <dd className="text-lg font-semibold">
            {eur(m.budget) ?? <span className="text-sm font-normal text-muted">Non prévu</span>}
            {pct && <span className="ml-1 text-sm font-normal text-muted">({pct} % dépensés)</span>}
          </dd>
        </div>
        <div>
          <dt className="text-muted">Affichages</dt>
          <dd className="font-semibold tabular-nums">{m.spend ? m.impressions.toLocaleString("fr-FR") : missing}</dd>
        </div>
        <div>
          <dt className="text-muted">Clics</dt>
          <dd className="font-semibold tabular-nums">{m.spend ? m.clicks.toLocaleString("fr-FR") : missing}</dd>
        </div>
      </dl>
      <p className="mt-3 text-xs text-muted">
        Compte {m.accountName ?? "?"} ·{" "}
        {m.lastReadAt
          ? `lu le ${m.lastReadAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })}`
          : "pas encore lu"}
        {m.currency && m.currency !== "EUR" ? " · devise autre que l'euro : pas de comparaison au budget" : ""}.
        Chiffres de Meta, la veille peut encore changer.
      </p>
    </>
  );
}

/**
 * Marketing › Aujourd'hui › Publicité (v0.639, audit Marketing lot 6) : dépenses LUES chez Meta (ads_read), budget
 * mensuel prévu, alertes à 80 % et 100 %. ALTAIR ne crée, ne modifie ni ne paie aucune publicité.
 */
export default async function AdsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const o = await adsOverview(s.ctx, est.id, todayParis());
  const m = o.meta;
  const manage = hasPermission(s.ctx, "marketing.manage");
  const connect = hasPermission(s.ctx, "connect.manage");
  const ok = lireMessage(s.user.id, sp.pub_relie),
    err = lireMessage(s.user.id, sp.pub_erreur);
  const pct =
    m.spend && m.budget && m.level
      ? m.spend.mul("100").div(m.budget).round().toFixed().replace(/\.00$/, "").replace(".", ",")
      : null;
  return (
    <>
      <PageHeader
        eyebrow={`Marketing · ${est.name}`}
        title="Publicité"
        description="Lecture seule : ALTAIR lit vos dépenses et vous prévient ; il ne crée, ne modifie ni ne paie aucune publicité."
        actions={
          scope.establishments.length > 1 ? (
            <EstablishmentPicker
              action="/marketing-aujourdhui/publicite"
              establishments={scope.establishments}
              selected={est.id}
            />
          ) : undefined
        }
      />
      {ok && (
        <div className="mb-4">
          <Alert tone="success" title={ok} />
        </div>
      )}
      {err && (
        <div className="mb-4">
          <Alert tone="danger" title={err} />
        </div>
      )}
      {m.level === "depasse" && (
        <div className="mb-4">
          <Alert tone="danger" title={m.reached ? "Budget Meta du mois atteint." : "Budget Meta du mois dépassé."} />
        </div>
      )}
      {m.level === "attention" && (
        <div className="mb-4">
          <Alert tone="warning" title="Au moins 80 % du budget Meta du mois déjà dépensés." />
        </div>
      )}

      {m.tokenSoon && m.state !== "erreur" && (
        <div className="mb-4" data-ads-token>
          <Alert tone="warning" title="L'accès à la publicité Meta expire bientôt : ALTAIR ne lira plus vos dépenses.">
            {connect
              ? "Appuyez sur «\u00a0Relier de nouveau\u00a0» ci-dessous."
              : "Demandez à la direction de relier de nouveau la publicité Meta."}
          </Alert>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Card data-ads-meta={m.state}>
          <CardTitle hint="ALTAIR a seulement le droit de lire chez Meta : dépenses et résultats, relus toutes les 6 heures.">
            Meta (Facebook et Instagram)
          </CardTitle>
          {m.state === "absent" && (
            <div className="mt-2 space-y-2 text-sm">
              <p className="text-muted">Non relié : aucune dépense lue.</p>
              {connect && (
                <a href={`/connect/oauth/meta?publicite=1&etablissement=${est.id}`} className={buttonClass("primary")}>
                  Relier la publicité Meta (lecture)
                </a>
              )}
            </div>
          )}
          {m.state === "choisir" && !connect && (
            <p className="mt-2 text-sm text-muted">
              Compte publicitaire à choisir : demandez à la personne qui gère les connexions.
            </p>
          )}
          {m.state === "choisir" && connect && (
            <div className="mt-2 space-y-2 text-sm">
              <p>Plusieurs comptes publicitaires : lequel est celui {deLieu(est.name)} ?</p>
              {m.accounts.map((a) => (
                <ActionForm
                  key={a.id}
                  action={chooseAdAccountAction}
                  hidden={{ establishmentId: est.id, accountId: a.id }}
                  submit={a.name}
                />
              ))}
            </div>
          )}
          {m.state === "choisir" && !connect && (
            <p className="mt-2 text-sm text-muted">
              Plusieurs comptes publicitaires : demandez à la direction de choisir celui {deLieu(est.name)}.
            </p>
          )}
          {m.state === "erreur" && <p className="mt-2 text-sm text-danger">{m.lastError ?? "Lecture en erreur."}</p>}
          {/* Panne passagère : les chiffres affichés datent de la lecture d'avant (C04-415). */}
          {m.state === "relie" && m.lastError && (
            <p className="mt-2 text-sm text-muted" data-ads-retry>
              Dernière lecture impossible : {m.lastError}
            </p>
          )}
          {(m.state === "relie" || m.state === "erreur") && <DepenseMeta m={m} pct={pct} />}
          {m.state !== "absent" && connect && (
            <div className="mt-3 flex flex-wrap gap-3">
              <a
                href={`/connect/oauth/meta?publicite=1&etablissement=${est.id}`}
                className="inline-flex min-h-11 items-center underline"
              >
                Relier de nouveau
              </a>
              <ActionForm
                action={disconnectAdsAction}
                hidden={{ establishmentId: est.id }}
                submit="Retirer l'accès"
                confirm="Retirer l'accès ? ALTAIR ne lira plus vos dépenses Meta. Celles déjà lues sont gardées et vous pourrez relier le compte de nouveau. L'autorisation reste notée chez Facebook, où vous pouvez aussi la retirer dans vos réglages."
              />
            </div>
          )}
        </Card>

        <Card data-ads-google="non_relie">
          <CardTitle>Google Ads</CardTitle>
          <p className="mt-2 text-sm text-muted">{o.google.reason}</p>
        </Card>
      </div>

      {manage && (
        <Card className="mt-4">
          <CardTitle hint="Pour comparer et prévenir à 80 % et 100 %. Vide = pas de budget. Ce montant n'est envoyé nulle part.">
            Budget mensuel prévu (Meta)
          </CardTitle>
          <ActionForm
            action={setAdBudgetAction}
            hidden={{ establishmentId: est.id, platform: "meta" }}
            submit="Enregistrer"
          >
            <div className="mt-2">
              <Input
                name="amount"
                inputMode="decimal"
                defaultValue={m.budget?.replace(".", ",") ?? ""}
                placeholder="ex. 150,00"
                aria-label="Budget mensuel prévu en euros"
                className="w-56"
              />
            </div>
          </ActionForm>
        </Card>
      )}
    </>
  );
}

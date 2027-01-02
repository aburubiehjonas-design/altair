import { insecables } from "@/lib/format/insecables";
import { notFound } from "next/navigation";
import { Download, ExternalLink } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { PhoneFold } from "@/components/ui/phone-fold";
import { Alert, Badge, Card, CardTitle, buttonClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { readPromotion } from "@/lib/services/platform/promotion";
import { setActionDoneAction } from "../actions";
import { CopyButton } from "@/components/ui/copy-button";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";
import { formatEuros } from "@/lib/site/format";
import {
  ADS_STEPS,
  CALLOUTS,
  CAMPAIGNS,
  DAILY_BUDGETS_CENTS,
  NEGATIVE_KEYWORDS,
  SITELINKS,
  monthlyCapCents,
  perCampaignCents,
} from "@/lib/platform/promotion-kit";

export const generateMetadata = platformMetadata("Administration ALTAIR · Google Ads");
export const dynamic = "force-dynamic";

const MATCH_LABEL = { Exact: "exact", Phrase: "expression" } as const;

/**
 * Faire connaître ALTAIR › Google Ads : campagnes complètes prêtes à importer le jour où le porteur décide de payer.
 * Rien n'est créé ni dépensé depuis ALTAIR : le porteur importe lui-même le fichier dans son compte Google Ads.
 */
export default async function NotorieteAdsPage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const { done } = await readPromotion();
  const stepsDone = ADS_STEPS.filter((a) => done[a.id]).length;
  const groups = CAMPAIGNS.reduce((n, c) => n + c.adGroups.length, 0);
  const keywords = CAMPAIGNS.reduce((n, c) => n + c.adGroups.reduce((m, g) => m + g.keywords.length, 0), 0);
  return (
    <div className="grid gap-6">
      <Alert tone="info" title="Rien n'est dépensé tant que vous n'activez pas les campagnes dans Google Ads">
        {insecables(
          "Les campagnes ci-dessous sont prêtes. Le jour où vous décidez de payer, vous choisissez un budget, téléchargez le fichier et l'importez dans Google Ads Editor. Elles y arrivent en pause : c'est vous qui les activez. Aucun nom de logiciel concurrent n'est utilisé.",
        )}
      </Alert>

      <div className="grid gap-6">
        <Card data-ads-budget>
          <CardTitle hint="Google peut dépenser jusqu'au double du budget certains jours, mais jamais plus de 30,4 fois le budget quotidien sur un mois.">
            Choisir un budget et télécharger
          </CardTitle>
          <p className="-mt-1 mb-3">
            <Badge tone="neutral" className="max-w-full whitespace-normal!">
              {CAMPAIGNS.length} campagnes · {groups} groupes · {keywords} mots-clés
            </Badge>
          </p>
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {DAILY_BUDGETS_CENTS.map((b) => (
              <li
                key={b}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3"
              >
                <span className="min-w-0 flex-1 basis-40">
                  <span className="block text-sm font-semibold text-fg">{formatEuros(b)} par jour en tout</span>
                  <span className="block text-xs text-muted">
                    {formatEuros(perCampaignCents(b))} par campagne · au plus{" "}
                    {formatEuros(monthlyCapCents(perCampaignCents(b)) * CAMPAIGNS.length)} par mois
                  </span>
                </span>
                <a
                  href={`/plateforme/notoriete/google-ads/fichier?budget=${b}`}
                  download
                  className={`${buttonClass("secondary", "sm")} h-11 shrink-0 lg:h-9`}
                  aria-label={`Fichier des campagnes à ${formatEuros(b)} par jour, à télécharger`}
                >
                  <Download className="h-4 w-4" aria-hidden />
                  Fichier
                </a>
              </li>
            ))}
          </ul>
        </Card>

        <Card data-ads-steps>
          <CardTitle
            hint="Dans l'ordre, le jour où vous lancez."
            action={
              <Badge tone={stepsDone === ADS_STEPS.length ? "success" : "neutral"}>
                {stepsDone} sur {ADS_STEPS.length} faites
              </Badge>
            }
          >
            Lancer les campagnes
          </CardTitle>
          <ol className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            {ADS_STEPS.map((st, i) => (
              <li key={st.title} className="flex gap-3">
                <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent">
                  {i + 1}
                </span>
                <div className="min-w-0">
                  <span className="block text-sm font-semibold text-fg">{st.title}</span>
                  <span className="block text-sm text-muted">{st.detail}</span>
                  {st.href && (
                    <a
                      href={st.href}
                      target="_blank"
                      rel="noopener"
                      className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-accent hover:underline lg:min-h-8"
                    >
                      Ouvrir <span className="sr-only">: {st.title}</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                    </a>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {done[st.id] && <Badge tone="success">Fait le {done[st.id]!.split("-").reverse().join("/")}</Badge>}
                    <ActionForm
                      buttonClass="inline-flex h-11 items-center rounded-lg border border-border px-3 text-sm font-medium text-fg hover:border-accent lg:h-9"
                      action={setActionDoneAction}
                      hidden={{ id: st.id, done: done[st.id] ? "0" : "1" }}
                      submit={done[st.id] ? "Remettre à faire" : "Marquer fait"}
                      quoi={st.title}
                      pending="Enregistrement…"
                    />
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </Card>
      </div>

      {CAMPAIGNS.map((c) => (
        <Card key={c.name} data-ads-campaign>
          <CardTitle hint={c.goal}>{c.name}</CardTitle>
          <div className={c.adGroups.length > 1 ? "grid gap-4 lg:grid-cols-2" : "grid"}>
            {c.adGroups.map((g) => (
              <section key={g.name} className="rounded-lg border border-border p-3 lg:only:col-span-2">
                <h3 className="text-sm font-semibold text-fg">{g.name}</h3>
                <p className="mt-0.5 break-all text-xs text-muted">{g.finalUrl}</p>
                <PhoneFold label="Mots-clés, titres, descriptions" className="max-sm:mt-3">
                  <div className={c.adGroups.length > 1 ? "" : "grid gap-x-8 lg:grid-cols-3"}>
                    <div>
                      <h4 className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted">Mots-clés</h4>
                      <ul className="mt-1 flex flex-wrap gap-1.5">
                        {g.keywords.map((k) => (
                          <li key={k.text} className="rounded-full bg-surface-2 px-2.5 py-1 text-xs text-fg">
                            {k.text} <span className="text-muted">· {MATCH_LABEL[k.match]}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h4 className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted">
                        Titres ({g.headlines.length})
                      </h4>
                      <ul className="mt-1 grid gap-1">
                        {g.headlines.map((h) => (
                          <li key={h} className="flex items-center justify-between gap-2 text-sm text-fg">
                            {h}
                            <span className="text-xs tabular-nums text-muted">{[...h].length}/30</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h4 className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted">Descriptions</h4>
                      <ul className="mt-1 grid gap-1.5">
                        {g.descriptions.map((d) => (
                          <li key={d} className="flex items-start justify-between gap-2 text-sm text-fg">
                            {d}
                            <span className="shrink-0 text-xs tabular-nums text-muted">{[...d].length}/90</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </PhoneFold>
              </section>
            ))}
          </div>
        </Card>
      ))}

      <div className="grid items-start gap-6 lg:grid-cols-3">
        <Card>
          <CardTitle hint="Recherches qui n'amènent jamais un membre : exclues de toutes les campagnes.">
            Mots-clés exclus
          </CardTitle>
          <div className="flex flex-wrap gap-1.5">
            {NEGATIVE_KEYWORDS.map((n) => (
              <span key={n} className="rounded-full bg-surface-2 px-2.5 py-1 text-xs text-fg">
                {n}
              </span>
            ))}
          </div>
          <div className="mt-3 flex justify-end">
            <CopyButton text={NEGATIVE_KEYWORDS.join("\n")} label="Copier la liste" />
          </div>
        </Card>
        <Card>
          <CardTitle hint="À ajouter dans Google Ads › Composants.">Liens annexes</CardTitle>
          <ul className="grid gap-1.5 text-sm">
            {SITELINKS.map((l) => (
              <li key={l.text}>
                <span className="font-medium text-fg">{l.text}</span>
                <span className="block break-all text-xs text-muted">{l.url}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <CardTitle hint="Petites phrases affichées sous l'annonce.">Accroches</CardTitle>
          <ul className="flex flex-wrap gap-1.5">
            {CALLOUTS.map((c) => (
              <li key={c} className="rounded-full bg-surface-2 px-2.5 py-1 text-xs text-fg">
                {c}
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

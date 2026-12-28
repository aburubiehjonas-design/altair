import { notFound } from "next/navigation";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { PhoneFold } from "@/components/ui/phone-fold";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { readPromotion } from "@/lib/services/platform/promotion";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle } from "@/components/ui/primitives";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";
import { ALL_SITE_PATHS, GUIDE_LINKS, PAGES } from "@/lib/site/nav";
import { CONSEILS, conseilPath } from "@/lib/site/conseils";
import { CopyButton } from "@/components/ui/copy-button";
import {
  GBP_NOTE,
  GOOGLE_ACTIONS,
  KEYWORDS,
  STORE_KEYWORDS,
  SEGMENT_LABEL,
  googleSearchUrl,
  type Segment,
} from "@/lib/platform/promotion-kit";
import { insecables } from "@/lib/format/insecables";
import { setActionDoneAction } from "./actions";

export const generateMetadata = platformMetadata("Administration ALTAIR · Faire connaître ALTAIR");
export const dynamic = "force-dynamic";

const SC = "https://search.google.com/search-console";
const dayFr = (iso: string) => iso.split("-").reverse().join("/");

/** Nom lisible de la page du site qui répond à une recherche. */
const PAGE_LABEL: Record<string, string> = {
  "/decouvrir": "Accueil du site",
  ...Object.fromEntries(GUIDE_LINKS.map((g) => [g.href, g.label])),
  ...Object.fromEntries(CONSEILS.map((c) => [conseilPath(c.slug), c.label])),
  [PAGES.conseils.href]: PAGES.conseils.label,
};

/** Faire connaître ALTAIR › Google : où trouver les chiffres, actions à mener, recherches visées (administrateur seul). */
export default async function NotorieteGooglePage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const promo = await readPromotion();
  const segments = Object.keys(SEGMENT_LABEL) as Segment[];
  const hasSocials = Object.keys(promo.socials).length > 0;
  const doneOf = (a: (typeof GOOGLE_ACTIONS)[number]) =>
    a.doneOn ?? (a.auto === "socials" ? (hasSocials ? "auto" : undefined) : promo.done[a.id]);
  const todo = GOOGLE_ACTIONS.filter((a) => !doneOf(a)).length;
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="grid gap-6">
        <Card data-promo-actions>
          <CardTitle
            hint="Ce qui fait monter altair.paris dans Google, à cocher au fil de l'eau."
            action={
              todo === 0 ? <Badge tone="success">Tout est fait</Badge> : <Badge tone="warning">{todo} à faire</Badge>
            }
          >
            Actions Google
          </CardTitle>
          <ul className="divide-y divide-border">
            {GOOGLE_ACTIONS.map((a) => {
              const doneOn = doneOf(a);
              return (
                <li
                  key={a.id}
                  className="flex flex-col items-start gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:gap-3"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-fg">{a.title}</span>
                      {doneOn === "auto" ? (
                        <Badge tone="success">Fait</Badge>
                      ) : doneOn ? (
                        <Badge tone="success">Fait le {dayFr(doneOn)}</Badge>
                      ) : (
                        <Badge tone="neutral">À faire</Badge>
                      )}
                    </span>
                    <span className="mt-0.5 block text-sm text-muted">{insecables(a.detail)}</span>
                    {a.href && (
                      <a
                        href={a.href}
                        target={a.href.startsWith("http") ? "_blank" : undefined}
                        rel="noopener"
                        className="mt-1 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-accent hover:underline lg:min-h-8"
                      >
                        Ouvrir <span className="sr-only">: {a.title}</span>
                        {a.href.startsWith("http") && <ExternalLink className="h-3.5 w-3.5" aria-hidden />}
                      </a>
                    )}
                  </span>
                  {!a.doneOn && !a.auto && (
                    <ActionForm
                      buttonClass="inline-flex h-11 items-center rounded-lg border border-border px-3 text-sm font-medium text-fg hover:border-accent lg:h-9"
                      action={setActionDoneAction}
                      hidden={{ id: a.id, done: promo.done[a.id] ? "0" : "1" }}
                      submit={promo.done[a.id] ? "Remettre à faire" : "Marquer fait"}
                      quoi={a.title}
                      pending="Enregistrement…"
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </Card>

        <Card data-promo-keywords>
          <CardTitle
            hint={insecables(
              "Les recherches que tapent les restaurateurs, et la page d'ALTAIR qui y répond. « Voir » ouvre Google en France.",
            )}
          >
            Recherches visées
          </CardTitle>
          <PhoneFold label={`Voir les ${KEYWORDS.length} recherches`}>
            <div className="gap-x-6 lg:columns-2">
              {segments.map((seg) => {
                const list = KEYWORDS.filter((k) => k.segment === seg);
                if (list.length === 0) return null;
                return (
                  <section key={seg} className="mb-5 break-inside-avoid">
                    <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
                      {SEGMENT_LABEL[seg]}
                    </h3>
                    <ul className="divide-y divide-border rounded-lg border border-border">
                      {list.map((k) => (
                        <li key={k.query} className="flex items-center justify-between gap-3 px-3 py-2">
                          <span className="min-w-0">
                            <span className="block text-sm font-medium text-fg">« {k.query} »</span>
                            <Link
                              href={k.page}
                              target="_blank"
                              className="inline-flex min-h-8 items-center text-sm text-muted hover:text-fg pointer-coarse:min-h-11"
                            >
                              {PAGE_LABEL[k.page] ?? k.page}
                            </Link>
                          </span>
                          <a
                            href={googleSearchUrl(k.query)}
                            target="_blank"
                            rel="noopener"
                            aria-label={`Voir « ${k.query} » dans Google`}
                            className="inline-flex min-h-11 shrink-0 items-center gap-1 text-sm font-medium text-accent hover:underline"
                          >
                            Voir
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                          </a>
                        </li>
                      ))}
                    </ul>
                  </section>
                );
              })}
            </div>
          </PhoneFold>
        </Card>
      </div>

      <div className="grid gap-6">
        <Card>
          <CardTitle hint="Clics, apparitions et position moyenne, mesurés par Google.">
            Les chiffres de Google
          </CardTitle>
          <p className="mb-3 text-sm text-muted">
            Google Search Console donne, recherche par recherche, combien de fois ALTAIR est apparu, a été cliqué et à
            quelle place.
          </p>
          <ul className="grid gap-2 text-sm">
            <li>
              <a
                href={`${SC}/performance/search-analytics?resource_id=sc-domain%3Aaltair.paris&num_of_days=28`}
                target="_blank"
                rel="noopener"
                className="inline-flex min-h-11 items-center gap-1 font-medium text-accent hover:underline"
              >
                Performances des 28 derniers jours
                <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              </a>
            </li>
            <li>
              <a
                href={`${SC}/index?resource_id=sc-domain%3Aaltair.paris`}
                target="_blank"
                rel="noopener"
                className="inline-flex min-h-11 items-center gap-1 font-medium text-accent hover:underline"
              >
                Pages indexées
                <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              </a>
            </li>
          </ul>
        </Card>
        <Card>
          <CardTitle hint="Calculé à partir du plan du site.">Le site public</CardTitle>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-lg bg-surface-2 p-3">
              <dt className="text-muted">Pages annoncées à Google</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums text-fg">{ALL_SITE_PATHS.length}</dd>
            </div>
            <div className="rounded-lg bg-surface-2 p-3">
              <dt className="text-muted">Conseils pratiques</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums text-fg">{CONSEILS.length}</dd>
            </div>
          </dl>
          <Link
            href="/decouvrir/conseils"
            target="_blank"
            className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline"
          >
            Voir les conseils sur le site
          </Link>
        </Card>
        <Card data-promo-stores>
          <CardTitle
            hint={insecables(
              "À recoller dans App Store Connect, champ « Mots-clés » de chaque application (100 caractères au plus).",
            )}
          >
            Mots-clés des applications
          </CardTitle>
          <PhoneFold label={`Voir les ${STORE_KEYWORDS.length} applications`}>
            <ul className="grid gap-2">
              {STORE_KEYWORDS.map((k) => (
                <li key={k.app} className="rounded-lg bg-surface-2 p-3">
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-fg">{k.app}</span>
                    <CopyButton text={k.keywords} label="Copier" />
                  </span>
                  <span className="mt-1 block text-xs text-muted [overflow-wrap:anywhere]">
                    {k.keywords.replaceAll(",", ",\u200b")}
                  </span>
                </li>
              ))}
            </ul>
          </PhoneFold>
        </Card>
        <Alert tone="info" title="Pas de fiche Google pour ALTAIR">
          {GBP_NOTE.text}{" "}
          <a
            href={GBP_NOTE.source}
            target="_blank"
            rel="noopener"
            className="inline-flex min-h-11 items-center underline lg:min-h-8"
          >
            Règle de Google
          </a>
        </Alert>
      </div>
    </div>
  );
}

import { Suspense } from "react";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { FreshMarketing } from "@/components/social/fresh-marketing";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { attributionLines } from "@/lib/marketing/monthly-report";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { marketingToday } from "@/lib/services/marketing/today";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { todayParis } from "@/lib/web/scope";
import { Alert, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { lienEtablissement } from "@/lib/web/lien-etablissement";
import { CommentairesARepondre } from "./commentaires-a-repondre";
import { AvisARelire, AvisParMois, Chiffres, GestesRapides, GroupesAVenir, Publications } from "./aujourdhui-parties";

export const metadata: Metadata = { title: "Aujourd'hui" };

/**
 * Marketing › Aujourd'hui (v0.634, audit Marketing lot 1, MKX-07) : la page d'accueil de l'application MARKETING.
 * D'abord ce qui attend une personne, puis les chiffres du jour et les trois gestes les plus fréquents.
 */
export default async function MarketingTodayPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  // Ni les avis ni le marketing : page « Accès refusé » au lieu d'une erreur (chantier 13, C13-004).
  if (!hasPermission(s.ctx, "reviews.view") && !hasPermission(s.ctx, "marketing.view"))
    redirect("/acces-refuse?permission=marketing.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const t = await marketingToday(s.ctx, est.id, todayParis());
  // Application MARKETING (v0.684.0, Jonas 20/12) : seulement les gestes rapides ; chiffres, publicité et campagnes sur le site.
  const inApp = !!storeAppFromUserAgent((await headers()).get("user-agent"));
  const e = `e=${est.id}`;
  return (
    <>
      <FreshMarketing />
      <PageHeader
        eyebrow={`Marketing · ${est.name}`}
        title="Aujourd'hui"
        actions={
          scope.establishments.length > 1 ? (
            <EstablishmentPicker
              action="/marketing-aujourdhui"
              establishments={scope.establishments}
              selected={est.id}
            />
          ) : undefined
        }
      />

      {t.alerts.length > 0 && (
        <div className="mb-4 space-y-2" data-today-alerts>
          {t.alerts.map((a) => (
            <Link key={a.text} href={lienEtablissement((inApp && a.appHref) || a.href, est.id)} className="block">
              <Alert tone={a.tone} title={a.text} />
            </Link>
          ))}
        </div>
      )}

      <GestesRapides ctx={s.ctx} t={t} e={e} inApp={inApp} />

      {t.groups && (t.groups.next.length > 0 || t.groups.toValidate > 0) && <GroupesAVenir groups={t.groups} e={e} />}

      {t.social && <Publications t={t} e={e} />}
      {t.social && hasPermission(s.ctx, "marketing.manage") && (
        <Suspense key={est.id} fallback={null}>
          <CommentairesARepondre ctx={s.ctx} establishmentId={est.id} />
        </Suspense>
      )}

      {inApp && (
        <p className="mt-2 text-center text-xs text-muted" data-today-desktop>
          Statistiques, fiche Google, campagnes et clients : sur ordinateur.
        </p>
      )}
      {!inApp && (
        <>
          {t.reviews && (
            <>
              <AvisARelire t={t} e={e} />
              <Chiffres t={t} />
            </>
          )}

          {t.trend && <AvisParMois trend={t.trend} e={e} />}

          {hasPermission(s.ctx, "marketing.view") && (
            <Link
              href={`/marketing-aujourdhui/publicite?${e}`}
              className="mb-4 flex min-h-11 items-center rounded-card border border-border bg-surface px-4 py-2 text-sm font-medium hover:bg-surface-2"
              data-today-ads
            >
              Publicité : dépenses lues et budget prévu
            </Link>
          )}
          {scope.establishments.length > 1 && hasPermission(s.ctx, "marketing.view") && (
            <LienIci
              href="/marketing-aujourdhui/campagnes"
              className="mb-4 flex min-h-11 items-center rounded-card border border-border bg-surface px-4 py-2 text-sm font-medium hover:bg-surface-2"
              data-today-campaigns
            >
              Campagnes du groupe : écrire une fois, chaque établissement valide
            </LienIci>
          )}

          {t.bookings && (
            <Card className="mb-4" data-today-bookings={t.bookings.total}>
              <CardTitle hint="30 derniers jours. Liens « Réserver » suivis par ALTAIR.">
                D&apos;où viennent les réservations
              </CardTitle>
              <ul className="mt-2 space-y-1 text-sm">
                {attributionLines(t.bookings).map((l) => (
                  <li key={l} className="last:text-xs last:text-muted">
                    {l}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </>
  );
}

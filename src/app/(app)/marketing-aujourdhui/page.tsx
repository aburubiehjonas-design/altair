import { pluriel } from "@/lib/format/pluriel";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { FreshMarketing } from "@/components/social/fresh-marketing";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { Camera, MapPin, Megaphone, MessageSquareText, QrCode } from "lucide-react";
import { monthShort } from "@/lib/reputation/trend";
import { attributionLines } from "@/lib/marketing/monthly-report";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { marketingToday } from "@/lib/services/marketing/today";
import { canStampCards } from "@/lib/services/marketing/loyalty-cards";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { Stars } from "@/components/ui/stars";
import { lienEtablissement } from "@/lib/web/lien-etablissement";

export const metadata: Metadata = { title: "Aujourd'hui" };

const big =
  "flex min-h-16 flex-col items-center justify-center gap-1 rounded-card border border-border bg-surface p-3 text-center text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2";
const frDay = (d: string) => d.split("-").reverse().slice(0, 2).join("/");
const NET: Record<string, string> = { instagram: "Instagram", facebook: "Facebook" };
const missing = <span className="text-sm font-normal text-muted">Donnée manquante</span>;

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
  const manageSocial = hasPermission(s.ctx, "marketing.manage");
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

      <nav
        aria-label="Gestes rapides"
        className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5 max-sm:[&>:last-child:nth-child(odd)]:col-span-2"
        data-today-actions
      >
        {t.social && manageSocial && (
          <Link href={`/instagram/programmer?${e}`} className={big}>
            <Camera aria-hidden className="h-6 w-6" />
            Publier une photo
          </Link>
        )}
        {canStampCards(s.ctx) && (
          <Link href="/marketing-aujourdhui/carte" className={big} data-today-scan-card>
            <QrCode aria-hidden className="h-6 w-6" />
            Scanner une carte
          </Link>
        )}
        {t.reviews && (
          <Link
            href={`/reputation?f=${t.toReviewCount > 0 ? "a_relire" : "a_repondre"}&${e}`}
            className={`${big} relative`}
            data-today-reply
          >
            {t.toReviewCount > 0 && (
              <span className="absolute right-2 top-2 grid h-5 min-w-5 place-items-center rounded-full bg-aube px-1 text-xs font-bold text-white">
                {t.toReviewCount}
              </span>
            )}
            <MessageSquareText aria-hidden className="h-6 w-6" />
            {hasPermission(s.ctx, "reviews.manage") ? "Répondre aux avis" : "Avis à répondre"}
          </Link>
        )}
        {t.reviews && hasPermission(s.ctx, "reviews.manage") && (
          <Link href={`/reputation/actualites/nouvelle?${e}`} className={big}>
            <Megaphone aria-hidden className="h-6 w-6" />
            Actualité Google
          </Link>
        )}
        {t.reviews && !inApp && (
          <Link href={`/reputation/fiche?${e}`} className={big}>
            <MapPin aria-hidden className="h-6 w-6" />
            Ma fiche Google
          </Link>
        )}
      </nav>

      {t.groups && (t.groups.next.length > 0 || t.groups.toValidate > 0) && (
        <Card className="mb-4" data-today-groups={t.groups.next.length}>
          <CardTitle>Groupes à venir</CardTitle>
          <ul className="divide-y divide-border">
            {t.groups.next.map((g) => (
              <li key={g.id}>
                <Link href={`/groupes/${g.id}`} className="flex min-h-11 items-center gap-2 py-2 text-sm">
                  <span className="num w-24 shrink-0 whitespace-nowrap font-semibold">
                    {frDay(g.day)} {g.time.slice(0, 5)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2">{g.name}</span>
                    <span className="block text-xs text-muted">{pluriel(g.pax, "couvert")}</span>
                  </span>
                  {g.toValidate && <Badge tone="warning">À valider</Badge>}
                </Link>
              </li>
            ))}
          </ul>
          <Link
            href={`/groupes?${e}`}
            className="mt-1 inline-flex min-h-11 items-center text-sm font-medium underline lg:min-h-0"
          >
            Tous les groupes
          </Link>
        </Card>
      )}

      {t.social && (
        <Card className="mb-4" data-today-posts={t.posts.length}>
          <CardTitle hint="Instagram et Facebook, 14 prochains jours.">
            {t.toApprove > 0 ? `Publications · ${t.toApprove} à valider` : "Prochaines publications"}
          </CardTitle>
          {t.posts.length === 0 ? (
            <p className="text-sm text-muted">Rien de prévu.</p>
          ) : (
            <ul className="divide-y divide-border">
              {t.posts.map((p) => (
                <li key={p.id}>
                  <Link href={`/reseaux-sociaux/${p.id}`} className="flex min-h-11 items-center gap-2 py-2 text-sm">
                    <span className="num w-24 shrink-0 whitespace-nowrap font-semibold">
                      {frDay(p.day)} {p.time}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2">{p.caption}</span>
                      <span className="block text-xs text-muted">{p.networks.map((n) => NET[n] ?? n).join(", ")}</span>
                      {/* Sous le texte : à côté, l'étiquette ne laissait que quelques lettres sur un petit téléphone (tour 88). */}
                      {(p.status === "a_valider" || p.waiting) && (
                        <span className="mt-1 block">
                          <Badge tone="warning">{p.waiting ? "Envoi en attente" : "À valider"}</Badge>
                        </span>
                      )}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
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
              <Card className="mb-4" data-today-review={t.toReviewCount}>
                <CardTitle hint="Réponses retenues (avis 1-2 ★, sensibles) ou non prises par Google, avis 1-2 ★ du dernier mois sans réponse, et avis baissés à 1-2 ★ après votre réponse.">
                  {t.toReviewCount === 0
                    ? "Aucun avis à relire"
                    : `${t.toReviewCount.toLocaleString("fr-FR")} avis à relire`}
                </CardTitle>
                {t.toReview.length > 0 && (
                  <ul className="divide-y divide-border">
                    {t.toReview.map((r) => (
                      <li key={r.id}>
                        <Link href={`/reputation/${r.id}`} className="flex min-h-11 items-center gap-2 py-2 text-sm">
                          <Stars n={r.rating} />
                          <span dir="auto" className="font-semibold">
                            {r.author ?? "Client"}
                          </span>
                          <span dir="auto" className="min-w-0 flex-1 truncate text-muted">
                            {r.text ?? "(sans texte)"}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                {t.toReviewCount > t.toReview.length && (
                  <Link
                    href={`/reputation?f=a_relire&${e}`}
                    className="inline-flex min-h-11 items-center text-sm font-semibold text-accent hover:underline"
                  >
                    Voir les {t.toReviewCount.toLocaleString("fr-FR")}
                  </Link>
                )}
              </Card>

              <div className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-4" data-today-figures>
                <Card>
                  <p className="text-xs text-muted">Note Google</p>
                  <p className="num text-2xl font-semibold">{t.rating?.average?.replace(".", ",") ?? missing}</p>
                  <p className="text-xs text-muted">
                    {t.rating
                      ? `${t.rating.count.toLocaleString("fr-FR")} avis lus par ALTAIR`
                      : "Aucun avis Google lu"}
                  </p>
                </Card>
                <Card>
                  <p className="text-xs text-muted">Note sur 90 jours</p>
                  <p className="num text-2xl font-semibold">{t.rating90?.average?.replace(".", ",") ?? missing}</p>
                  <p className="text-xs text-muted">
                    {t.rating90 ? `${t.rating90.count.toLocaleString("fr-FR")} avis` : "Aucun avis sur 90 jours"}
                  </p>
                </Card>
                <Card>
                  <p className="text-xs text-muted">Avis cette semaine</p>
                  <p className="num text-2xl font-semibold">{t.newThisWeek}</p>
                  <p className="text-xs text-muted">7 derniers jours</p>
                </Card>
                <Card>
                  <p className="text-xs text-muted">Vues de la fiche</p>
                  <p className="num text-2xl font-semibold">
                    {t.views === null ? missing : t.views.toLocaleString("fr-FR")}
                  </p>
                  <p className="text-xs text-muted">
                    28 jours
                    {t.viewsTrend !== null ? ` · ${t.viewsTrend > 0 ? "+" : ""}${t.viewsTrend} % (28 j avant)` : ""}
                  </p>
                </Card>
              </div>
            </>
          )}

          {t.trend && (
            <Card
              className="mb-4"
              data-today-trend={t.trend.complete === null ? "inconnu" : t.trend.complete ? "complet" : "incomplet"}
            >
              <CardTitle hint="Avis Google par mois de dépôt, 6 derniers mois (le mois en cours n'est pas fini).">
                Avis par mois
              </CardTitle>
              <ul className="mt-2 grid grid-cols-6 gap-1 text-center text-xs">
                {t.trend.months.map((m) => (
                  <li key={m.month}>
                    <span className="block text-base font-semibold tabular-nums">{m.n}</span>
                    <span className="text-muted">{monthShort(m.month)}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-sm text-muted">{t.trend.message}</p>
              <Link
                href={`/marketing-aujourdhui/rapport?${e}`}
                className="mt-2 inline-flex min-h-11 items-center text-sm font-medium underline lg:min-h-0"
              >
                Rapport du mois
              </Link>
            </Card>
          )}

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

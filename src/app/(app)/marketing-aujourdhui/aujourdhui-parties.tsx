/** Morceaux de Marketing › Aujourd'hui (`page.tsx`) : gestes rapides, groupes, publications, avis et chiffres. */
import Link from "next/link";
import { Camera, MapPin, Megaphone, MessageSquareText, QrCode } from "lucide-react";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { Stars } from "@/components/ui/stars";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { pluriel } from "@/lib/format/pluriel";
import { monthShort } from "@/lib/reputation/trend";
import { canStampCards } from "@/lib/services/marketing/loyalty-cards";
import type { marketingToday } from "@/lib/services/marketing/today";

type Jour = Awaited<ReturnType<typeof marketingToday>>;

const big =
  "flex min-h-16 flex-col items-center justify-center gap-1 rounded-card border border-border bg-surface p-3 text-center text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2";
const frDay = (d: string) => d.split("-").reverse().slice(0, 2).join("/");
const NET: Record<string, string> = { instagram: "Instagram", facebook: "Facebook" };
const missing = <span className="text-sm font-normal text-muted">Donnée manquante</span>;

/** `e` : « e=<établissement> », pour rester sur le même restaurant. */
export function GestesRapides({ ctx, t, e, inApp }: { ctx: AccessContext; t: Jour; e: string; inApp: boolean }) {
  return (
    <nav
      aria-label="Gestes rapides"
      className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5 max-sm:[&>:last-child:nth-child(odd)]:col-span-2"
      data-today-actions
    >
      {t.social && hasPermission(ctx, "marketing.manage") && (
        <Link href={`/instagram/programmer?${e}`} className={big}>
          <Camera aria-hidden className="h-6 w-6" />
          Publier une photo
        </Link>
      )}
      {canStampCards(ctx) && (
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
          {hasPermission(ctx, "reviews.manage") ? "Répondre aux avis" : "Avis à répondre"}
        </Link>
      )}
      {t.reviews && hasPermission(ctx, "reviews.manage") && (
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
  );
}

export function GroupesAVenir({ groups, e }: { groups: NonNullable<Jour["groups"]>; e: string }) {
  return (
    <Card className="mb-4" data-today-groups={groups.next.length}>
      <CardTitle>Groupes à venir</CardTitle>
      <ul className="divide-y divide-border">
        {groups.next.map((g) => (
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
  );
}

export function Publications({ t, e }: { t: Jour; e: string }) {
  return (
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
                  {p.toCheck && <span className="block text-xs font-medium text-warning">{p.toCheck}</span>}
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
      {t.morePosts > 0 && (
        <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted" data-today-more-posts={t.morePosts}>
          {t.morePosts > 1 ? `${t.morePosts} autres à voir sur` : "1 autre à voir sur"}
          {t.morePostsOn.map(({ network, day }) => (
            <Link
              key={network}
              href={`/${network}?${e}&w=${day}`}
              className="inline-flex min-h-11 items-center font-semibold text-accent hover:underline lg:min-h-0"
            >
              {NET[network] ?? network}
            </Link>
          ))}
        </p>
      )}
    </Card>
  );
}

export function AvisARelire({ t, e }: { t: Jour; e: string }) {
  return (
    <Card className="mb-4" data-today-review={t.toReviewCount}>
      <CardTitle hint="Réponses retenues (avis 1-2 ★, sensibles) ou non prises par Google, avis 1-2 ★ du dernier mois sans réponse, et avis baissés à 1-2 ★ après votre réponse.">
        {t.toReviewCount === 0 ? "Aucun avis à relire" : `${t.toReviewCount.toLocaleString("fr-FR")} avis à relire`}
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
  );
}

export function Chiffres({ t }: { t: Jour }) {
  return (
    <div className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-4" data-today-figures>
      <Card>
        <p className="text-xs text-muted">Note Google</p>
        <p className="num text-2xl font-semibold">{t.rating?.average?.replace(".", ",") ?? missing}</p>
        <p className="text-xs text-muted">
          {!t.rating
            ? "Aucun avis Google lu"
            : t.rating.count === t.rating.read
              ? `${t.rating.count.toLocaleString("fr-FR")} avis lus par ALTAIR`
              : `${t.rating.count.toLocaleString("fr-FR")} avis sur Google, ${t.rating.read.toLocaleString("fr-FR")} lus par ALTAIR`}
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
        <p className="num text-2xl font-semibold">{t.newThisWeek ?? missing}</p>
        <p className="text-xs text-muted">7 derniers jours</p>
      </Card>
      <Card>
        <p className="text-xs text-muted">Vues de la fiche</p>
        <p className="num text-2xl font-semibold">{t.views === null ? missing : t.views.toLocaleString("fr-FR")}</p>
        <p className="text-xs text-muted">
          28 jours
          {t.viewsTrend !== null ? ` · ${t.viewsTrend > 0 ? "+" : ""}${t.viewsTrend} % (28 j avant)` : ""}
        </p>
      </Card>
    </div>
  );
}

export function AvisParMois({ trend, e }: { trend: NonNullable<Jour["trend"]>; e: string }) {
  // Google jamais relevé et aucun avis reçu : six « 0 » seraient inventés (C12-301).
  const rienLu = trend.complete === null && trend.months.every((m) => m.n === 0);
  return (
    <Card
      className="mb-4"
      data-today-trend={trend.complete === null ? "inconnu" : trend.complete ? "complet" : "incomplet"}
    >
      <CardTitle hint="Avis Google par mois de dépôt, 6 derniers mois (le mois en cours n'est pas fini).">
        Avis par mois
      </CardTitle>
      {rienLu ? (
        <p className="mt-2">{missing}</p>
      ) : (
        <ul className="mt-2 grid grid-cols-6 gap-1 text-center text-xs">
          {trend.months.map((m) => (
            <li key={m.month}>
              <span className="block text-base font-semibold tabular-nums">{m.n}</span>
              <span className="text-muted">{monthShort(m.month)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-sm text-muted">{trend.message}</p>
      <Link
        href={`/marketing-aujourdhui/rapport?${e}`}
        className="mt-2 inline-flex min-h-11 items-center text-sm font-medium underline lg:min-h-0"
      >
        Rapport du mois
      </Link>
    </Card>
  );
}

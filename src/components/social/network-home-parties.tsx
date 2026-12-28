/** Parties de l'accueil Instagram et Facebook : indicateurs, publications à valider et calendrier. */
import { Suspense } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { approvePostAction, cancelPostAction } from "@/app/(app)/reseaux-sociaux/actions";
import { base, isLate, monday, primary, small, Thumb, type Post } from "@/components/social/network-commun";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle } from "@/components/ui/primitives";
import type { requirePage } from "@/lib/auth/session";
import { nombre } from "@/lib/format/nombre";
import { versionPublication } from "@/lib/marketing/version-vue";
import { SocialError } from "@/lib/services/marketing/social-commun";
import { getFacebookPage, getInstagramProfile } from "@/lib/services/marketing/social-connexion";
import type { socialPhotoLibrary } from "@/lib/services/marketing/social-images";
import { monthName, shiftMonth } from "@/lib/social/month";
import {
  addDaysIso,
  frLongDay,
  kindLabel,
  LATE_APPROVAL_CONFIRM,
  POST_KINDS,
  SOCIAL_STATUSES,
  type SocialNetwork,
  type SocialStatus,
} from "@/lib/social/rules";

type Session = Awaited<ReturnType<typeof requirePage>>;

/** Nombre d'abonnés, lu en direct. */
async function Followers({
  s,
  network,
  establishmentId,
  linked,
}: {
  s: Session;
  network: SocialNetwork;
  establishmentId: string;
  linked: boolean;
}) {
  let followers: number | null = null;
  if (linked) {
    try {
      const read = network === "instagram" ? getInstagramProfile : getFacebookPage;
      followers = (await read(s.ctx, establishmentId))?.followers ?? null;
    } catch (e) {
      if (!(e instanceof SocialError)) throw e;
    }
  }
  if (followers !== null) return nombre(followers);
  return (
    <span data-manque="Le réseau n'a pas donné ce chiffre à ALTAIR." className="text-sm font-normal text-muted">
      Donnée manquante
    </span>
  );
}

/** Prochaine publication, vues, abonnés et photos encore à publier. */
export function Indicateurs({
  s,
  network,
  estId,
  linked,
  next,
  views,
  lib,
  today,
}: {
  s: Session;
  network: SocialNetwork;
  estId: string;
  linked: boolean;
  next: Post | undefined;
  views: { value: string | null } | undefined;
  lib: Awaited<ReturnType<typeof socialPhotoLibrary>>;
  today: string;
}) {
  const kpi = "rounded-2xl border border-border bg-surface p-4";
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4" data-network-kpis>
      <div className={kpi}>
        <p className="text-xs text-muted">Prochaine publication</p>
        <p className="mt-1 text-lg font-bold">
          {next
            ? `${frLongDay(next.day, today)
                .split(" ")
                .slice(0, next.day > addDaysIso(today, 330) ? 4 : 3)
                .join(" ")} ${next.time}`
            : "Aucune"}
        </p>
      </div>
      <div className={kpi}>
        <p className="text-xs text-muted">{network === "instagram" ? "Vues (30 j)" : "Personnes touchées (30 j)"}</p>
        <p className="mt-1 text-2xl font-bold">
          {views?.value ? (
            nombre(Number(views.value))
          ) : (
            <span data-manque="Le réseau n'a pas donné ce chiffre à ALTAIR." className="text-sm font-normal text-muted">
              Donnée manquante
            </span>
          )}
        </p>
      </div>
      <div className={kpi}>
        <p className="text-xs text-muted">Abonnés</p>
        <p className="mt-1 text-2xl font-bold">
          {/* Lu en direct chez Meta : l'écran s'affiche sans l'attendre, un Meta lent le bloquait 20 secondes (tour 39). */}
          <Suspense fallback={<span className="text-sm font-normal text-muted">Lecture…</span>}>
            <Followers s={s} network={network} establishmentId={estId} linked={linked} />
          </Suspense>
        </p>
      </div>
      <div className={kpi}>
        <p className="text-xs text-muted">Photos jamais publiées</p>
        <p className="mt-1 text-2xl font-bold">{nombre(lib.unused)}</p>
        <p className="text-xs text-muted">sur {nombre(lib.photos.length)}</p>
      </div>
    </div>
  );
}

export function AValider({ posts, manage, today }: { posts: Post[]; manage: boolean; today: string }) {
  return (
    <Card className="mb-4" data-to-approve>
      <CardTitle>À valider ({posts.length})</CardTitle>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-6">
        {posts.map((p) => (
          <div key={p.id} className="space-y-1">
            <Link
              href={`/reseaux-sociaux/${p.id}`}
              aria-label={`Ouvrir la publication du ${frLongDay(p.day, today)} à ${p.time}`}
            >
              <Thumb p={p} />
            </Link>
            <p className="text-xs text-muted">
              {frLongDay(p.day, today)} {p.time}
            </p>
            {/* Pourquoi elle a été retenue, à côté du bouton : « elle part tout de suite » le taisait (C04-374). */}
            {(p.lastError ?? p.warnings[0]) && (
              <p className="text-xs font-medium text-warning" data-approve-reason>
                {p.lastError ?? p.warnings[0]}
              </p>
            )}
            {isLate(p) && (
              <p className="text-xs font-medium text-warning">Heure passée : validée, elle part tout de suite.</p>
            )}
            {manage && (
              <div className="flex gap-1">
                <ActionForm
                  action={approvePostAction}
                  hidden={{ id: p.id, vue: versionPublication(p) }}
                  submit="Valider"
                  pending="…"
                  confirm={isLate(p) ? LATE_APPROVAL_CONFIRM : undefined}
                  buttonClass={small}
                  className="space-y-0"
                />
                <ActionForm
                  action={cancelPostAction}
                  hidden={{ id: p.id }}
                  submit="Écarter"
                  pending="…"
                  confirm="Écarter cette publication ? Elle ne partira pas. Ce qui est déjà en ligne y reste."
                  buttonClass={`${small} text-danger`}
                  className="space-y-0"
                />
              </div>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}

/** Semaine ou mois, avant ou après, et les boutons pour programmer. */
export function BarreCalendrier({
  network,
  byMonth,
  month,
  w,
  today,
  q,
  manage,
}: {
  network: SocialNetwork;
  byMonth: boolean;
  month: string;
  w: string;
  today: string;
  q: string;
  manage: boolean;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <Link
        href={
          byMonth
            ? `${base(network)}?vue=mois&m=${shiftMonth(month, -1)}${q}`
            : `${base(network)}?w=${addDaysIso(w, -7)}${q}`
        }
        className={small}
        aria-label={byMonth ? "Mois précédent" : "Semaine précédente"}
      >
        <ChevronLeft className="h-4 w-4" aria-hidden />
      </Link>
      <p className="text-sm font-semibold first-letter:uppercase">
        {byMonth ? monthName(month) : w === monday(today) ? "Cette semaine" : `Semaine du ${frLongDay(w, today)}`}
      </p>
      <Link
        href={
          byMonth
            ? `${base(network)}?vue=mois&m=${shiftMonth(month, 1)}${q}`
            : `${base(network)}?w=${addDaysIso(w, 7)}${q}`
        }
        className={small}
        aria-label={byMonth ? "Mois suivant" : "Semaine suivante"}
      >
        <ChevronRight className="h-4 w-4" aria-hidden />
      </Link>
      <nav aria-label="Affichage" className="flex overflow-hidden rounded-btn border border-border" data-view-switch>
        {(
          [
            [
              "Semaine",
              `${base(network)}?w=${!byMonth ? w : month === today.slice(0, 7) ? today : `${month}-01`}${q}`,
              !byMonth,
            ],
            [
              "Mois",
              `${base(network)}?vue=mois&m=${byMonth ? month : (w === monday(today) ? today : w).slice(0, 7)}${q}`,
              byMonth,
            ],
          ] as const
        ).map(([label, href, on]) => (
          <Link
            key={label}
            href={href}
            aria-current={on ? "page" : undefined}
            className={`inline-flex h-11 items-center px-3 text-sm font-semibold lg:h-9 ${on ? "bg-accent-soft text-accent" : "bg-surface text-muted hover:bg-surface-2"}`}
          >
            {label}
          </Link>
        ))}
      </nav>
      {manage && (
        <div className="ml-auto flex flex-wrap gap-2">
          {POST_KINDS.map((k) => (
            <Link key={k.code} href={`${base(network)}/programmer?type=${k.code}${q}`} className={small}>
              {k.label}
            </Link>
          ))}
          <Link href={`${base(network)}/programmer${q ? `?${q.slice(1)}` : ""}`} className={primary}>
            + Programmer
          </Link>
        </div>
      )}
    </div>
  );
}

export function Semaine({
  network,
  days,
  posts,
  today,
}: {
  network: SocialNetwork;
  days: string[];
  posts: Post[];
  today: string;
}) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7" data-calendar>
      {days.map((d) => {
        const list = posts.filter((p) => p.day === d);
        return (
          <section key={d} aria-label={frLongDay(d, today)}>
            <h2 className={`mb-1 text-xs capitalize ${d === today ? "font-bold text-accent" : "text-muted"}`}>
              {new Date(`${d}T12:00:00Z`).toLocaleDateString("fr-FR", {
                weekday: "short",
                day: "numeric",
                timeZone: "UTC",
              })}
            </h2>
            <div className="space-y-2">
              {list.map((p) => {
                const st = SOCIAL_STATUSES[p.status as SocialStatus] ?? { label: p.status };
                return (
                  <Link
                    key={p.id}
                    href={`/reseaux-sociaux/${p.id}`}
                    className="block hover:opacity-90"
                    data-post={p.visualTitle ?? p.id}
                    data-post-status={p.status}
                  >
                    <Thumb p={p} />
                    <span className="block text-xs text-muted">
                      {p.time} · {p.kind === "post" ? "" : `${kindLabel(p.kind).toLowerCase()}, `}
                      {/* Retirée du réseau, d'ici ou là-bas : « publiée » la disait encore en ligne. */}
                      {p.external[network]?.retiree ? "plus visible" : st.label.toLowerCase()}
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

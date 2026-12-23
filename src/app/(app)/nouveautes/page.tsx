import { redirect } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import {
  CURRENT_RELEASE,
  RELEASES,
  RELEASE_TIERS_PER_PAGE,
  formatReleaseDate,
  groupReleasesByTier,
  paginateReleaseTiers,
  type ReleaseNote,
} from "@/lib/releases";
import { Badge, PageHeader } from "@/components/ui/primitives";
import { Pager } from "@/components/ui/pager";
import { releaseHref } from "@/lib/releases/links";
import { MarkReleasesSeen } from "@/components/shell/whats-new";
import { markReleaseSeen } from "@/lib/services/account/account";

export const metadata: Metadata = { title: "Nouveautés" };

const TIERS = groupReleasesByTier(RELEASES as readonly ReleaseNote[]);

function period(from: string, to: string) {
  if (from === to) return formatReleaseDate(to);
  // Même mois : « du 5 au 6 décembre 2026 » plutôt que deux dates complètes.
  if (from.slice(0, 7) === to.slice(0, 7)) return `du ${Number(from.slice(8))} au ${formatReleaseDate(to)}`;
  return `du ${formatReleaseDate(from)} au ${formatReleaseDate(to)}`;
}

export default async function NouveautesPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const s = await requirePage();
  // Réservée au super-administrateur du site (demande du porteur, 05/12/2026).
  if (!s.user.platformAdmin) redirect("/");
  await markReleaseSeen(s.ctx, CURRENT_RELEASE.version);
  // v0.254 : versions regroupées par palier de dix (0.240 à 0.249…), 10 paliers par page (demande du porteur, 07/12/2026).
  const sp = await searchParams;
  const paged = paginateReleaseTiers(TIERS, sp.page, RELEASE_TIERS_PER_PAGE);
  const showAll = sp.page === "tout";
  const { page, pages } = paged;
  const tiers = showAll ? TIERS : paged.tiers;
  const href = (n: number) => (n > 1 ? `/nouveautes?page=${n}` : "/nouveautes");
  return (
    <>
      <PageHeader
        eyebrow="Mises à jour"
        title="Nouveautés"
        description="Ce qui a changé dans ALTAIR, regroupé par palier de dix versions. Chaque mise à jour du site s'ajoute ici automatiquement."
      />
      <MarkReleasesSeen version={CURRENT_RELEASE.version} />
      <ol className="space-y-3" data-release-tiers>
        {tiers.map((t, ti) => (
          <li key={t.key}>
            <section className="min-w-0 rounded-[var(--radius-card)] border border-border bg-surface shadow-xs">
              <details open={page === 1 && ti === 0} className="group">
                <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-5 py-4 sm:px-6 [&::-webkit-details-marker]:hidden">
                  <h2 className="text-lead font-semibold text-fg">{t.label}</h2>
                  <Badge tone="neutral">
                    {t.releases.length} version{t.releases.length > 1 ? "s" : ""}
                  </Badge>
                  {page === 1 && ti === 0 && (
                    <Badge tone="success">Dernière version : v{CURRENT_RELEASE.version}</Badge>
                  )}
                  <span className="ml-auto text-xs text-muted">{period(t.from, t.to)}</span>
                  <ChevronDown className="h-4 w-4 text-muted transition-transform group-open:rotate-180" aria-hidden />
                </summary>
                <ol className="divide-y divide-border border-t border-border">
                  {t.releases.map((r) => (
                    <li key={r.version} className="px-5 py-4 sm:px-6">
                      <div className="mb-2 flex flex-wrap items-center gap-2">
                        <Badge tone={r.version === CURRENT_RELEASE.version ? "accent" : "neutral"}>v{r.version}</Badge>
                        <h3 className="text-sm font-semibold text-fg">{r.title}</h3>
                        <span className="ml-auto text-xs text-muted">{formatReleaseDate(r.date)}</span>
                      </div>
                      <ul className="list-disc space-y-1.5 pl-5 text-sm text-fg">
                        {r.highlights.map((h) => {
                          const href = releaseHref(h.href);
                          return (
                            <li key={h.text}>
                              {h.text}
                              {href && (
                                <>
                                  {" "}
                                  <Link href={href} className="text-accent underline-offset-2 hover:underline">
                                    Ouvrir
                                  </Link>
                                </>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                      {r.fixes?.length ? (
                        <>
                          <p className="mt-3 text-xs font-semibold uppercase tracking-wider text-muted">Corrections</p>
                          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted">
                            {r.fixes.map((f) => (
                              <li key={f}>{f}</li>
                            ))}
                          </ul>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ol>
              </details>
            </section>
          </li>
        ))}
      </ol>
      <Pager
        page={page}
        pages={pages}
        href={href}
        label="Pages des nouveautés"
        className="mt-6"
        all={pages > 1 ? { href: "/nouveautes?page=tout", active: showAll, pagedHref: "/nouveautes" } : undefined}
      />
    </>
  );
}

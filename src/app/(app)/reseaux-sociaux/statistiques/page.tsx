import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { STAT_METRICS, networkLabel } from "@/lib/social/rules";
import { socialStats } from "@/lib/services/social";
import { ScopeFilter } from "@/components/shell/period-filter";
import { FigureCard } from "@/components/finance/figure";
import { Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";

export const metadata: Metadata = { title: "Statistiques des réseaux sociaux" };

export default async function SocialStatsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("marketing.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const network = sp.n === "instagram" || sp.n === "facebook" ? sp.n : "all";
  const { figures, posts } = await socialStats(s.ctx, scope.establishmentIds, scope.period.from, scope.period.to, network);
  const q = `e=${scope.selection}&from=${scope.period.from}&to=${scope.period.to}`;
  return (
    <>
      <PageHeader eyebrow="Réseaux sociaux" title="Statistiques"
        description="Personnes touchées, réactions, commentaires, partages et enregistrements, lus chez Meta pour chaque publication publiée par ALTAIR (relus toutes les 6 heures pendant 30 jours). Sans accès Meta, ces chiffres restent « Donnée manquante »."
        actions={<ScopeFilter action="/reseaux-sociaux/statistiques" establishments={scope.establishments} selected={scope.selection} from={scope.period.from} to={scope.period.to} />} />
      <nav className="mb-4 flex gap-2 text-sm" aria-label="Réseau">
        {(["all", "instagram", "facebook"] as const).map((n) => (
          <Link key={n} href={`/reseaux-sociaux/statistiques?${q}&n=${n}`} aria-current={network === n ? "page" : undefined}
            className={`rounded-full border px-3 py-1.5 font-medium ${network === n ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface text-muted hover:border-border-strong hover:text-fg"}`}>{n === "all" ? "Tous les réseaux" : networkLabel(n)}</Link>
        ))}
      </nav>
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5" data-social-figures>
        {figures.map((f) => <FigureCard key={f.key} figure={f} />)}
      </div>
      {posts.length === 0 ? (
        <EmptyState title="Aucune publication publiée sur la période">Les statistiques apparaissent ici après les premières publications, une fois l&apos;accès Meta actif.</EmptyState>
      ) : (
        <Card className="overflow-x-auto p-0">
          <div className="px-4 pt-4"><CardTitle>Par publication</CardTitle></div>
          <table className={tableClass}>
            <thead><tr><th>Publication</th><th>Réseau</th>{STAT_METRICS.map((m) => <th key={m.code} className="text-right">{m.label}</th>)}</tr></thead>
            <tbody>{posts.flatMap((p) => p.networks.filter((n) => network === "all" || n === network).map((n) => (
              <tr key={`${p.id}-${n}`}>
                <td><Link href={`/reseaux-sociaux/${p.id}`} className="hover:text-accent">{p.visualTitle ?? p.caption.slice(0, 40)}</Link><span className="block text-xs text-muted">{p.day} {p.time}</span></td>
                <td>{networkLabel(n)}</td>
                {STAT_METRICS.map((m) => <td key={m.code} className="num text-right">{p.stats[n]?.[m.code] ?? <span className="text-xs text-muted">Donnée manquante</span>}</td>)}
              </tr>
            )))}</tbody>
          </table>
        </Card>
      )}
    </>
  );
}

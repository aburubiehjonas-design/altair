import { redirect } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { CURRENT_RELEASE, RELEASES, formatReleaseDate, type ReleaseNote } from "@/lib/releases";
import { Badge, Card, PageHeader } from "@/components/ui/primitives";
import { MarkReleasesSeen } from "@/components/shell/whats-new";
import { hasPermission } from "@/lib/auth/permissions";
import { deliveredIdeas } from "@/lib/services/feedback";
import { markReleaseSeen } from "@/lib/services/account";

export const metadata: Metadata = { title: "Nouveautés" };

export default async function NouveautesPage() {
  const s = await requirePage();
  // Réservée au super-administrateur du site (demande du porteur, 05/12/2026).
  if (!s.user.platformAdmin) redirect("/");
  await markReleaseSeen(s.ctx, CURRENT_RELEASE.version);
  // Boîte à idées retirée du site (05/12/2026) : plus de bloc « Vos idées devenues réalité ».
  const ideas: Awaited<ReturnType<typeof deliveredIdeas>> = [];
  return (
    <>
      <PageHeader eyebrow="Mises à jour" title="Nouveautés" description="Ce qui a changé dans ALTAIR, version par version. Chaque mise à jour du site s'ajoute ici automatiquement." />
      <MarkReleasesSeen version={CURRENT_RELEASE.version} />
      {ideas.length > 0 && (
        <Card className="mb-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-fg">Vos idées devenues réalité</h2>
            <Link href="/idees?statut=livree" className="ml-auto text-xs text-accent hover:underline">Toutes les idées livrées</Link>
          </div>
          <ul className="space-y-2 text-sm">
            {ideas.map((i) => (
              <li key={i.id} className="flex flex-wrap items-baseline gap-x-2">
                <Link href={`/idees/${i.id}`} className="font-medium text-fg hover:text-accent">{i.title}</Link>
                <span className="text-xs text-muted">proposée par {i.authorName}{i.votes > 1 ? ` et soutenue par ${i.votes - 1} autre(s)` : ""}{i.releaseVersion ? ` · v${i.releaseVersion}` : ""}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <ol className="space-y-4">
        {(RELEASES as readonly ReleaseNote[]).map((r, i) => (
          <li key={r.version}>
            <Card>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-fg">{r.title}</h2>
                <Badge tone={i === 0 ? "accent" : "neutral"}>v{r.version}</Badge>
                {i === 0 && <Badge tone="success">Dernière version</Badge>}
                <span className="ml-auto text-xs text-muted">{formatReleaseDate(r.date)}</span>
              </div>
              <ul className="list-disc space-y-1.5 pl-5 text-sm text-fg/90">
                {r.highlights.map((h) => (
                  <li key={h.text}>{h.text}{h.href && <> <Link href={h.href} className="text-accent underline-offset-2 hover:underline">Ouvrir</Link></>}</li>
                ))}
              </ul>
              {r.fixes?.length ? (
                <>
                  <p className="mt-3 text-[11px] font-semibold uppercase tracking-wider text-muted">Corrections</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-fg/80">{r.fixes.map((f) => <li key={f}>{f}</li>)}</ul>
                </>
              ) : null}
            </Card>
          </li>
        ))}
      </ol>
    </>
  );
}

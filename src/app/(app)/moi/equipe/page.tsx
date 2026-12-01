import type { Metadata } from "next";
import Link from "next/link";
import { MessageSquare } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { directory } from "@/lib/services/employee-space";
import { Card, EmptyState, Input, PageHeader } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "L'équipe" };

export default async function TeamDirectory({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const s = await requirePage("self.view");
  const { q = "" } = await searchParams;
  const people = await directory(s.ctx, q);
  const teams = [...new Set(people.map((p) => p.team))];
  const canWrite = hasPermission(s.ctx, "messages.use");
  return (
    <>
      <PageHeader eyebrow="Mon espace" title="L'équipe" description="Les collègues en poste dans votre établissement." />
      <form className="mb-4 max-w-md" role="search">
        <label htmlFor="q" className="sr-only">Rechercher</label>
        <Input id="q" name="q" defaultValue={q} placeholder="Rechercher un nom, une équipe, un poste" />
      </form>
      {!people.length ? <EmptyState title="Personne trouvé">{q ? "Aucun collègue ne correspond à cette recherche." : "Aucun salarié en poste."}</EmptyState> : (
        <div className="grid gap-6 lg:grid-cols-2">
          {teams.map((t) => (
            <Card key={t}>
              <h2 className="mb-2 text-[15px] font-semibold text-fg">{t} <span className="font-normal text-muted">· {people.filter((p) => p.team === t).length}</span></h2>
              <ul className="divide-y divide-border">
                {people.filter((p) => p.team === t).map((p) => (
                  <li key={p.id} className="flex items-center gap-3 py-2.5">
                    <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent-soft text-xs font-semibold text-accent">{(p.firstName[0] ?? "") + (p.lastName[0] ?? "")}</span>
                    <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{p.firstName} {p.lastName}{p.isMe && " (moi)"}</span><span className="block text-xs text-muted">{p.position}</span></span>
                    {canWrite && p.userId && !p.isMe && (
                      <Link href={`/messages/nouveau?a=${p.userId}`} className="flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-xs bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"><MessageSquare className="h-3.5 w-3.5" aria-hidden />Écrire</Link>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

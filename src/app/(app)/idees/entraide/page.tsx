import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, Lock, Pin } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listTopics, unansweredCount } from "@/lib/services/forum";
import { FORUM_CATEGORIES, forumCategoryDef, moduleLabel } from "@/lib/feedback/rules";
import { Badge, Card, EmptyState, Input, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { IdeasNav } from "../nav";
import { frDay } from "../ui";

export const metadata: Metadata = { title: "Entraide" };
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

export default async function ForumPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const s = await requirePage("feedback.use");
  const filters = { category: one(sp.categorie) || undefined, filter: one(sp.voir) || undefined, q: one(sp.q) || undefined };
  const [topics, unanswered] = await Promise.all([listTopics(s.ctx, filters as Parameters<typeof listTopics>[1]), unansweredCount(s.ctx)]);
  const qs = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ categorie: filters.category, voir: filters.filter, q: filters.q, ...patch })) if (v) p.set(k, v);
    return `/idees/entraide?${p.toString()}`;
  };
  const views = [{ code: undefined, label: "Tous" }, { code: "sans_reponse", label: `Sans réponse (${unanswered})` }, { code: "resolus", label: "Résolus" }, { code: "miens", label: "Mes sujets" }];
  return (
    <>
      <PageHeader eyebrow="Idées et suggestions" title="Entraide"
        description="Posez vos questions, partagez vos astuces : l'équipe et les ambassadeurs vous répondent. Une bonne idée née d'un échange peut devenir une idée de la boîte à idées en un clic."
        actions={<Link href="/idees/entraide/nouveau" className={buttonClass()}>Nouveau sujet</Link>} />
      <IdeasNav current="/idees/entraide" manage={hasPermission(s.ctx, "feedback.manage")} />
      <nav aria-label="Filtres" className="mb-4 flex flex-wrap gap-2">
        {views.map((v) => (
          <Link key={v.label} href={qs({ voir: v.code })} aria-current={filters.filter === v.code ? "page" : undefined}
            className={`rounded-full border px-3 py-1.5 text-xs font-medium ${filters.filter === v.code ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-muted hover:border-border-strong hover:text-fg"}`}>{v.label}</Link>
        ))}
      </nav>
      <form action="/idees/entraide" className="mb-6 flex flex-wrap items-end gap-2 sm:[&>select]:w-auto">
        {filters.filter && <input type="hidden" name="voir" value={filters.filter} />}
        <div className="min-w-48 flex-1 max-sm:basis-full"><label htmlFor="fq" className="sr-only">Rechercher</label><Input id="fq" name="q" defaultValue={filters.q ?? ""} placeholder="Rechercher un sujet ou un n°" /></div>
        <Select name="categorie" defaultValue={filters.category ?? ""} aria-label="Catégorie"><option value="">Toutes les catégories</option>{FORUM_CATEGORIES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</Select>
        <button type="submit" className={buttonClass("secondary")}>Filtrer</button>
      </form>
      {!topics.length ? (
        <EmptyState title={filters.q || filters.category || filters.filter ? "Aucun sujet ne correspond" : "Pas encore de sujet"} action={<Link href="/idees/entraide/nouveau" className={buttonClass()}>Ouvrir le premier</Link>}>
          Une question sur un écran, une astuce pour aller plus vite : lancez l&apos;échange.
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {topics.map((t) => (
            <li key={t.id}>
              <Card>
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <Link href={`/idees/entraide/${t.id}`} className="font-semibold text-fg hover:text-accent">
                      {t.pinned && <Pin className="mr-1 inline h-3.5 w-3.5 text-accent" aria-label="Épinglé" />}
                      <span className="font-medium text-muted">n°{t.number}</span> {t.title}
                    </Link>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                      <Badge tone={t.category === "astuce" ? "success" : t.category === "question" ? "info" : "neutral"}>{forumCategoryDef(t.category).label}</Badge>
                      {t.solved && <Badge tone="success"><CheckCircle2 className="mr-0.5 inline h-3 w-3" aria-hidden />Résolu</Badge>}
                      {t.locked && <Badge tone="neutral"><Lock className="mr-0.5 inline h-3 w-3" aria-hidden />Fermé</Badge>}
                      {t.hidden && <Badge tone="warning">Masqué</Badge>}
                      {t.ideaId && <Badge tone="info">Devenu une idée</Badge>}
                      {t.module && <span>{moduleLabel(t.module)}</span>}
                      <span>·</span><span>{t.authorName}, le {frDay(t.createdAt)}</span>
                    </div>
                  </div>
                  <div className="shrink-0 text-right text-xs text-muted"><span className="num block text-[17px] font-bold leading-tight text-fg">{t.replies}</span>réponse{t.replies > 1 ? "s" : ""}</div>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

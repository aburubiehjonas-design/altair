import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { MODULE_STATUS_LABEL, findModule } from "@/lib/modules/registry";
import { Badge, Card, PageHeader } from "@/components/ui/primitives";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  return { title: findModule((await params).slug)?.label ?? "Module" };
}

export default async function ModulePage({ params }: { params: Promise<{ slug: string }> }) {
  await requirePage();
  const m = findModule((await params).slug);
  if (!m) notFound();
  if (m.status !== "not_started" && m.href !== `/modules/${m.slug}`) redirect(m.href);
  return (
    <>
      <PageHeader eyebrow={`Module · Phase ${m.phase}`} title={m.label} description={m.summary} />
      <Card className="max-w-2xl">
        <div className="flex items-center gap-2"><Badge tone="neutral">{MODULE_STATUS_LABEL[m.status]}</Badge><span className="text-xs text-muted">Cahier des charges §{m.specSection}</span></div>
        <p className="mt-3 text-sm text-muted">Ce module n&apos;est pas encore développé. Il n&apos;affiche volontairement aucune donnée ni aucune action, afin de ne jamais présenter comme opérationnelle une fonctionnalité qui ne l&apos;est pas.</p>
        <p className="mt-2 text-sm text-muted">Sa conception détaillée figure dans <code className="text-fg">docs/modules/</code> et sa planification dans <code className="text-fg">ROADMAP.md</code>.</p>
      </Card>
    </>
  );
}

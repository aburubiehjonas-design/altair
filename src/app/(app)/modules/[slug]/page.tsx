import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import Link from "next/link";
import { MODULE_STATUS_HELP, MODULE_STATUS_LABEL, findModule, isModuleStarted } from "@/lib/modules/registry";
import { Badge, Card, PageHeader } from "@/components/ui/primitives";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  return { title: findModule((await params).slug)?.label ?? "Module" };
}

export default async function ModulePage({ params }: { params: Promise<{ slug: string }> }) {
  const s0 = await requirePage();
  const m = findModule((await params).slug);
  if (!m) notFound();
  if (isModuleStarted(m) && m.href !== `/modules/${m.slug}`) redirect(m.href);
  // Audit total v0.700 AX-02 (v0.702) : phase, § du cahier des charges et fichiers du dépôt réservés à l'admin ALTAIR.
  if (!s0.user.platformAdmin)
    return (
      <>
        <PageHeader title={m.label} meta={m.summary} />
        <Card className="max-w-2xl">
          <Badge tone="neutral">Pas encore disponible</Badge>
          <p className="mt-3 text-sm text-muted">
            Ce module n&apos;est pas encore ouvert. Il n&apos;affiche volontairement aucune donnée ni aucune action,
            afin de ne jamais présenter comme opérationnelle une fonctionnalité qui ne l&apos;est pas.
          </p>
          <p className="mt-3 text-sm">
            <Link href="/" className="text-accent hover:underline">
              Retour à l&apos;accueil
            </Link>
          </p>
        </Card>
      </>
    );
  return (
    <>
      <PageHeader eyebrow={`Module · Phase ${m.phase}`} title={m.label} meta={m.summary} />
      <Card className="max-w-2xl">
        <div className="flex items-center gap-2">
          <Badge tone="neutral" title={MODULE_STATUS_HELP[m.status]}>
            {MODULE_STATUS_LABEL[m.status]}
          </Badge>
          <span className="text-xs text-muted">Cahier des charges §{m.specSection}</span>
        </div>
        <p className="mt-3 text-sm text-muted">
          Ce module n&apos;est pas encore développé. Il n&apos;affiche volontairement aucune donnée ni aucune action,
          afin de ne jamais présenter comme opérationnelle une fonctionnalité qui ne l&apos;est pas.
        </p>
        <p className="mt-2 text-sm text-muted">
          Sa conception détaillée figure dans <code className="text-fg">docs/modules/</code> et sa planification dans{" "}
          <code className="text-fg">ROADMAP.md</code>.
        </p>
        <p className="mt-3 text-sm">
          <Link href="/modules" className="text-accent hover:underline">
            Voir l&apos;état de tous les modules
          </Link>
        </p>
      </Card>
    </>
  );
}

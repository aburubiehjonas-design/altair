import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { PosterError, getPoster, posterLogo } from "@/lib/services/posters";
import { PageHeader } from "@/components/ui/primitives";
import { FormatsBoard } from "./board";

export const metadata: Metadata = { title: "Tous les formats" };

/** Un visuel, tous les formats (v0.405) : story, carré, portrait, Facebook, Google, A4 et A6, d'un clic. */
export default async function PosterFormatsPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("marketing.view");
  const { id } = await params;
  const p = await getPoster(s.ctx, id).catch((e) => { if (e instanceof PosterError) notFound(); throw e; });
  const logo = p.style.logo ? await posterLogo(s.ctx, p.establishmentId) : null;
  return (
    <>
      <PageHeader eyebrow="Affichage" title={p.title} description="Le même visuel, prêt pour chaque réseau et pour l'impression."
        actions={<Link href={`/affichage/${p.id}`} className="inline-flex h-11 items-center gap-1.5 rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:bg-surface-2 lg:h-9"><ArrowLeft size={16} aria-hidden />Modifier</Link>} />
      <FormatsBoard id={p.id} establishmentId={p.establishmentId} title={p.title} fields={p.fields} style={p.style}
        photoUrl={p.photoMediaId && p.style.photo !== "aucune" ? `/media/${p.photoMediaId}` : null}
        bgUrl={p.backgroundId ? `/affichage/fond/${p.backgroundId}?e=${p.establishmentId}` : null}
        logoUrl={logo ? `/affichage/logo?e=${p.establishmentId}&v=${logo.data.length}` : null}
        canManage={hasPermission(s.ctx, "marketing.manage")} />
    </>
  );
}

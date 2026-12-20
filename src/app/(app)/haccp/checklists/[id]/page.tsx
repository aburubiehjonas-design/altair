import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { requirePage } from "@/lib/auth/session";
import { HaccpError } from "@/lib/haccp/errors";
import { getChecklistTemplate } from "@/lib/services/haccp/haccp-routines";
import { PageHeader } from "@/components/ui/primitives";
import { ChecklistFillForm } from "../fill-form";

export const metadata: Metadata = { title: "Remplir une liste de contrôle" };

export default async function FillChecklistPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("haccp.record");
  const { id } = await params;
  let t;
  try {
    t = await getChecklistTemplate(s.ctx, id);
  } catch (e) {
    if (e instanceof HaccpError || e instanceof PermissionDeniedError) notFound();
    throw e;
  }
  if (t.archivedAt) notFound();
  return (
    <div className="mx-auto max-w-xl md:max-w-3xl">
      <PageHeader
        eyebrow="ALTAIR HACCP · Liste de contrôle"
        title={t.name}
        description="Répondez à chaque point. L'heure et votre nom sont enregistrés à la validation."
      />
      <ChecklistFillForm
        templateId={t.id}
        items={t.items}
        photoItems={t.photoItems ?? []}
        establishmentId={t.establishmentId}
        name={t.name}
      />
    </div>
  );
}

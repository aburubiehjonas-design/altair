import { RestaurantFiche } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { requirePage } from "@/lib/auth/session";
import { HaccpError } from "@/lib/haccp/errors";
import { checklistDoneToday, getChecklistTemplate } from "@/lib/services/haccp/haccp-listes-controle";
import { Alert, PageHeader } from "@/components/ui/primitives";
import { heureParis } from "@/lib/format/heure-paris";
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
  const faite = await checklistDoneToday(s.ctx, t.id);
  return (
    <div className="max-w-xl md:max-w-3xl">
      <RestaurantFiche id={t.establishmentId} />
      <PageHeader
        eyebrow="ALTAIR HACCP · Liste de contrôle"
        title={t.name}
        description="Répondez à chaque point. L'heure et votre nom sont enregistrés à la validation."
      />
      {faite && (
        <div className="mb-4" data-checklist-faite>
          <Alert
            tone="info"
            title={`Déjà remplie aujourd'hui à ${heureParis(faite.doneAt.getTime())} par ${faite.by}.`}
          >
            La remplir à nouveau ajoute un deuxième passage au registre.{" "}
            <Link href={`/haccp/checklists/resultats/${faite.id}`} className="font-semibold underline">
              Voir ce passage
            </Link>
          </Alert>
        </div>
      )}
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

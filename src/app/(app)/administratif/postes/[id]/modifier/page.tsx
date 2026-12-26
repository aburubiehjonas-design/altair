import { RestaurantFiche } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { getJobSheet } from "@/lib/services/administratif/administratif-postes";
import { NotFoundError } from "@/lib/errors";
import { loadScope } from "../../../../scope-data";
import { AdminShell } from "../../../admin-shell";
import { formChoices } from "../../form-data";
import { SheetForm } from "../../sheet-form";

export const metadata: Metadata = { title: "Administratif · Modifier la fiche de poste" };

export default async function EditSheetPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("compliance.manage");
  const sheet = await getJobSheet(s.ctx, (await params).id).catch((e) => {
    if (e instanceof NotFoundError || e instanceof PermissionDeniedError) notFound();
    throw e;
  });
  const [scope, choices] = await Promise.all([
    loadScope(s.ctx, { e: sheet.establishmentId }, { allowAll: false }),
    formChoices(s.ctx, sheet.establishmentId, sheet.id),
  ]);
  return (
    <AdminShell
      path="/administratif/postes"
      title={`Modifier : ${sheet.title}`}
      description="Si le texte change, la fiche passe à la version suivante et se signe de nouveau."
      est={{ id: sheet.establishmentId }}
      ests={scope.establishments}
    >
      <RestaurantFiche id={sheet.establishmentId} />
      <SheetForm
        draft={{
          id: sheet.id,
          title: sheet.title,
          team: sheet.team,
          positions: sheet.positions,
          mission: sheet.mission,
          sections: sheet.sections,
          pdfName: sheet.pdfName,
        }}
        mode={sheet.pdfName ? "pdf" : "ecrire"}
        establishmentId={sheet.establishmentId}
        teams={choices.teams}
        positions={choices.positions}
      />
    </AdminShell>
  );
}

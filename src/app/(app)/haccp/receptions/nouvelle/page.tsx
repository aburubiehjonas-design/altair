import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { receptionChoices } from "@/lib/services/haccp";
import { RECEPTION_CATEGORIES } from "@/lib/haccp/rules";
import { todayParis } from "@/lib/web/scope";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { EstablishmentPicker } from "../../ui";
import { ReceptionForm } from "../reception-form";

export const metadata: Metadata = { title: "Contrôle à réception" };

export default async function NewReceptionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("haccp.record");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const choices = await receptionChoices(s.ctx);
  return (
    <div className="max-w-2xl">
      <PageHeader eyebrow="ALTAIR HACCP" title="Contrôle à réception"
        description="À la livraison : température des produits frais et surgelés, DLC, emballage et étiquetage. Chaque catégorie indique son seuil et sa source (arrêté, valeur de référence ou étiquette du fabricant)."
        actions={<EstablishmentPicker action="/haccp/receptions/nouvelle" establishments={scope.establishments} selected={est?.id ?? ""} />} />
      {!est ? <EmptyState title="Aucun établissement accessible" /> : (
        <ReceptionForm establishmentId={est.id} suppliers={choices.suppliers} items={choices.items} categories={RECEPTION_CATEGORIES} today={todayParis()} />
      )}
    </div>
  );
}

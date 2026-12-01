import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { listEstablishments } from "@/lib/services/structure";
import { SetMenuError, getSetMenu } from "@/lib/services/set-menus";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Card, PageHeader } from "@/components/ui/primitives";
import { deleteSetMenuAction } from "../actions";
import { SetMenuForm } from "../set-menu-form";
import { menuToForm, recipeChoices } from "../menu-data";

export const metadata: Metadata = { title: "Menu prédéfini" };

export default async function EditSetMenuPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("quotes.manage");
  const { id } = await params;
  const m = await getSetMenu(s.ctx, id).catch((e) => { if (e instanceof SetMenuError) notFound(); throw e; });
  const ests = (await listEstablishments(s.ctx)).map((r) => ({ id: r.e.id, name: r.e.name }));
  return (
    <>
      <PageHeader eyebrow="ALTAIR Commercial" title={m.name} description="Les devis déjà faits avec ce menu ne changent pas : seules les prochaines propositions reprennent vos modifications." />
      <SetMenuForm id={m.id} initial={menuToForm(m)} establishments={ests} recipes={await recipeChoices(s.ctx)} today={todayParis()} />
      <Card className="mt-6">
        <ActionForm action={deleteSetMenuAction} hidden={{ id: m.id }} submit="Supprimer ce menu" confirm={`Supprimer le menu « ${m.name} » ? Les devis existants ne changent pas.`}
          buttonClass="inline-flex h-11 items-center rounded-[10px] border border-danger/25 px-3 text-sm font-semibold text-danger hover:bg-danger/8 lg:h-9" />
      </Card>
    </>
  );
}

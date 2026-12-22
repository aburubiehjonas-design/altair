import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getXhsProfile } from "@/lib/services/marketing/xiaohongshu";
import { XhsNotLinked, xhsScope, type SP } from "@/components/xiaohongshu/shared";
import { XhsSettingsForm } from "@/components/xiaohongshu/settings-form";
import { Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Automatique · Xiaohongshu" };
export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await requirePage("marketing.view");
  const { est, picker } = await xhsScope(s, await searchParams, "/xiaohongshu/automatique");
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const p = await getXhsProfile(s.ctx, est.id);
  return (
    <>
      <PageHeader
        title="Automatique"
        description="Ce qui se prépare sans vous. Rien ne part sans votre accord."
        actions={picker}
      />
      <XhsNotLinked linked={p.linked} name={est.name} />
      <Card className="max-w-3xl">
        <CardTitle>Ce qu&apos;ALTAIR prépare tout seul pour {est.name}</CardTitle>
        <XhsSettingsForm
          establishmentId={est.id}
          manage={hasPermission(s.ctx, "marketing.manage")}
          toggles={[
            {
              key: "autoPhotos",
              label: "2 publications par semaine",
              hint: "Mardi et vendredi à 18 h 30, avec une photo jamais utilisée de Mes photos. Jamais un jour de fermeture. À valider.",
              on: p.autoPhotos,
            },
            {
              key: "autoClosures",
              label: "Fermetures exceptionnelles",
              hint: "Dès qu'une fermeture est enregistrée dans ALTAIR, annoncée 3 jours avant. À valider.",
              on: p.autoClosures,
            },
            {
              key: "autoMenus",
              label: "Nouveaux menus",
              hint: "Dès qu'un menu est ajouté dans ALTAIR. À valider.",
              on: p.autoMenus,
            },
            {
              key: "autoInstagram",
              label: "Reprendre mes publications Instagram",
              hint: "Mêmes photos, avec un texte chinois adapté. À valider.",
              on: p.autoInstagram,
            },
            {
              key: "remindPublish",
              label: "Sonner à l'heure de publier",
              hint: "Notification sur le téléphone, publication prête en trois gestes.",
              on: p.remindPublish,
            },
            {
              key: "remindComments",
              label: "Rappeler de lire les commentaires",
              hint: "2 heures, 1 jour et 3 jours après chaque publication, jamais la nuit.",
              on: p.remindComments,
            },
          ]}
        />
      </Card>
    </>
  );
}

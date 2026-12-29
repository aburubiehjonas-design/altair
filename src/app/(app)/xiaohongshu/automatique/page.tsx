import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getXhsProfile, xhsPhotosManquantes } from "@/lib/services/marketing/xiaohongshu";
import { XhsNotLinked, xhsScope, type SP } from "@/components/xiaohongshu/shared";
import { XhsSettingsForm } from "@/components/xiaohongshu/settings-form";
import { Alert, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Automatique · Xiaohongshu" };
export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await requirePage("marketing.view");
  const { est, picker } = await xhsScope(s, await searchParams, "/xiaohongshu/automatique");
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const [p, empty] = await Promise.all([getXhsProfile(s.ctx, est.id), xhsPhotosManquantes(s.ctx, est.id)]);
  return (
    <>
      <PageHeader
        title="Automatique"
        description="ALTAIR écrit en chinois, choisit la photo et fait sonner votre téléphone à l'heure. Xiaohongshu réserve la publication par un logiciel aux applications qu'il a choisies : le dernier geste reste le vôtre."
        actions={picker}
      />
      <XhsNotLinked linked={p.linked} name={est.name} />
      {empty && (
        <div className="mb-4" data-xhs-out-of-photos>
          <Alert
            tone="warning"
            title={
              empty === "aucune"
                ? "Aucune photo de ce restaurant dans Mes photos : ALTAIR ne prépare rien, il en faut au moins une."
                : "Toutes vos photos ont servi : plus rien ne se prépare les jours choisis."
            }
          >
            <Link href={`/instagram/photos?e=${est.id}`} className="underline">
              Ajouter des photos
            </Link>
          </Alert>
        </div>
      )}
      <Card className="max-w-3xl">
        <CardTitle>Ce qu&apos;ALTAIR prépare tout seul pour {est.name}</CardTitle>
        <XhsSettingsForm
          establishmentId={est.id}
          manage={hasPermission(s.ctx, "marketing.manage")}
          rhythm={{ weekdays: p.autoWeekdays, time: p.autoTime }}
          toggles={[
            {
              key: "autoPhotos",
              label: "Publier les jours choisis",
              hint: "Avec une photo jamais utilisée de Mes photos. Jamais un jour de fermeture.",
              on: p.autoPhotos,
            },
            {
              key: "autoClosures",
              label: "Fermetures exceptionnelles",
              hint: "Dès qu'une fermeture est enregistrée dans ALTAIR, annoncée 3 jours avant, à 11 h.",
              on: p.autoClosures,
            },
            {
              key: "autoMenus",
              label: "Nouveaux menus",
              hint: "Dès qu'un menu est ajouté dans ALTAIR.",
              on: p.autoMenus,
            },
            {
              key: "autoInstagram",
              label: "Reprendre mes publications Instagram",
              hint: "Mêmes photos, avec un texte chinois adapté.",
              on: p.autoInstagram,
            },
            {
              key: "autoReady",
              label: "Prêtes sans validation",
              hint: "Rien à relire avant : la publication est prête et le téléphone sonne. Sinon, chacune attend votre accord.",
              on: p.autoReady,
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

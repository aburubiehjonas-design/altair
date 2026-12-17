import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { emptyContent, isTemplate, templateLabel } from "@/lib/studio/rules";
import { getBrand, studioSources } from "@/lib/services/marketing/studio";
import { todayParis } from "@/lib/web/scope";
import { PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { StudioEditor } from "../editor";

export const metadata: Metadata = { title: "Nouveau visuel" };

export default async function NewVisualPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.manage");
  const sp = await searchParams;
  if (!isTemplate(sp.m)) redirect("/studio");
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) redirect("/studio");
  const today = todayParis();
  const [brand, sources] = await Promise.all([getBrand(s.ctx, est.id), studioSources(s.ctx, est.id, today)]);
  const c = emptyContent(sp.m);
  // Idées de contenu (Réseaux sociaux) : plat d'une fiche technique avec sa photo, ou moment de l'année, déjà remplis.
  const fiche =
    sp.m === "plat" && typeof sp.fiche === "string" ? sources.recipes.find((r) => r.id === sp.fiche) : undefined;
  const data: Record<string, unknown> = { ...c.data };
  if (fiche) Object.assign(data, { name: fiche.name, price: fiche.priceTtc });
  if (sp.m === "evenement" && typeof sp.titre === "string")
    Object.assign(data, {
      title: sp.titre.slice(0, 80),
      ...(typeof sp.texte === "string" ? { description: sp.texte.slice(0, 300) } : {}),
    });
  return (
    <>
      <PageHeader eyebrow={`Studio · ${est.name}`} title={`Nouveau visuel : ${templateLabel(sp.m).toLowerCase()}`} />
      <StudioEditor
        id={null}
        establishmentId={est.id}
        template={sp.m}
        format={sp.m === "evenement" ? "portrait" : "carre"}
        content={data as typeof c.data}
        caption={null}
        photoUrl={fiche?.photoUrl ?? null}
        logoUrl={brand.hasLogo ? `/studio/logo/${est.id}` : null}
        brand={brand}
        recipes={sources.recipes}
        reviews={sources.reviews}
        media={sources.media}
        canManage
        today={today}
      />
    </>
  );
}

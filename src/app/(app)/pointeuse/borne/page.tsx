import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { kioskRoster } from "@/lib/services/clock";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "../../haccp/ui";
import { Kiosk } from "./kiosk";
import { KioskQr } from "./qr";

export const metadata: Metadata = { title: "Borne de pointage" };

export default async function KioskPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("clock.kiosk");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const r = est ? await kioskRoster(s.ctx, est.id) : null;
  return (
    <>
      <PageHeader eyebrow="ALTAIR Pointeuse" title="Borne de pointage" description="Touchez votre nom, choisissez Arrivée, Pause ou Départ, puis tapez votre code. Laissez cette page ouverte sur la tablette de l'établissement (sur iPad : Partager, puis « Sur l'écran d'accueil » pour l'ouvrir en plein écran)."
        actions={<EstablishmentPicker action="/pointeuse/borne" establishments={scope.establishments} selected={est?.id ?? ""} />} />
      {!est || !r ? <EmptyState title="Aucun établissement accessible" /> : <Kiosk key={est.id} establishmentId={est.id} establishmentName={r.establishment.name} initial={r.people} />}
      {est && r && <KioskQr key={`qr-${est.id}`} establishmentId={est.id} />}
    </>
  );
}

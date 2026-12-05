import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { kioskBoard } from "@/lib/services/emargement";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "../../haccp/ui";
import { ShiftKiosk } from "./shift-kiosk";
import { KioskQr } from "./qr";

export const metadata: Metadata = { title: "Borne de pointage" };

export default async function KioskPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("clock.kiosk");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const r = est ? await kioskBoard(s.ctx, est.id) : null;
  return (
    <>
      <PageHeader eyebrow="ALTAIR Pointeuse" title="Borne de pointage" description="Chacun touche sa carte, « Commencer mon shift » ou « Terminer mon shift », puis signe au doigt : pas de code à retenir, pas de photo (sauf option activée sur une tablette appairée, réglage Tablettes). Laissez cette page ouverte sur la tablette de l'établissement (sur iPad : Partager, puis « Sur l'écran d'accueil » pour l'ouvrir en plein écran)."
        actions={<EstablishmentPicker action="/pointeuse/borne" establishments={scope.establishments} selected={est?.id ?? ""} />} />
      {!est || !r ? <EmptyState title="Aucun établissement accessible" /> : <ShiftKiosk key={est.id} photo={!!s.tablet?.device.photoOnPunch} establishmentId={est.id} establishmentName={r.establishment.name} initial={{ cards: r.cards, late: r.late, syncedAt: r.syncedAt }} />}
      {est && r && <KioskQr key={`qr-${est.id}`} establishmentId={est.id} />}
    </>
  );
}

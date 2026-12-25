import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { kioskBoard } from "@/lib/services/team/emargement";
import Link from "next/link";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { CURRENT_RELEASE } from "@/lib/releases";
import { ShiftKiosk } from "./shift-kiosk";
import { ANCIENNES_ACTIONS } from "./compat";
import { KioskQr } from "./qr";
import { KeepAwake } from "@/components/pwa/keep-awake";

export const metadata: Metadata = { title: "Borne de pointage" };

export default async function KioskPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("clock.kiosk");
  const sp0 = await searchParams;
  const scope = await loadScope(s.ctx, sp0, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const r = est ? await kioskBoard(s.ctx, est.id) : null;
  const sp = sp0;
  // Mode borne (v0.431, audit R-02) : depuis le menu, la borne cache le menu et la barre du haut, comme sur une tablette reliée.
  if (sp.plein === "1" && est && r)
    return (
      <div className="fixed inset-0 z-[60] overflow-y-auto bg-canvas p-3 sm:p-4" data-kiosk-full>
        <KeepAwake />
        <div className="mb-2 flex justify-end print:hidden">
          <Link
            href={`/pointeuse/borne?e=${est.id}`}
            className="inline-flex h-11 items-center rounded-full border border-border bg-surface px-4 text-sm font-semibold text-muted hover:text-fg"
          >
            Quitter le mode borne
          </Link>
        </div>
        <ShiftKiosk
          key={est.id}
          establishmentId={est.id}
          establishmentName={r.establishment.name}
          initial={{ cards: r.cards, day: r.day, syncedAt: r.syncedAt, photoMode: r.photoMode }}
          version={CURRENT_RELEASE.version}
          compat={ANCIENNES_ACTIONS}
        />
        <KioskQr key={`qr-${est.id}`} establishmentId={est.id} />
      </div>
    );
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Borne de pointage"
        description="Chacun touche sa carte, commence ou termine son shift et signe au doigt. Pas de code."
        actions={
          <>
            <EstablishmentPicker
              action="/pointeuse/borne"
              establishments={scope.establishments}
              selected={est?.id ?? ""}
            />
            {est && r && (
              <Link
                href={`/pointeuse/borne?e=${est.id}&plein=1`}
                className="inline-flex h-11 items-center rounded-full bg-accent px-5 text-sm font-semibold text-white shadow-xs hover:opacity-90"
                data-kiosk-full-link
              >
                Mode borne
              </Link>
            )}
          </>
        }
      />
      {!est || !r ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <ShiftKiosk
          key={est.id}
          establishmentId={est.id}
          establishmentName={r.establishment.name}
          initial={{ cards: r.cards, day: r.day, syncedAt: r.syncedAt, photoMode: r.photoMode }}
          version={CURRENT_RELEASE.version}
          compat={ANCIENNES_ACTIONS}
        />
      )}
      {est && r && <KioskQr key={`qr-${est.id}`} establishmentId={est.id} />}
    </>
  );
}

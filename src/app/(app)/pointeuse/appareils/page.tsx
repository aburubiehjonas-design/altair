import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { DevicesPanel } from "../../tablettes/devices-panel";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";

export const metadata: Metadata = { title: "Tablettes et téléphones de pointage" };

/** Tablettes et téléphones de pointage (v0.202) : appareils qui n'ouvrent que ce module, directement, sans code ni salarié. */
export default async function DevicesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("clock.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Tablettes et téléphones de pointage"
        description="Un appareil relié ici ouvre directement la borne, sans mot de passe ni accès au reste d'ALTAIR."
        actions={
          <EstablishmentPicker
            action="/pointeuse/appareils"
            establishments={scope.establishments}
            selected={est?.id ?? ""}
          />
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <DevicesPanel ctx={s.ctx} mode="pointeuse" establishmentId={est.id} placeholder="Entrée du personnel" />
      )}
    </>
  );
}

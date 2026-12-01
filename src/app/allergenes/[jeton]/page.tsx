import type { Metadata } from "next";
import { AltairMark } from "@/components/brand/logo";
import { publicAllergenMenu } from "@/lib/services/allergen-matrix";
import { AllergenFilter } from "./filter";

export const metadata: Metadata = { title: "Allergènes de la carte", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function PublicAllergensPage({ params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  const info = await publicAllergenMenu(jeton);
  return (
    <main className="mx-auto min-h-dvh w-full max-w-2xl px-4 py-8">
      {!info ? (
        <div className="rounded-2xl border border-border bg-surface p-6 text-sm" role="alert">Cette page n&apos;est plus disponible. Demandez la liste des allergènes au personnel.</div>
      ) : (
        <>
          <header className="mb-6">
            <p className="text-xs uppercase tracking-wide text-muted">Allergènes de la carte</p>
            <h1 className="mt-1 text-2xl font-semibold text-fg">{info.establishmentName}</h1>
            <p className="mt-1 text-sm text-muted">
              Les 14 allergènes à déclaration obligatoire, plat par plat.
              {info.updatedAt ? ` Mise à jour le ${info.updatedAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" })}.` : ""}
            </p>
          </header>
          <AllergenFilter dishes={info.dishes} />
          <p className="mt-6 text-xs text-muted">Une recette ou un fournisseur peut changer : en cas d&apos;allergie, signalez-la toujours au personnel avant de commander. « Traces » = peut contenir.</p>
          <p className="mt-6 flex items-center gap-2 text-[11px] text-muted"><AltairMark className="h-4 w-4" /> Page tenue à jour par le restaurant avec ALTAIR.</p>
        </>
      )}
    </main>
  );
}

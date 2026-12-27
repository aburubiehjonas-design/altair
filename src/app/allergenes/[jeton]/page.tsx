import type { Metadata } from "next";
import { AltairMark } from "@/components/brand/logo";
import { publicAllergenMenu } from "@/lib/services/haccp/allergen-matrix";
import { AllergenFilter } from "./filter";
import { dateFr } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Allergènes de la carte", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function PublicAllergensPage({ params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  const info = await publicAllergenMenu(jeton);
  return (
    <main className="mx-auto min-h-dvh w-full max-w-2xl px-4 py-8">
      {!info ? (
        <div
          className="rounded-[var(--radius-card)] border border-border bg-surface p-6 text-sm text-muted shadow-xs"
          role="alert"
        >
          Cette page n&apos;est plus disponible. Demandez la liste des allergènes au personnel.
        </div>
      ) : (
        <>
          <header className="mb-6">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Allergènes de la carte</p>
            <h1 className="mt-2 text-h2 font-bold leading-tight tracking-[-0.025em] text-fg">
              {info.establishmentName}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Les 14 allergènes à déclaration obligatoire, plat par plat.
              {info.updatedAt
                ? ` Mise à jour le ${dateFr({ timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" }).format(info.updatedAt)}.`
                : ""}
            </p>
          </header>
          <AllergenFilter dishes={info.dishes} />
          <p className="mt-6 text-xs leading-relaxed text-muted">
            Une recette ou un fournisseur peut changer&nbsp;: en cas d&apos;allergie, signalez-la toujours au personnel
            avant de commander. «&nbsp;Traces&nbsp;» = peut contenir.
          </p>
          <p className="mt-6 flex items-center gap-2 text-xs text-muted">
            <AltairMark className="h-4 w-4" /> Page tenue à jour par le restaurant avec ALTAIR.
          </p>
        </>
      )}
    </main>
  );
}

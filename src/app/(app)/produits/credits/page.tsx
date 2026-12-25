import type { Metadata } from "next";
import { hasPermission } from "@/lib/auth/permissions";
import { requirePage } from "@/lib/auth/session";
import { storedPhotoCredits } from "@/lib/services/purchasing/product-photo-store";
import { ModuleHeader } from "@/components/purchasing/module-header";

export const metadata: Metadata = { title: "Crédits des photos" };

/** Auteur et licence de chaque photo de produit affichée (Wikimedia Commons), obligatoires pour les licences CC BY et CC BY-SA. */
export default async function PhotoCreditsPage() {
  const s = await requirePage("purchases.view");
  const credits = await storedPhotoCredits();
  return (
    <>
      <ModuleHeader
        title="Crédits des photos"
        back={hasPermission(s.ctx, "stock.view") ? "/achats/catalogue" : "/achats/accueil"}
      />
      {!credits.length ? (
        <p className="text-sm text-muted">Aucune photo affichée pour l&apos;instant.</p>
      ) : (
        <ul className="divide-y divide-border rounded-2xl border border-border bg-surface">
          {credits.map(({ word, credit }) => (
            <li
              key={word}
              className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 text-sm"
              data-photo-credit={word}
            >
              <span className="font-semibold first-letter:uppercase">{word}</span>
              <span className="text-muted">
                <a
                  href={`https://commons.wikimedia.org/wiki/File:${encodeURIComponent(credit.file)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:underline"
                >
                  {credit.author}
                </a>
                {" · "}
                {credit.licenseUrl ? (
                  <a href={credit.licenseUrl} target="_blank" rel="noopener noreferrer" className="hover:underline">
                    {credit.license}
                  </a>
                ) : (
                  credit.license
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 text-xs text-muted">
        Photos issues de Wikimedia Commons, utilisées selon leur licence ; la plupart sont modifiées par ALTAIR (fond
        retiré, recadrage), sous la même licence. Illustrations de secours : Microsoft Fluent Emoji (licence MIT).
      </p>
    </>
  );
}

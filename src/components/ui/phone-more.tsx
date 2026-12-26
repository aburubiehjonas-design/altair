"use client";

import { useRetrouve } from "@/lib/web/retrouve";

/**
 * Longue liste au téléphone (audit design D-06, v0.754) : sous 640 px, seules les 20 premières lignes s'affichent, puis un
 * bouton « Afficher les N suivantes » montre le reste. Rien n'est retiré : à partir de 640 px tout est visible et le bouton
 * disparaît. Les lignes visées sont les enfants directs d'une liste (<li>) ou d'un corps de tableau (<tr>) placés dans le
 * bloc. Règles dans globals.css ([data-phone-more]) ; repli tablette dans haccp.css.
 */
export function PhoneMore({
  count,
  step = PHONE_MORE_STEP,
  tablet = false,
  partout = false,
  ouvert = false,
  children,
}: {
  count: number;
  /** 20 par défaut ; 10 pour des lignes hautes (journal d'activité) ; 5 pour des cartes, 3 pour des cartes hautes (affiches). Doit exister dans globals.css. */
  step?: 3 | 5 | 10 | 20;
  /** Replie aussi la liste sur tablette, jusqu'à 1200 px (registres HACCP de plusieurs centaines de lignes). */
  tablet?: boolean;
  /** Replie la liste sur tous les écrans (audit 360° C01-052 : 12 800 px de haut à l'ordinateur). À l'impression, tout sort. */
  partout?: boolean;
  /** Dépliée d'office : un lien vise une ligne plus bas que les premières. */
  ouvert?: boolean;
  children: React.ReactNode;
}) {
  const [touche, setOpen] = useRetrouve(`plus-${step}-${count}`, false);
  const open = touche || ouvert;
  const rest = count - step;
  return (
    <div
      data-phone-more={open || rest <= 0 ? "open" : "closed"}
      data-step={step}
      data-more-tablet={tablet || partout ? "" : undefined}
      data-more-partout={partout ? "" : undefined}
    >
      {children}
      {rest > 0 && !open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={`flex min-h-12 w-full items-center justify-center border-t border-border px-4 text-sm font-semibold text-accent touch-manipulation print:hidden ${partout ? "" : tablet ? "min-[1200px]:hidden" : "sm:hidden"}`}
        >
          Afficher {rest > 1 ? `les ${rest} suivantes` : "la suivante"}
        </button>
      )}
    </div>
  );
}

/** Nombre de lignes montrées d'abord au téléphone (doit rester égal au n+21 de globals.css). */
export const PHONE_MORE_STEP = 20;

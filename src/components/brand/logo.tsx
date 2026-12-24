import { Img } from "@/components/ui/img";
/**
 * Logo ALTAIR du porteur (05/12/2026) : l'aigle blanc au trait rouge dans son carré bleu marine, et le mot « ALTAIR ».
 * Dessin vectoriel tiré du fichier fourni (public/brand/altair-mark.svg, altair-wordmark.svg, altair-logo.svg).
 */
export function AltairMark({ className = "h-8 w-8", title = "ALTAIR" }: { className?: string; title?: string }) {
  return (
    <Img src="/brand/altair-mark.svg" width={96} height={89} alt={title} className={`object-contain ${className}`} />
  );
}

/**
 * Carré + mot « ALTAIR ». Le mot est dessiné par un masque CSS rempli de la couleur du texte (`text-accent` :
 * bleu marine du logo ; clair sur les bandeaux « encre »). `compact` : le carré seul. `repliable` : le mot disparaît quand la
 * colonne de l'application est réduite aux icônes (menu seulement : ailleurs, le choix du menu ne doit rien masquer).
 */
export function AltairWordmark({
  compact = false,
  repliable = false,
  className = "",
}: {
  compact?: boolean;
  repliable?: boolean;
  className?: string;
}) {
  return (
    <span className={`flex items-center gap-2.5 text-accent [.ink_&]:text-fg ${className}`}>
      <AltairMark className="h-9 w-9 shrink-0" title={compact ? "ALTAIR" : ""} />
      {!compact && (
        <span
          role="img"
          aria-label="ALTAIR"
          data-wordmark
          className={`${repliable ? "nav-label " : ""}block h-[19px] w-[110px] shrink-0 bg-current [mask:url(/brand/altair-wordmark.svg)_center/contain_no-repeat] [-webkit-mask:url(/brand/altair-wordmark.svg)_center/contain_no-repeat]`}
        />
      )}
    </span>
  );
}

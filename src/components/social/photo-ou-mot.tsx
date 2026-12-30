import type { ComponentProps } from "react";
import type { Img } from "@/components/ui/img";
import { ImgOr } from "@/components/ui/img-or";

/** Photo de Marketing : un fichier abîmé ou une photo qui n'arrive pas le dit, au lieu d'un cadre vide (C04-461). */
export function PhotoOuMot({ className = "", ...props }: ComponentProps<typeof Img> & { src: string }) {
  return (
    <ImgOr
      {...props}
      className={className}
      fallback={
        <span
          role="img"
          aria-label={props.alt ? `${props.alt} : photo illisible` : "Photo illisible"}
          className={`grid place-items-center bg-surface-3 text-center text-xs text-muted ${className}`}
          data-photo-illisible
        >
          Photo illisible
        </span>
      }
    />
  );
}

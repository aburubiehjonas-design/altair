"use client";
import { CopyButton } from "@/components/ui/copy-button";
import { ShareButton } from "@/components/ui/share-button";
import { buttonClass } from "@/components/ui/primitives";

/** Horaires publiés d'une personne, à lui envoyer par SMS ou messagerie : ALTAIR n'envoie rien lui-même (tour 232). */
export function PartagerHoraires({
  texte,
  valide = false,
}: {
  texte: string;
  /** Heures validées d'un service fait, et non les horaires à venir (tour 233). */
  valide?: boolean;
}) {
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-4" data-partager-horaires>
      <ShareButton text={texte} className={buttonClass("secondary", "sm")}>
        {valide ? "Partager ses heures validées" : "Partager ses horaires"}
      </ShareButton>
      <CopyButton text={texte} label={valide ? "Copier ses heures validées" : "Copier ses horaires"} haut />
    </div>
  );
}

import { cn } from "@/components/ui/cn";

/** Pastille du compte : la photo si la personne en a mis une, sinon ses initiales. Décorative : le nom est écrit à côté. */
export function Avatar({
  initials,
  photo,
  className,
}: {
  initials: string;
  /** Adresse de la photo (`photoUrl`), ou null. */
  photo?: string | null;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative grid shrink-0 place-items-center overflow-hidden rounded-full bg-accent font-bold text-white",
        className,
      )}
    >
      {initials}
      {/* eslint-disable-next-line @next/next/no-img-element -- petite image privée, déjà réduite à 256 px */}
      {photo && <img src={photo} alt="" className="absolute inset-0 h-full w-full object-cover" data-photo />}
    </span>
  );
}

export const photoUrl = (userId: string, photoAt: Date | null) =>
  photoAt ? `/profil/photo?v=${userId.slice(0, 8)}${photoAt.getTime()}` : null;

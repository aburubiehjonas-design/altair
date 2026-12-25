import { cn } from "@/components/ui/cn";

/** Bouton de 44 px (doigt) des pages Administratif, pour un lien ou un bouton ; sans état, lu côté serveur et navigateur. */
export const linkButton = (tone: "primary" | "secondary" = "secondary", className?: string) =>
  cn(
    "inline-flex h-11 items-center justify-center gap-2 rounded-btn px-4 text-sm font-semibold",
    tone === "primary"
      ? "bg-accent text-white shadow-accent hover:bg-accent-strong"
      : "border border-border bg-surface text-fg hover:border-border-strong hover:bg-surface-2",
    className,
  );

/** Un choix parmi plusieurs (modèle de fiche, prestataire à compléter) : une pastille, plus légère qu'un bouton d'action. */
export const choiceLink = (chosen = false) =>
  cn(
    "inline-flex h-11 max-w-full items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium lg:h-9",
    chosen
      ? "border-accent bg-accent text-white"
      : "border-border bg-surface text-fg hover:border-border-strong hover:bg-surface-2",
  );

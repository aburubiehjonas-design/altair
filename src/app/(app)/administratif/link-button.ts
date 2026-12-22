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

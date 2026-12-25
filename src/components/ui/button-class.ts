import { cn } from "./cn";

/** À part de `primitives.tsx` : la fenêtre de confirmation, présente sur chaque écran, n'embarque que ces classes. */
export type Variant = "primary" | "secondary" | "ghost" | "danger";
const variants: Record<Variant, string> = {
  primary: "bg-accent text-white shadow-accent hover:bg-accent-strong",
  secondary: "border border-border bg-surface text-fg shadow-xs hover:border-border-strong hover:bg-surface-2",
  ghost: "text-muted hover:bg-surface-2 hover:text-fg",
  danger: "bg-danger text-white shadow-xs hover:brightness-110",
};
/** Bouton du design system : 40 px (md) ou 32 px (sm), rayon 10 px, libellé en 14/13 px demi-gras. */
export const buttonClass = (variant: Variant = "primary", size: "sm" | "md" = "md") =>
  cn(
    "inline-flex select-none items-center justify-center gap-2 rounded-btn font-semibold tracking-[-0.005em] disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none",
    size === "sm" ? "h-8 px-3 text-meta pointer-coarse:h-11" : "h-10 px-4 text-sm pointer-coarse:h-12",
    variants[variant],
  );

import { ImgOr } from "@/components/ui/img-or";
import { cn } from "@/components/ui/cn";

const TONES = [
  "bg-accent-soft text-accent",
  "bg-amber-500/15 text-amber-800",
  "bg-emerald-500/15 text-emerald-800",
  "bg-sky-500/15 text-sky-800",
  "bg-violet-500/15 text-violet-800",
  "bg-rose-500/15 text-rose-800",
];

export const supplierInitials = (name: string) =>
  name
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/[\s-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

/** Logo du fournisseur (déposé par le restaurant), sinon ses initiales sur une pastille de couleur stable. */
export function SupplierAvatar({
  id,
  name,
  logo,
  size = "md",
  className,
}: {
  id: string;
  name: string;
  logo?: number | null;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const dim = size === "sm" ? "h-8 w-8 text-xs" : size === "lg" ? "h-14 w-14 text-base" : "h-10 w-10 text-xs";
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const initials = (
    <span
      aria-hidden
      className={cn(
        dim,
        "grid shrink-0 place-items-center rounded-xl font-semibold",
        TONES[h % TONES.length],
        className,
      )}
    >
      {supplierInitials(name)}
    </span>
  );
  if (!logo) return initials;
  return (
    <ImgOr
      src={`/fournisseurs/${id}/logo?v=${logo}`}
      alt=""
      className={cn(dim, "shrink-0 rounded-xl border border-border bg-white object-contain p-0.5", className)}
      data-supplier-logo
      fallback={initials}
    />
  );
}

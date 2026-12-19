import Link from "next/link";

/** Grande tuile-lien d'un écran d'accueil de module (icône, titre, aide courte). Partagée depuis la v0.620 (ARC-09). */
export function BigLink({
  href,
  title,
  hint,
  icon,
}: {
  href: string;
  title: string;
  hint: string;
  icon: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="lift flex items-center gap-4 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs touch-manipulation"
    >
      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">{icon}</span>
      <span className="min-w-0">
        <span className="block font-semibold text-fg">{title}</span>
        <span className="block text-xs text-muted">{hint}</span>
      </span>
    </Link>
  );
}

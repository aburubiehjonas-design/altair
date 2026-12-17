import Link from "next/link";

const LINKS = [
  { href: "/idees", label: "Idées" },
  { href: "/idees/feuille-de-route", label: "Feuille de route" },
  { href: "/idees/contributeurs", label: "Contributeurs" },
] as const;

/** Navigation entre les parties de la boîte à idées. */
export function IdeasNav({ current, manage }: { current: string; manage?: boolean }) {
  const links = manage ? [...LINKS, { href: "/idees/gestion", label: "À trier" }] : LINKS;
  return (
    <nav
      aria-label="Boîte à idées"
      className="-mt-2 mb-7 flex gap-1 overflow-x-auto border-b border-border [scrollbar-width:none]"
    >
      {links.map((l) => (
        <Link
          key={l.href}
          href={l.href}
          aria-current={current === l.href ? "page" : undefined}
          className={`-mb-px shrink-0 whitespace-nowrap rounded-t-lg border-b-2 px-3 py-2.5 text-sm ${current === l.href ? "border-accent font-semibold text-fg" : "border-transparent font-medium text-muted hover:bg-surface-2/60 hover:text-fg"}`}
        >
          {l.label}
        </Link>
      ))}
    </nav>
  );
}

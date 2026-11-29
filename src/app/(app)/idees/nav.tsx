import Link from "next/link";

const LINKS = [
  { href: "/idees", label: "Idées" },
  { href: "/idees/feuille-de-route", label: "Feuille de route" },
  { href: "/idees/entraide", label: "Entraide" },
  { href: "/idees/contributeurs", label: "Contributeurs" },
] as const;

/** Navigation entre les parties de la boîte à idées. */
export function IdeasNav({ current, manage }: { current: string; manage?: boolean }) {
  const links = manage ? [...LINKS, { href: "/idees/gestion", label: "À trier" }] : LINKS;
  return (
    <nav aria-label="Boîte à idées" className="-mt-2 mb-5 flex gap-1 overflow-x-auto border-b border-border">
      {links.map((l) => (
        <Link key={l.href} href={l.href} aria-current={current === l.href ? "page" : undefined}
          className={`shrink-0 border-b-2 px-3 py-2 text-sm ${current === l.href ? "border-accent font-medium text-fg" : "border-transparent text-muted hover:text-fg"}`}>{l.label}</Link>
      ))}
    </nav>
  );
}

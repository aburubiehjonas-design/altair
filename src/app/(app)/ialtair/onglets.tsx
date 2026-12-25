import Link from "next/link";
import { cn } from "@/components/ui/cn";

/** Les deux usages du logo IA.LTAIR : interroger ses chiffres, ou écrire à l'équipe ALTAIR. */
export function OngletsIaltair({ ici, depuis }: { ici: "question" | "equipe"; depuis?: string | null }) {
  const suite = depuis ? `?${new URLSearchParams({ depuis })}` : "";
  const entrees = [
    { id: "question", href: `/ialtair${suite}`, label: "Poser une question" },
    { id: "equipe", href: `/idees${suite}`, label: "Écrire à l'équipe ALTAIR" },
  ] as const;
  return (
    <nav aria-label="IA.LTAIR" className="inline-flex max-w-full rounded-full bg-surface-3 p-1 text-sm print:hidden">
      {entrees.map((e) => (
        <Link
          key={e.id}
          href={e.href}
          aria-current={e.id === ici ? "page" : undefined}
          className={cn(
            "inline-flex min-h-9 items-center rounded-full px-3.5 text-center font-medium leading-tight pointer-coarse:min-h-11 sm:px-4",
            e.id === ici ? "bg-surface text-fg shadow-xs" : "text-muted hover:text-fg",
          )}
        >
          {e.label}
        </Link>
      ))}
    </nav>
  );
}

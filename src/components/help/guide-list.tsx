import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { HelpGuide } from "@/lib/help/types";

/** Liste de guides : une ligne de 48 px par question, facile à toucher. */
export function GuideList({
  guides,
  columns = false,
}: {
  guides: readonly Pick<HelpGuide, "slug" | "title">[];
  columns?: boolean;
}) {
  return (
    <ul role="list" className={columns ? "-mx-2 grid sm:grid-cols-2 sm:gap-x-4" : "-mx-2"} data-guide-list>
      {guides.map((g) => (
        <li key={g.slug} className="min-w-0">
          <Link
            prefetch={false}
            href={`/aide/${g.slug}`}
            className="flex min-h-12 items-center gap-3 rounded-xl px-2 py-2 text-body font-medium text-fg hover:bg-surface-2 hover:text-accent"
          >
            <span className="min-w-0 flex-1">{g.title}</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}

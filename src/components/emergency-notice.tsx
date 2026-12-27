import { telHref } from "@/lib/contact";
import type { Emergency } from "@/lib/search/secours";

/** Consigne d'urgence en tête de la recherche (C08-272) : numéros à toucher, puis les gestes. */
export function EmergencyNotice({ e }: { e: Emergency }) {
  return (
    <div role="alert" data-search-emergency className="rounded-tile border border-danger/25 bg-danger/8 px-4 py-3">
      <p className="text-base font-semibold text-danger">{e.title}</p>
      {e.numbers.length > 0 && (
        <p className="my-2 flex flex-wrap gap-2">
          {e.numbers.map((n) => (
            <a
              key={n}
              href={telHref(n)}
              className="inline-flex min-h-11 items-center rounded-xl bg-danger px-4 text-sm font-semibold text-white"
            >
              Appeler le {n}
            </a>
          ))}
        </p>
      )}
      <p className="text-sm text-fg">{e.text}</p>
      {e.source && (
        <a
          href={e.source.url}
          target="_blank"
          rel="noreferrer"
          className="mt-1 inline-flex min-h-11 items-center text-sm font-semibold text-accent underline underline-offset-2 sm:min-h-8"
        >
          {e.source.label}
        </a>
      )}
    </div>
  );
}

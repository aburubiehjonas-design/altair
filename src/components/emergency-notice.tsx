import { telHref } from "@/lib/contact";
import { callNumbers } from "@/lib/search/numeros";
import type { Emergency } from "@/lib/search/secours";

/** Consigne d'urgence en tête de la recherche (C08-272) : numéros à toucher, puis les gestes. */
export function EmergencyNotice({ e }: { e: Emergency }) {
  return (
    <div role="alert" data-search-emergency className="rounded-tile border border-danger/25 bg-danger/8 px-4 py-3">
      <p className="text-base font-semibold text-danger">{e.title}</p>
      {e.dite && (
        <p className="mt-1 text-base font-semibold text-fg" lang={e.dite.langue} dir="auto" data-dite>
          {e.dite.texte}
        </p>
      )}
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

/** Sous une réponse de l'aide qui cite un numéro (« appelez le 15 ») : le toucher suffit, sans le recopier. */
export function CallNumbers({ text }: { text: string }) {
  const numbers = callNumbers(text);
  if (!numbers.length) return null;
  return (
    <span data-call-numbers className="mt-3 flex flex-wrap gap-2">
      {numbers.map((n) => (
        <a
          key={n}
          href={telHref(n)}
          className="inline-flex min-h-11 items-center rounded-xl border border-danger/40 bg-surface px-4 text-sm font-semibold text-danger"
        >
          Appeler le {n}
        </a>
      ))}
    </span>
  );
}

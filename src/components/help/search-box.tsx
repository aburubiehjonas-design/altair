"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";
import { Search } from "lucide-react";
import { HELP_QUESTION_MAX } from "@/lib/help/question-max";
import { buttonClass } from "@/components/ui/primitives";

/** Les langues que la recherche de l'aide comprend (`src/lib/search/autre-langue.ts`) : la personne reconnaît la sienne. */
const LANGUES = [
  ["fr", "Français"],
  ["en", "English"],
  ["es", "Español"],
  ["pt", "Português"],
  ["ar", "العربية"],
  ["zh", "中文"],
  ["bn", "বাংলা"],
  ["ta", "தமிழ்"],
] as const;

/**
 * Recherche de l'aide : page Aide, et aide de Mon espace (`action`). Les réponses arrivent pendant qu'on tape ; sans JavaScript, le bouton « Chercher » envoie le
 * même formulaire. `from` : la page d'où l'on vient, gardée pour y revenir.
 */
export function HelpSearch({
  q,
  from = null,
  action = "/aide",
  placeholder = "Ex. ajouter un frigo",
  found = null,
  label = "Que voulez-vous faire ?",
  hint = "Écrivez comme vous parlez, même avec des fautes.",
  langues = true,
}: {
  q: string;
  from?: string | null;
  action?: string;
  placeholder?: string;
  /** Ce que la recherche a donné, en une phrase : un lecteur d'écran l'annonce dès que les réponses arrivent. */
  found?: string | null;
  label?: string;
  /** Ligne sous la case tant que rien n'est cherché. */
  hint?: string;
  /** Noms des langues comprises, en simple texte ; Mon espace a ses propres boutons (`ChoixLangue`). */
  langues?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const search = (value: string) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const sp = new URLSearchParams();
      if (value.trim()) sp.set("q", value.trim());
      if (from) sp.set("depuis", from);
      start(() => router.replace(sp.size ? `${action}?${sp}` : action, { scroll: false }));
    }, 250);
  };
  return (
    <form method="get" action={action} role="search" className="mb-6 max-w-3xl" data-help-search>
      <label htmlFor="aide-q" className="mb-2 block text-lead font-semibold text-fg">
        {label}
      </label>
      {from && <input type="hidden" name="depuis" value={from} />}
      {/* Texte agrandi sur un petit téléphone : le bouton passe dessous, sinon la case ne montrait plus que trois lettres. */}
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-0 grow-[999] basis-40">
          <Search
            aria-hidden
            className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted"
          />
          <input
            id="aide-q"
            name="q"
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            maxLength={HELP_QUESTION_MAX}
            defaultValue={q}
            onChange={(e) => search(e.target.value)}
            placeholder={placeholder}
            className="h-12 w-full rounded-2xl border border-border-strong bg-surface pl-12 pr-3 text-base text-fg shadow-xs placeholder:text-muted"
          />
        </div>
        <button type="submit" className={`${buttonClass("primary")} min-h-12 grow rounded-2xl px-5`}>
          Chercher
        </button>
      </div>
      <p className="mt-2 min-h-5 text-meta text-muted" role="status">
        {pending ? "Recherche…" : (found ?? hint)}
      </p>
      {!q && langues && action.endsWith("/aide") && (
        <p className="text-meta text-muted" data-help-langues>
          {LANGUES.map(([lang, name], i) => (
            <span key={lang}>
              {i > 0 && " · "}
              <bdi lang={lang}>{name}</bdi>
            </span>
          ))}
        </p>
      )}
    </form>
  );
}

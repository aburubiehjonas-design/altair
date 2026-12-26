"use client";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Input } from "@/components/ui/primitives";
import { CHOICE_MANY, matchesWords } from "@/lib/maintenance/choice";

/** Cases repliées : la même saisie vaut aussi pour d'autres contrôles, salariés ou équipements (C06-185 à C06-187). */
export function AlsoFold({
  name,
  label,
  hint,
  choices,
}: {
  name: string;
  label: string;
  hint: string;
  choices: readonly { id: string; name: string }[];
}) {
  const [q, setQ] = useState("");
  const found = choices.filter((c) => matchesWords(c.name, q)).length;
  return (
    // Groupe nommé : ce volet est toujours dans un autre, déjà ouvert, qui retournait la flèche à sa place.
    <details className="group/also sm:col-span-2" data-also={name}>
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-fg lg:min-h-8">
        <ChevronDown
          aria-hidden
          className="h-4 w-4 shrink-0 text-muted transition-transform group-open/also:rotate-180"
        />
        {label}
      </summary>
      <fieldset className="mt-1 min-w-0">
        <legend className="mb-1 text-xs text-muted">{hint}</legend>
        {choices.length > CHOICE_MANY && (
          <Input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
            aria-label="Chercher dans la liste"
            placeholder={`Chercher parmi ${choices.length}`}
            className="mb-1"
          />
        )}
        <p aria-live="polite" className="text-sm text-muted">
          {!found && "Rien à ce nom. Essayez un mot plus court."}
        </p>
        <div className="grid gap-x-4 sm:grid-cols-2">
          {choices.map((c) => (
            // Masquée, jamais retirée : une case déjà cochée le reste quand on cherche un autre nom.
            <label
              key={c.id}
              className={`min-h-11 items-center gap-3 text-sm lg:min-h-8 ${matchesWords(c.name, q) ? "flex" : "hidden"}`}
            >
              <input type="checkbox" name={name} value={c.id} className="h-5 w-5 shrink-0" />
              <span className="min-w-0 break-words">{c.name}</span>
            </label>
          ))}
        </div>
      </fieldset>
    </details>
  );
}

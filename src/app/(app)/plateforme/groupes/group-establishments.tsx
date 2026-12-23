"use client";
import { useState } from "react";
import { Search } from "lucide-react";
import { Badge } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { trouve } from "@/lib/format/sans-accent";

const SHOWN = 10;

/**
 * Établissements d'un groupe (C14-009) : ceux du groupe d'abord, puis les autres clients par la recherche. Avec 130 clients,
 * la liste complète faisait 18 écrans de téléphone. Les cases masquées restent dans la page : ce qui est coché est
 * toujours envoyé, même quand la recherche le cache. `defaultChecked` suit le choix en cours : React remet le formulaire à
 * ses valeurs par défaut après chaque envoi, même refusé, et les cases cochées seraient perdues.
 */
export function GroupEstablishments({
  clients,
  selected,
  elsewhere,
}: {
  clients: { id: string; name: string; establishments: { id: string; name: string }[] }[];
  selected: string[];
  elsewhere: Record<string, string>;
}) {
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const [checked, setChecked] = useState(() => new Set(selected));
  const [first] = useState(() => new Set(selected));
  const inGroup = (c: (typeof clients)[number]) => c.establishments.some((e) => first.has(e.id));
  const sorted = [...clients].sort((a, b) => Number(inGroup(b)) - Number(inGroup(a)));
  const match = (c: (typeof clients)[number]) =>
    !q.trim() || trouve(c.name, q) || c.establishments.some((e) => trouve(e.name, q));
  const found = sorted.filter(match);
  const limit = Math.max(SHOWN, sorted.filter(inGroup).length);
  const visible = new Set((all ? found : found.slice(0, limit)).map((c) => c.id));
  return (
    <div className="space-y-3">
      <div className="flex min-h-11 items-center gap-2 overflow-hidden rounded-btn border border-border bg-surface px-3 focus-within:border-accent">
        <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.preventDefault();
          }}
          aria-label="Chercher un client ou un établissement"
          placeholder="Chercher un client ou un établissement"
          className="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted"
          data-groupe-recherche
        />
      </div>
      <p className="text-xs text-muted" role="status">
        {pluriel(checked.size, "établissement coché", "établissements cochés")} · {pluriel(found.length, "client")}
      </p>
      <div className="grid gap-3 sm:grid-cols-2" data-groupe-etablissements>
        {sorted.map((c) => (
          <fieldset key={c.id} className="rounded-xl border border-border p-3" hidden={!visible.has(c.id)}>
            <legend className="px-1 text-xs font-semibold text-muted">{c.name}</legend>
            <div className="space-y-1.5">
              {c.establishments.map((e) => (
                <label key={e.id} className="flex min-h-9 items-center gap-2 text-sm pointer-coarse:min-h-11">
                  <input
                    type="checkbox"
                    name="establishmentIds"
                    value={e.id}
                    defaultChecked={checked.has(e.id)}
                    onChange={(ev) => {
                      const next = new Set(checked);
                      if (ev.target.checked) next.add(e.id);
                      else next.delete(e.id);
                      setChecked(next);
                    }}
                    className="h-4 w-4 accent-[var(--color-accent)]"
                  />
                  <span>{e.name}</span>
                  {elsewhere[e.id] && (
                    <Badge tone="neutral" title="Aussi dans ces groupes">
                      {elsewhere[e.id]}
                    </Badge>
                  )}
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
      {found.length === 0 && <p className="text-sm text-muted">Aucun client ne correspond.</p>}
      {found.length > limit && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className="inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline"
        >
          {all ? "Montrer moins" : `Montrer les ${found.length - limit} autres clients`}
        </button>
      )}
    </div>
  );
}

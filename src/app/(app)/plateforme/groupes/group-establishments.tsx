"use client";
import { useState } from "react";
import { Search } from "lucide-react";
import { Badge } from "@/components/ui/primitives";
import { nombre } from "@/lib/format/nombre";
import { pluriel } from "@/lib/format/pluriel";
import { trouveMots } from "@/lib/format/sans-accent";

const SHOWN = 10;
const MORE = 50;

/**
 * Établissements d'un groupe (C14-009) : ceux du groupe d'abord, puis les autres clients par la recherche. Avec 130 clients,
 * la liste complète faisait 18 écrans de téléphone. Seuls les clients visibles sont dans la page (C14-042 : 22 000 éléments avec
 * 2 000 clients) ; ce qui est coché mais caché part dans un champ masqué, donc rien ne se perd. `defaultChecked` suit le choix en cours : React remet le formulaire à
 * ses valeurs par défaut après chaque envoi, même refusé, et les cases cochées seraient perdues.
 */
export function GroupEstablishments({
  clients,
  selected,
  elsewhere,
}: {
  clients: { id: string; name: string; establishments: { id: string; name: string }[] }[];
  selected: string[];
  elsewhere: Record<string, string[]>;
}) {
  const [q, setQ] = useState("");
  const [extra, setExtra] = useState(0);
  const [checked, setChecked] = useState(() => new Set(selected));
  const [first] = useState(() => new Set(selected));
  const inGroup = (c: (typeof clients)[number]) => c.establishments.some((e) => first.has(e.id));
  const sorted = [...clients].sort((a, b) => Number(inGroup(b)) - Number(inGroup(a)));
  const match = (c: (typeof clients)[number]) =>
    !q.trim() || trouveMots(c.name, q) || c.establishments.some((e) => trouveMots(e.name, q));
  const found = sorted.filter(match);
  const limit = Math.max(SHOWN, sorted.filter(inGroup).length);
  const visible = found.slice(0, limit + extra);
  const onScreen = new Set(visible.flatMap((c) => c.establishments.map((e) => e.id)));
  const rest = found.length - visible.length;
  return (
    <div className="space-y-3">
      <div className="flex min-h-11 items-center gap-2 overflow-hidden rounded-btn border border-border bg-surface px-3 focus-within:border-accent">
        <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden />
        <input
          type="search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setExtra(0);
          }}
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
        {visible.map((c) => (
          <fieldset key={c.id} className="min-w-0 rounded-xl border border-border p-3">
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
                    className="h-4 w-4 shrink-0 accent-[var(--color-accent)]"
                  />
                  <span className="min-w-0 flex-1 break-words">{e.name}</span>
                  {elsewhere[e.id] && (
                    <Badge
                      tone="neutral"
                      title={`Aussi dans : ${elsewhere[e.id]!.join(", ")}`}
                      className="max-w-[50%] shrink-0"
                    >
                      <span className="truncate">
                        {elsewhere[e.id]!.length > 1
                          ? `${elsewhere[e.id]!.length} autres groupes`
                          : elsewhere[e.id]![0]}
                      </span>
                    </Badge>
                  )}
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
      {[...checked]
        .filter((id) => !onScreen.has(id))
        .map((id) => (
          <input key={id} type="hidden" name="establishmentIds" value={id} />
        ))}
      {found.length === 0 && <p className="text-sm text-muted">Aucun client ne correspond.</p>}
      {(rest > 0 || extra > 0) && (
        <button
          type="button"
          onClick={() => setExtra(rest > 0 ? extra + MORE : 0)}
          className="inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline"
        >
          {rest > MORE
            ? `Montrer ${MORE} clients de plus (${nombre(rest)} autres)`
            : rest > 1
              ? `Montrer les ${rest} autres clients`
              : rest === 1
                ? "Montrer l'autre client"
                : "Montrer moins"}
        </button>
      )}
    </div>
  );
}

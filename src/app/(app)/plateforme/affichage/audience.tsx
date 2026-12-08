"use client";
import { useMemo, useState } from "react";
import { RESTAURANT_STYLES } from "@/lib/affichage/rules";

export type EstablishmentOption = { id: string; name: string; city: string | null; style: string | null; organization: string };
const AUDIENCES = { tous: "Tous les restaurants", types: "Certains types de restaurant", restaurants: "Certains restaurants" } as const;

/** Destinataires d'un fond : tous, certains types de restaurant, ou certains établissements (cases à cocher, recherche). */
export function AudienceFields({ establishments, audience = "tous", styles = [], establishmentIds = [], idPrefix }: {
  establishments: EstablishmentOption[]; audience?: string; styles?: string[]; establishmentIds?: string[]; idPrefix: string;
}) {
  const [mode, setMode] = useState(audience);
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    return n ? establishments.filter((e) => `${e.name} ${e.city ?? ""} ${e.organization}`.toLowerCase().includes(n)) : establishments;
  }, [q, establishments]);
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Pour qui ?</legend>
      <div className="flex flex-wrap gap-3">
        {Object.entries(AUDIENCES).map(([k, label]) => (
          <label key={k} className="flex items-center gap-1.5 text-sm"><input type="radio" name="audience" value={k} checked={mode === k} onChange={() => setMode(k)} />{label}</label>
        ))}
      </div>
      {mode === "types" && (
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 rounded-[10px] border border-border p-3">
          {Object.entries(RESTAURANT_STYLES).map(([k, label]) => (
            <label key={k} className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="styles" value={k} defaultChecked={styles.includes(k)} />{label}</label>
          ))}
        </div>
      )}
      {mode === "restaurants" && (
        <div className="space-y-2 rounded-[10px] border border-border p-3">
          <input id={`${idPrefix}-q`} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher un restaurant ou un client" aria-label="Chercher un restaurant"
            className="h-9 w-full rounded-[10px] border border-border px-3 text-sm" />
          <ul className="max-h-56 space-y-1 overflow-y-auto">
            {establishments.map((e) => (
              <li key={e.id} className={shown.includes(e) ? "" : "hidden"}>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="establishmentIds" value={e.id} defaultChecked={establishmentIds.includes(e.id)} />
                  <span className="font-medium">{e.name}</span>
                  <span className="truncate text-xs text-muted">{[e.organization, e.city, e.style ? RESTAURANT_STYLES[e.style as keyof typeof RESTAURANT_STYLES] : null].filter(Boolean).join(" · ")}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
    </fieldset>
  );
}

"use client";
import { useState, useTransition } from "react";
import { Button, Input } from "@/components/ui/primitives";
import type { CategoryRef } from "@/lib/google/fiche-edit";
import { MAX_ADDITIONAL_CATEGORIES, promoteCategory } from "@/lib/google/fiche-edit";
import { searchGoogleCategoriesAction } from "./actions";
import { estCoupureReseau, GESTE_COUPURE, selonPanne } from "@/lib/web/coupure-reseau";

/** Choix des catégories dans la liste officielle de Google (recherche), principale + secondaires ; envoyées par champs cachés. */
export function CategoryPicker({
  establishmentId,
  primary: p0,
  additional: a0,
}: {
  establishmentId: string;
  primary: CategoryRef | null;
  additional: CategoryRef[];
}) {
  const [primary, setPrimary] = useState<CategoryRef | null>(p0);
  const [additional, setAdditional] = useState<CategoryRef[]>(a0);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<CategoryRef[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const search = () =>
    start(async () => {
      setMsg(null);
      let r: Awaited<ReturnType<typeof searchGoogleCategoriesAction>>;
      try {
        r = await searchGoogleCategoriesAction(establishmentId, q);
      } catch (e) {
        if (estCoupureReseau(e)) return setMsg(selonPanne(e, GESTE_COUPURE));
        throw e;
      }
      if (!r.ok) return setMsg(r.message);
      setFound(r.categories);
      if (!r.categories.length) setMsg("Aucune catégorie Google ne correspond.");
    });
  const used = new Set([primary?.name, ...additional.map((c) => c.name)]);
  return (
    <div className="mt-2 space-y-2 text-sm" data-category-picker>
      {primary && <input type="hidden" name="cat_primary" value={primary.name} />}
      {additional.map((c) => (
        <input key={c.name} type="hidden" name="cat_add" value={c.name} />
      ))}
      <p>
        Principale : <b>{primary?.displayName ?? "aucune"}</b>
      </p>
      <div className="flex flex-wrap gap-2">
        {additional.map((c) => (
          <span key={c.name} className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5">
            {c.displayName}
            <button
              type="button"
              aria-label={`Retirer ${c.displayName}`}
              className="text-muted"
              onClick={() => setAdditional(additional.filter((x) => x.name !== c.name))}
            >
              ×
            </button>
          </span>
        ))}
        {additional.length === 0 && <span className="text-xs text-muted">Aucune catégorie secondaire.</span>}
      </div>
      <div className="flex gap-2">
        <Input
          aria-label="Chercher une catégorie Google"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              search();
            }
          }}
          placeholder="Ex. bistrot, brasserie, restaurant français"
        />
        <Button type="button" variant="secondary" onClick={search} disabled={busy || q.trim().length < 2}>
          {busy ? "Recherche…" : "Chercher"}
        </Button>
      </div>
      {msg && <p className="text-xs text-warning">{msg}</p>}
      {found.length > 0 && (
        <ul className="space-y-1">
          {found.map((c) => (
            <li key={c.name} className="flex flex-wrap items-center gap-2">
              <span className="min-w-40">{c.displayName}</span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={primary?.name === c.name}
                onClick={() => {
                  const next = promoteCategory(primary, additional, c);
                  setAdditional(next.additional);
                  setPrimary(next.primary);
                  setMsg(
                    next.dropped
                      ? `« ${next.dropped.displayName} » est retirée : ${MAX_ADDITIONAL_CATEGORIES} catégories secondaires au plus.`
                      : null,
                  );
                }}
              >
                Principale
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={used.has(c.name) || additional.length >= MAX_ADDITIONAL_CATEGORIES}
                onClick={() => setAdditional([...additional, c])}
              >
                Ajouter
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

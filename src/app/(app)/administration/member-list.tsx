"use client";
import { useState, type ReactNode } from "react";
import { searchKey } from "@/lib/search/pages";
import { Input } from "@/components/ui/primitives";

/** Au-delà, un champ « Chercher un membre » apparaît (en dessous, toute la liste se lit d'un coup d'œil). */
export const MEMBER_FILTER_FROM = 8;

/** Liste des membres avec recherche par nom, e-mail, rôle ou restaurant (audit 360° C07-007). */
export function MemberList({ rows }: { rows: { id: string; email: string; search: string; node: ReactNode }[] }) {
  const [q, setQ] = useState("");
  const key = searchKey(q);
  const shown = key ? rows.filter((r) => searchKey(r.search).includes(key)) : rows;
  return (
    <>
      {rows.length >= MEMBER_FILTER_FROM && (
        <Input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Chercher un membre"
          aria-label="Chercher un membre"
          autoComplete="off"
          data-member-filter
        />
      )}
      <ul className="divide-y divide-border">
        {shown.map((r) => (
          <li key={r.id} className="py-3 sm:py-4" data-member={r.email}>
            {r.node}
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted" role="status">
        {key && !shown.length ? "Aucun membre ne correspond." : ""}
      </p>
    </>
  );
}

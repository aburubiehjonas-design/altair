"use client";
import { useState } from "react";
import { regleRecherche } from "@/lib/team/cherche-equipe";

/** Vue Jour au téléphone, grande équipe (tour 231) : trouver quelqu'un sans dérouler cent lignes ni recharger la page. */
export function ChercheEquipe() {
  const [q, setQ] = useState("");
  const regle = regleRecherche(q);
  return (
    <div className="mb-3">
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Chercher un salarié"
        aria-label="Chercher un salarié"
        autoComplete="off"
        data-cherche-equipe
        className="h-11 w-full rounded-btn border border-border bg-field px-3 text-base text-fg shadow-xs"
      />
      {regle && <style>{regle}</style>}
    </div>
  );
}

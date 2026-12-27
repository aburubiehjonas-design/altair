"use client";
import { startTransition, useMemo, useState } from "react";
import { useRetrouve } from "@/lib/web/retrouve";
import type { ContactLead, DirectoryContact, LinkedContact } from "@/lib/services/administratif/administratif-annuaire";
import { pluriel } from "@/lib/format/pluriel";
import { useLoadedAt } from "@/components/ui/opened-since";
import { ContactDialog, EMPTY_CONTACT, type ContactDraft } from "./contact-dialog";
import { filtres, lignesAnnuaire, lignesTrouvees, type Row } from "./annuaire-lignes";
import { DejaCites } from "./deja-cites";
import { FiltresAnnuaire } from "./filtres";
import { LigneContact } from "./ligne-contact";
import { EnUrgence } from "./urgences";

/** Lignes montrées d'abord, puis autant à chaque « Afficher » : 150 contacts faisaient 21 écrans de téléphone. */
const STEP = 30;

/** Annuaire : tout est déjà chargé, les filtres et la recherche répondent sans aller-retour. */
export function DirectoryList({
  contacts,
  linked,
  leads,
  establishmentId,
  manage,
  search = "",
}: {
  contacts: DirectoryContact[];
  linked: LinkedContact[];
  leads: ContactLead[];
  establishmentId: string;
  manage: boolean;
  /** Mot cherché à l'ouverture (lien depuis la recherche d'ALTAIR). */
  search?: string;
}) {
  const [filter, setFilter] = useRetrouve("filtre", "tous");
  const [q, setQ] = useState(search);
  const [limit, setLimit] = useRetrouve("contacts", STEP);
  const loadedAt = useLoadedAt(contacts);
  const [draft, show] = useState<ContactDraft | null>(null);
  // La liste entière est redessinée avec la fenêtre : le toucher répond d'abord, la fenêtre suit (C05-095).
  const setDraft = (d: ContactDraft | null) => startTransition(() => show(d));
  const suppliers = linked.filter((l) => l.source === "Achats").length;
  const rows = useMemo<Row[]>(() => lignesAnnuaire(contacts, linked), [contacts, linked]);
  const needle = q.trim();
  const found = lignesTrouvees(rows, needle, filter);
  const chips = filtres(rows, suppliers);
  return (
    <>
      <EnUrgence contacts={contacts} />
      {manage && leads.length > 0 && <DejaCites leads={leads} setDraft={setDraft} />}
      <FiltresAnnuaire
        chips={chips}
        filter={filter}
        setFilter={setFilter}
        needle={needle}
        q={q}
        setQ={setQ}
        manage={manage}
        ajouter={() => setDraft({ ...EMPTY_CONTACT, name: needle && !found.length ? q.trim() : "" })}
      />

      <section
        className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface"
        data-directory-list
      >
        {found.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted" role="status">
            {needle ? "Personne à ce nom." : "Aucun contact pour le moment."}
            {manage && " Ajoutez-le avec le bouton « Ajouter un contact »."}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {found.slice(0, limit).map((r) => (
              <LigneContact key={r.id} r={r} manage={manage} setDraft={setDraft} />
            ))}
          </ul>
        )}
        {found.length > limit && (
          <button
            type="button"
            onClick={() => setLimit(limit + STEP)}
            className="flex min-h-12 w-full items-center justify-center border-t border-border px-4 text-sm font-semibold text-accent hover:bg-surface-2"
          >
            {found.length - limit > 1
              ? `Afficher les ${Math.min(STEP, found.length - limit)} suivants sur ${found.length}`
              : "Afficher le dernier"}
          </button>
        )}
        {!needle && filter === "tous" && suppliers > 0 && (
          <button
            type="button"
            onClick={() => setFilter("fournisseurs")}
            className="flex min-h-12 w-full items-center justify-between gap-3 border-t border-border px-4 text-left text-sm hover:bg-surface-2"
          >
            <span>
              <span className="font-semibold">{pluriel(suppliers, "fournisseur", "fournisseurs")}</span>
              <span className="text-muted"> · repris du module Achats</span>
            </span>
            <span className="font-semibold text-accent">Voir</span>
          </button>
        )}
      </section>
      {draft && (
        <ContactDialog
          key={draft.id ?? draft.name}
          draft={draft}
          loadedAt={loadedAt}
          establishmentId={establishmentId}
          onClose={() => setDraft(null)}
        />
      )}
    </>
  );
}

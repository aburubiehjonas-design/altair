"use client";
/** Annuaire : noms déjà cités dans ALTAIR, à compléter en un geste. */
import { Plus } from "lucide-react";
import { tradeOf } from "@/lib/administratif/directory";
import type { ContactLead } from "@/lib/services/administratif/administratif-annuaire";
import { Card, CardTitle } from "@/components/ui/primitives";
import { choiceLink } from "../link-button";
import { EMPTY_CONTACT, type ContactDraft } from "./contact-dialog";

export function DejaCites({ leads, setDraft }: { leads: ContactLead[]; setDraft: (d: ContactDraft) => void }) {
  return (
    <Card className="mb-5" data-directory-leads>
      <CardTitle>Déjà cités dans ALTAIR ({leads.length})</CardTitle>
      <p className="mb-2 text-sm text-muted">
        {leads.some((l) => l.phone)
          ? "Complétez le numéro s'il manque, puis enregistrez."
          : "Il ne manque que leur numéro."}
      </p>
      <ul className="flex flex-wrap gap-2">
        {leads.slice(0, 8).map((l) => (
          <li key={l.name} className="max-w-full">
            <button
              type="button"
              onClick={() =>
                setDraft({
                  ...EMPTY_CONTACT,
                  name: l.name,
                  trade: l.trade,
                  phone: l.phone ?? "",
                  urgent: tradeOf(l.trade).urgent,
                })
              }
              title={`Trouvé dans ${l.source}`}
              className={choiceLink()}
            >
              <Plus className="h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 max-w-64 truncate">{l.name}</span>
            </button>
          </li>
        ))}
      </ul>
      {leads.length > 8 && (
        <p className="mt-2 text-xs text-muted">
          {leads.length === 9 ? "La dernière suivra." : `Les ${leads.length - 8} suivantes viendront ensuite.`}
        </p>
      )}
    </Card>
  );
}

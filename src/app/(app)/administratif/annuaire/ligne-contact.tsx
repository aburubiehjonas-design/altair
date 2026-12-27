"use client";
/** Annuaire : une ligne de la liste. */
import Link from "next/link";
import { ExternalLink, Mail, Pencil, Phone } from "lucide-react";
import { telHref } from "@/lib/administratif/directory";
import { type ContactDraft } from "./contact-dialog";
import { toDraft, type Row } from "./annuaire-lignes";

function CallButton({ name, phone }: { name: string; phone: string }) {
  return (
    <a
      href={telHref(phone)}
      aria-label={`Appeler ${name} : ${phone}`}
      className="num inline-flex min-h-11 items-center gap-2 whitespace-nowrap font-semibold text-accent hover:underline"
    >
      <Phone className="h-4 w-4 shrink-0" aria-hidden />
      {phone}
    </a>
  );
}

export function LigneContact({
  r,
  manage,
  setDraft,
}: {
  r: Row;
  manage: boolean;
  setDraft: (d: ContactDraft) => void;
}) {
  return (
    <li
      className="grid grid-cols-[1fr_auto] items-center gap-x-4 px-4 py-2.5 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_13rem_minmax(0,1fr)_auto]"
      data-contact={r.name}
    >
      <div className="min-w-0">
        <p className="break-words text-sm font-semibold">{r.name}</p>
        <p className="text-xs text-muted sm:hidden">{[r.what, r.note].filter(Boolean).join(" · ")}</p>
      </div>
      <p className="text-sm max-sm:hidden">{r.what}</p>
      <div className="text-sm max-sm:order-3 max-sm:col-span-2">
        {r.phone ? (
          <span className="flex items-center gap-1">
            <CallButton name={r.name} phone={r.phone} />
            {r.email && (
              <a
                href={`mailto:${r.email}`}
                title={r.email}
                aria-label={`Écrire à ${r.name} : ${r.email}`}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-btn text-accent hover:bg-surface-2"
              >
                <Mail className="h-4 w-4" aria-hidden />
              </a>
            )}
          </span>
        ) : r.email ? (
          <a href={`mailto:${r.email}`} className="block truncate py-2 text-accent hover:underline">
            {r.email}
          </a>
        ) : (
          <span data-manque="Aucun téléphone ni e-mail n'est noté sur cette fiche." className="text-xs text-muted">
            Donnée manquante
          </span>
        )}
      </div>
      <p className="min-w-0 break-words text-xs text-muted max-sm:hidden">{r.note}</p>
      {r.linked ? (
        <Link
          href={r.linked.href}
          aria-label={`Ouvrir ${r.name} dans ${r.linked.source}`}
          className="inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-accent hover:underline"
        >
          <ExternalLink className="h-4 w-4" aria-hidden />
          {r.linked.source}
        </Link>
      ) : manage ? (
        <button
          type="button"
          onClick={() => setDraft(toDraft(r.contact!))}
          aria-label={`Modifier ${r.name}`}
          className="grid h-11 w-11 place-items-center rounded-btn text-muted hover:bg-surface-2 hover:text-fg"
        >
          <Pencil className="h-4 w-4" aria-hidden />
        </button>
      ) : (
        <span />
      )}
    </li>
  );
}

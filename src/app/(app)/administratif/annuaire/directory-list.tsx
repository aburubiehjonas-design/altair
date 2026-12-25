"use client";
import { startTransition, useMemo, useState } from "react";
import { useRetrouve } from "@/lib/web/retrouve";
import Link from "next/link";
import { ExternalLink, Mail, Pencil, Phone, Plus, Search } from "lucide-react";
import { NATIONAL_EMERGENCY, TRADE_GROUPS, telHref, tradeOf } from "@/lib/administratif/directory";
import type { ContactLead, DirectoryContact, LinkedContact } from "@/lib/services/administratif/administratif-annuaire";
import { pluriel } from "@/lib/format/pluriel";
import { Card, CardTitle, Input, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { useLoadedAt } from "@/components/ui/opened-since";
import { choiceLink } from "../link-button";
import { ContactDialog, EMPTY_CONTACT, type ContactDraft } from "./contact-dialog";

const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
/** Lignes montrées d'abord, puis autant à chaque « Afficher » : 150 contacts faisaient 21 écrans de téléphone. */
const STEP = 30;
const digits = (s: string) => s.replace(/\D/g, "");

type Row = {
  id: string;
  name: string;
  trade: string;
  what: string;
  phone: string | null;
  email: string | null;
  note: string | null;
  group: string;
  contact: DirectoryContact | null;
  linked: LinkedContact | null;
};

const toDraft = (c: DirectoryContact): ContactDraft => ({
  id: c.id,
  name: c.name,
  trade: c.trade,
  contactName: c.contactName ?? "",
  phone: c.phone ?? "",
  email: c.email ?? "",
  siret: c.siret ?? "",
  addressLine: c.addressLine ?? "",
  postalCode: c.postalCode ?? "",
  city: c.city ?? "",
  note: c.note ?? "",
  urgent: c.urgent,
});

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
  const rows = useMemo<Row[]>(
    () => [
      ...contacts.map((c) => ({
        id: c.id,
        name: c.name,
        trade: c.trade,
        what: tradeOf(c.trade).label,
        phone: c.phone,
        email: c.email,
        note: [c.contactName, c.note].filter(Boolean).join(" · ") || null,
        group: tradeOf(c.trade).group,
        contact: c,
        linked: null,
      })),
      ...linked.map((l) => ({
        id: l.id,
        name: l.name,
        trade: l.trade,
        what: l.source === "Achats" ? "Fournisseur" : tradeOf(l.trade).label,
        phone: l.phone,
        email: l.email,
        note: l.detail,
        group: l.source === "Achats" ? "fournisseurs" : tradeOf(l.trade).group,
        contact: null,
        linked: l,
      })),
    ],
    [contacts, linked],
  );
  const needle = plain(q.trim());
  const found = rows.filter((r) => {
    if (needle) {
      const d = digits(needle);
      return (
        plain([r.name, r.what, r.note, r.email].filter(Boolean).join(" ")).includes(needle) ||
        (d.length > 2 && digits(r.phone ?? "").includes(d))
      );
    }
    if (filter === "tous") return r.group !== "fournisseurs";
    return r.group === filter;
  });
  const urgent = contacts.filter((c) => c.urgent && c.phone);
  const chips = [
    { key: "tous", label: "Tous", count: rows.length - suppliers },
    ...TRADE_GROUPS.map((g) => ({
      key: g.code as string,
      label: g.label,
      count: rows.filter((r) => r.group === g.code).length,
    })),
    ...(suppliers ? [{ key: "fournisseurs", label: "Fournisseurs", count: suppliers }] : []),
  ];
  return (
    <>
      <Card className="mb-5" data-directory-urgent>
        <CardTitle>En urgence</CardTitle>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {NATIONAL_EMERGENCY.map((n) => (
            <li key={n.phone}>
              <a
                href={telHref(n.phone)}
                className="flex min-h-16 flex-col justify-center rounded-xl border border-danger/40 px-3 py-2 hover:bg-danger/8"
              >
                <span className="text-xs text-muted">{n.label}</span>
                <span className="num text-xl font-bold text-danger">{n.phone}</span>
              </a>
            </li>
          ))}
        </ul>
        {urgent.length > 0 ? (
          <ul className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {urgent.map((c) => (
              <li key={c.id}>
                <a
                  href={telHref(c.phone!)}
                  aria-label={`Appeler ${c.name} : ${c.phone}`}
                  className="flex min-h-16 items-center gap-3 rounded-xl border border-border px-3 py-2 hover:border-border-strong hover:bg-surface-2"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{tradeOf(c.trade).short}</span>
                    <span className="block truncate text-xs text-muted">{c.name}</span>
                  </span>
                  <span className="num shrink-0 whitespace-nowrap font-semibold">{c.phone}</span>
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-muted">
            Vos dépanneurs (froid, plombier, électricien) apparaîtront ici dès que vous les ajoutez.
          </p>
        )}
      </Card>

      {manage && leads.length > 0 && (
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
      )}

      <div
        id="prestataires"
        className="mb-3 flex scroll-mt-24 flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"
      >
        <div
          role="group"
          aria-label="Filtrer l'annuaire"
          className="-mx-4 flex gap-2 overflow-x-auto px-4 py-0.5 [scrollbar-width:none] lg:mx-0 lg:flex-wrap lg:px-0"
        >
          {chips.map((c) => (
            <button
              key={c.key}
              type="button"
              aria-pressed={!needle && filter === c.key}
              onClick={() => {
                setFilter(c.key);
                setQ("");
              }}
              className={cn(
                "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm touch-manipulation lg:h-9",
                !needle && filter === c.key
                  ? "border-accent/40 bg-accent-soft font-semibold text-accent"
                  : "border-border bg-surface font-medium text-muted hover:bg-surface-2 hover:text-fg",
              )}
            >
              {c.label}
              <span className="num text-xs font-semibold">{c.count}</span>
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1 lg:w-72">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <Input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Chercher un nom, un métier…"
              aria-label="Chercher dans l'annuaire"
              className="w-full pl-9"
            />
          </div>
          {manage && (
            <button
              type="button"
              onClick={() => setDraft({ ...EMPTY_CONTACT, name: needle && !found.length ? q.trim() : "" })}
              className={buttonClass("primary", "md") + " shrink-0"}
              data-add-contact
            >
              <Plus className="h-4 w-4" aria-hidden />
              <span>
                Ajouter<span className="max-sm:sr-only"> un contact</span>
              </span>
            </button>
          )}
        </div>
      </div>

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
              <li
                key={r.id}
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
                    <span
                      data-manque="Aucun téléphone ni e-mail n'est noté sur cette fiche."
                      className="text-xs text-muted"
                    >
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

"use client";
/** Annuaire : numéros d'urgence, nationaux puis ceux de l'établissement. */
import { telHref } from "@/lib/contact";
import { NATIONAL_EMERGENCY, tradeOf } from "@/lib/administratif/directory";
import type { DirectoryContact } from "@/lib/services/administratif/administratif-annuaire";
import { Card, CardTitle } from "@/components/ui/primitives";

export function EnUrgence({ contacts }: { contacts: DirectoryContact[] }) {
  const urgent = contacts.filter((c) => c.urgent && c.phone);
  return (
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
                aria-label={`Appeler ${tradeOf(c.trade).short} ${c.name} ${c.phone}`}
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
  );
}

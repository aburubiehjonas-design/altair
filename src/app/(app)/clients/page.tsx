import type { Metadata } from "next";
import Link from "next/link";
import { FilterChips } from "@/components/ui/filter-chips";
import { AlertTriangle, Download, Star } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  CUSTOMER_FILTERS,
  customerTags,
  listCustomers,
  type CustomerFilter,
} from "@/lib/services/reservations/customers";
import { formatPhone } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { nombre } from "@/lib/format/nombre";

export const metadata: Metadata = { title: "Fiches clients" };
const fmt = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(
    new Date(`${iso}T12:00:00Z`),
  );

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("customers.view");
  const sp = await searchParams;
  // Caractère nul retiré : PostgreSQL le refuse dans un texte (erreur 500 sinon, tour 8 Marketing).
  const q = typeof sp.q === "string" ? sp.q.replace(/\0/g, "").trim().slice(0, 60) : "";
  const filter = (CUSTOMER_FILTERS.find((f) => f.code === sp.f)?.code ?? "tous") as CustomerFilter;
  const canManage = hasPermission(s.ctx, "customers.manage");
  const tag = typeof sp.tag === "string" ? sp.tag.replace(/\0/g, "").trim().slice(0, 30) : "";
  const [list, tags] = await Promise.all([
    listCustomers(s.ctx, { q, filter, tag, page: Number(sp.p) || 1, today: todayParis() }),
    customerTags(s.ctx),
  ]);
  // Adresse gardée ou recherche resserrée : la liste donne la page réellement lue, jamais « page 9 sur 3 » (C04-108).
  const { page } = list;
  const link = (o: Record<string, string>) =>
    `/clients?${new URLSearchParams({ ...(q ? { q } : {}), f: filter, ...(tag ? { tag } : {}), ...o })}`;
  const pill = (on: boolean) =>
    `inline-flex h-10 shrink-0 items-center rounded-full border px-3 text-xs font-semibold lg:h-8 ${on ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`;
  return (
    <>
      <PageHeader
        eyebrow="Marketing · Clients"
        title="Fiches clients"
        meta={`${pluriel(nombre(list.total), "client")}${filter !== "tous" ? ` · ${CUSTOMER_FILTERS.find((f) => f.code === filter)!.label}` : ""}${tag ? ` · étiquette « ${tag} »` : ""} · créées à chaque réservation avec téléphone ou e-mail`}
        actions={
          canManage ? (
            <div className="flex flex-wrap gap-2">
              <a
                href="/clients/export"
                className="inline-flex h-11 items-center gap-1.5 rounded-btn border border-border px-4 text-sm font-semibold bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 lg:h-10"
                download
              >
                <Download className="h-4 w-4" aria-hidden />
                Exporter (Excel)
              </a>
            </div>
          ) : undefined
        }
      />
      {sp.ok === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Fiche enregistrée." />
        </div>
      )}
      <form method="get" action="/clients" className="mb-4 flex gap-2">
        <input type="hidden" name="f" value={filter} />
        {tag && <input type="hidden" name="tag" value={tag} />}
        <input
          name="q"
          defaultValue={q}
          placeholder="Nom, téléphone ou e-mail…"
          aria-label="Rechercher un client"
          className="h-11 min-w-0 flex-1 rounded-btn border border-border px-3 text-base text-fg shadow-xs lg:h-10 lg:text-sm sm:max-w-sm"
        />
        <button
          type="submit"
          className="h-11 rounded-btn border border-border px-4 text-sm font-semibold bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 lg:h-10"
        >
          Rechercher
        </button>
      </form>
      <FilterChips
        label="Filtrer les clients"
        active={filter}
        items={CUSTOMER_FILTERS.map((f) => ({ key: f.code, label: f.label, href: link({ f: f.code }) }))}
      />
      {tags.length > 0 && (
        <nav
          aria-label="Étiquettes"
          className="-mx-4 mb-4 flex gap-2 overflow-x-auto pl-4 pr-10 lg:mx-0 lg:px-0 max-lg:[mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)]"
          data-tag-filters
        >
          <span className="shrink-0 self-center text-xs text-muted">Étiquettes :</span>
          {tags.map((t) => (
            <Link
              key={t.tag}
              href={t.tag === tag ? link({ tag: "" }) : link({ tag: t.tag })}
              aria-current={t.tag === tag ? "true" : undefined}
              className={pill(t.tag === tag)}
            >
              {t.tag} <span className="num ml-1 text-muted">{t.count}</span>
            </Link>
          ))}
        </nav>
      )}
      {list.rows.length === 0 ? (
        <EmptyState title={q || tag || filter !== "tous" ? "Aucun client trouvé" : "Pas encore de fiche client"}>
          Chaque réservation prise avec un téléphone ou un e-mail crée ou complète la fiche du client.
        </EmptyState>
      ) : (
        <Card className="p-0">
          <ul className="divide-y divide-border">
            {list.rows.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/clients/${c.id}`}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-5 py-3.5 transition-colors hover:bg-surface-2/50 sm:px-6"
                >
                  <span className="min-w-0 grow basis-full sm:basis-0">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-medium">{[c.firstName, c.lastName].filter(Boolean).join(" ")}</span>
                      {c.vip && (
                        <Badge tone="accent">
                          <Star className="mr-0.5 inline h-3.5 w-3.5" aria-hidden />
                          VIP
                        </Badge>
                      )}
                      {c.allergies && (
                        <Badge tone="danger">
                          <AlertTriangle className="mr-0.5 inline h-3.5 w-3.5" aria-hidden />
                          Allergies
                        </Badge>
                      )}
                      {c.noShows > 0 && <Badge tone="warning">{pluriel(c.noShows, "non-venue")}</Badge>}
                      {c.tags.slice(0, 4).map((t) => (
                        <Badge key={t} tone="neutral">
                          {t}
                        </Badge>
                      ))}
                    </span>
                    <span className="block text-xs text-muted">
                      {[formatPhone(c.phone), c.email].filter(Boolean).join(" · ") || "Sans coordonnées"}
                    </span>
                  </span>
                  <span className="text-xs text-muted max-sm:flex max-sm:basis-full max-sm:flex-wrap max-sm:gap-x-3 sm:text-right">
                    <span className="block">
                      <b className="text-fg num">{c.visits}</b> {c.visits >= 2 ? "visites" : "visite"} · {c.bookings}{" "}
                      rés.
                    </span>
                    <span className="block">
                      {c.nextBooking ? (
                        <span className="text-accent">Prochaine : {fmt(c.nextBooking)}</span>
                      ) : c.lastVisit ? (
                        `Dernière : ${fmt(c.lastVisit)}`
                      ) : (
                        "Jamais venu"
                      )}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {list.pages > 1 && (
        <nav aria-label="Pages" className="mt-4 flex items-center justify-center gap-3 text-sm">
          {page > 1 && (
            <Link
              href={link({ p: String(page - 1) })}
              className="inline-flex min-h-11 items-center rounded-btn border border-border px-3 font-semibold bg-surface lg:min-h-9 shadow-xs hover:border-border-strong hover:bg-surface-2"
            >
              Précédente
            </Link>
          )}
          <span className="text-muted">
            Page {page} sur {list.pages}
          </span>
          {page < list.pages && (
            <Link
              href={link({ p: String(page + 1) })}
              className="inline-flex min-h-11 items-center rounded-btn border border-border px-3 font-semibold bg-surface lg:min-h-9 shadow-xs hover:border-border-strong hover:bg-surface-2"
            >
              Suivante
            </Link>
          )}
        </nav>
      )}
    </>
  );
}

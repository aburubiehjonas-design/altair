import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight, ImageIcon, Search } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { listRequests } from "@/lib/services/platform/platform-feedback";
import { ADMIN_FILTERS, FEEDBACK_KINDS, parseAdminFilter } from "@/lib/feedback/rules";
import { moduleLabel } from "@/lib/feedback/module";
import { Badge, EmptyState, Input, Select, buttonClass } from "@/components/ui/primitives";
import { param } from "@/lib/web/params";
import { FilterChips } from "@/components/ui/filter-chips";
import { Pager } from "@/components/ui/pager";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";
import { KindBadge, StatusBadge } from "@/components/feedback/thread";
import { dateTimeFr } from "../tabs";

export const generateMetadata = platformMetadata("Demandes · Administration ALTAIR");
export const dynamic = "force-dynamic";

/** Admin ALTAIR › Demandes (v0.800) : ce que les restaurants ont envoyé depuis le logo IA.LTAIR, « À traiter » d'abord. */
export default async function RequestsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const sp = await searchParams;
  const one = (k: string) => param(sp[k]);
  const filter = parseAdminFilter(sp.filtre);
  const [q, kind, client] = [one("q"), one("type"), one("client")];
  const r = await listRequests(s.user.id, {
    filter,
    kind,
    q,
    organizationId: client,
    page: Number.parseInt(one("page"), 10) || 1,
  });
  const href = (filtre: string, page = 1) => {
    const u = new URLSearchParams({ filtre });
    if (q) u.set("q", q);
    if (kind) u.set("type", kind);
    if (client) u.set("client", client);
    if (page > 1) u.set("page", String(page));
    return `/plateforme/demandes?${u}`;
  };
  return (
    <>
      <FilterChips
        label="Suivi des demandes"
        active={filter}
        items={ADMIN_FILTERS.map((f) => ({ ...f, count: r.counts[f.key], href: href(f.key) }))}
      />
      <form action="/plateforme/demandes" className="mb-5 flex flex-wrap gap-2">
        <input type="hidden" name="filtre" value={filter} />
        {client && <input type="hidden" name="client" value={client} />}
        <Input
          name="q"
          defaultValue={q}
          maxLength={100}
          aria-label="Rechercher une demande ou un restaurant"
          placeholder="Demande ou restaurant"
          className="min-w-0 flex-1 basis-full sm:basis-auto"
        />
        <Select name="type" defaultValue={kind} aria-label="Type" className="w-auto flex-1 sm:flex-none">
          <option value="">Tous les types</option>
          {FEEDBACK_KINDS.map((k) => (
            <option key={k.code} value={k.code}>
              {k.label}
            </option>
          ))}
        </Select>
        <button type="submit" className={buttonClass("secondary")} aria-label="Rechercher">
          <Search className="h-4 w-4" aria-hidden />
        </button>
        {(q || kind || client) && (
          <Link href={`/plateforme/demandes?filtre=${filter}`} className={buttonClass("ghost")}>
            Effacer
          </Link>
        )}
      </form>
      {client && (
        <p className="mb-4 text-sm text-muted" data-demandes-client>
          {r.client ? (
            <>
              Demandes de{" "}
              <Link href={`/plateforme/${r.client.id}`} className="break-words font-medium text-accent hover:underline">
                {r.client.name}
              </Link>{" "}
              seulement.
            </>
          ) : (
            "Client introuvable."
          )}{" "}
          <Link
            href={`/plateforme/demandes?filtre=${filter}`}
            className="inline-flex min-h-6 items-center font-medium text-accent hover:underline pointer-coarse:min-h-11"
          >
            Voir tous les clients
          </Link>
        </p>
      )}
      {!r.items.length ? (
        <EmptyState
          title={
            filter === "a-traiter" && !q && !kind && (!client || r.client) ? "Rien à traiter" : "Aucune demande ici"
          }
        >
          Les restaurants écrivent depuis le logo IA.LTAIR en haut de leur écran.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface">
          {r.items.map((it) => (
            <li key={it.id}>
              <Link
                href={`/plateforme/demandes/${it.id}`}
                className="flex items-center gap-3 px-4 py-3.5 hover:bg-surface-2"
                data-request
              >
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="break-words text-sm font-semibold text-fg">{it.title}</span>
                    {it.hasScreenshot && <ImageIcon className="h-4 w-4 text-muted" aria-label="Image jointe" />}
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                    <KindBadge kind={it.kind} />
                    <span className="font-medium text-fg">
                      {it.organization}
                      {it.establishment && it.establishment !== it.organization ? ` · ${it.establishment}` : ""}
                    </span>
                    <span>
                      {moduleLabel(it.module)} · {it.author ?? "Ancien membre"} · {dateTimeFr(it.createdAt)}
                    </span>
                    {it.toHandle && it.replied && (
                      <span className="font-medium text-fg">Attend depuis le {dateTimeFr(it.waitingSince)}</span>
                    )}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  {/* « Reçue » et « Nouvelle » disaient la même chose : une seule étiquette. */}
                  {!(it.toHandle && it.status === "recue") && <StatusBadge status={it.status} />}
                  {it.toHandle && <Badge tone="danger">{it.replied ? "Nouveau message" : "Nouvelle"}</Badge>}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Pager page={r.page} pages={r.pages} href={(n) => href(filter, n)} className="mt-5" />
    </>
  );
}

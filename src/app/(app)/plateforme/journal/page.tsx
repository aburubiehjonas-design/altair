import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { ADMIN_JOURNAL_KINDS, groupRepeated, parseAdminJournalKind } from "@/lib/platform/admin-journal";
import { adminJournal } from "@/lib/services/platform/admin-journal";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { FilterChips } from "@/components/ui/filter-chips";
import { Pager } from "@/components/ui/pager";
import { Card, CardTitle, EmptyState, Input, buttonClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { isCalendarDay } from "@/lib/format/date-heure";
import { pageParam, param } from "@/lib/web/params";
import { platformMetadata } from "../metadata";
import { byDay, iconButton, num, timeFr } from "../tabs";

export const generateMetadata = platformMetadata("Administration ALTAIR · Journal");
export const dynamic = "force-dynamic";

/** Admin ALTAIR › Technique › Journal (audit 360° chantier 14) : tout ce qui est fait depuis cette administration. */
export default async function PlatformJournalPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const sp = await searchParams;
  const kind = parseAdminJournalKind(param(sp.type));
  const q = param(sp.q).trim().slice(0, 100);
  const day = (k: string) => (isCalendarDay(param(sp[k])) ? param(sp[k]) : "");
  const [since, until] = [day("du"), day("jusquau")];
  const j = await adminJournal(s.user.id, { kind, q, since, until, page: pageParam(sp.page) });
  const href = (type: string, page = 1) => {
    const u = new URLSearchParams();
    if (type !== "actions") u.set("type", type);
    if (q) u.set("q", q);
    if (since) u.set("du", since);
    if (until) u.set("jusquau", until);
    if (page > 1) u.set("page", String(page));
    const str = u.toString();
    return `/plateforme/journal${str ? `?${str}` : ""}`;
  };
  return (
    <>
      <FilterChips
        label="Type d'action"
        active={kind}
        items={ADMIN_JOURNAL_KINDS.map((k) => ({ ...k, href: href(k.key) }))}
      />
      <Card data-journal-admin>
        <CardTitle hint="Chaque geste fait depuis cette administration. Personne ne peut modifier ni effacer ce journal.">
          Journal de l&apos;administration
        </CardTitle>
        <form method="get" className="mb-4 flex flex-wrap items-end gap-2" role="search">
          {kind !== "actions" && <input type="hidden" name="type" value={kind} />}
          <Input
            name="q"
            type="search"
            defaultValue={q}
            maxLength={100}
            aria-label="Rechercher un client, un groupe ou un administrateur"
            placeholder="Client, groupe ou administrateur"
            className="min-w-0 flex-1 basis-full sm:basis-60"
          />
          <label className="grid min-w-0 flex-1 basis-2/5 gap-1 text-meta text-muted sm:flex-none">
            Du
            <Input name="du" type="date" defaultValue={since} className="w-full sm:w-40" />
          </label>
          <label className="grid min-w-0 flex-1 basis-2/5 gap-1 text-meta text-muted sm:flex-none">
            Jusqu&apos;au
            <Input name="jusquau" type="date" defaultValue={until} className="w-full sm:w-40" />
          </label>
          <button type="submit" className={`${buttonClass("secondary", "sm")} h-10 shrink-0 pointer-coarse:h-11`}>
            Rechercher
          </button>
          {(q || since || until) && (
            <Link
              href={kind === "actions" ? "/plateforme/journal" : `/plateforme/journal?type=${kind}`}
              className={`${buttonClass("ghost", "sm")} h-10 shrink-0 pointer-coarse:h-11`}
            >
              Effacer
            </Link>
          )}
        </form>
        {j.lines.length === 0 ? (
          <EmptyState
            title={
              since && until && since > until
                ? "La date de début est après la date de fin"
                : "Aucune action ne correspond"
            }
          />
        ) : (
          <div className="grid gap-5">
            {byDay(j.lines).map(([day, lines]) => (
              <section key={day}>
                <h3 className="mb-1 text-sm font-semibold text-fg">{day}</h3>
                <ul className="divide-y divide-border text-sm">
                  {groupRepeated(lines).map((l) => (
                    <li key={l.id} className="flex items-baseline gap-3 py-2.5">
                      <span className="w-12 shrink-0 tabular-nums text-muted">{timeFr(l.at)}</span>
                      <span className="block min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-4">
                        <span className="block min-w-0 flex-1">
                          <span className="font-medium text-fg">
                            {l.label}
                            {l.times.length > 1 && <span className="tabular-nums"> × {l.times.length}</span>}
                          </span>
                          {l.client && (
                            <span className="max-sm:block">
                              <span className="max-sm:hidden">{" · "}</span>
                              {l.client.deleted ? (
                                <span className="text-muted">{l.client.name} (supprimé)</span>
                              ) : (
                                <Link
                                  href={`/plateforme/${l.client.id}`}
                                  className="inline-flex min-h-8 items-center text-accent underline underline-offset-2"
                                >
                                  {l.client.name}
                                </Link>
                              )}
                            </span>
                          )}
                          {l.detail && (
                            <span className="block break-words text-xs text-muted">
                              {l.href ? (
                                <Link
                                  href={l.href}
                                  className="inline-flex min-h-8 items-center text-accent underline underline-offset-2 pointer-coarse:min-h-11"
                                >
                                  {l.detail}
                                </Link>
                              ) : (
                                l.detail
                              )}
                            </span>
                          )}
                          {l.times.length > 1 && (
                            <span className="block text-xs text-muted">
                              à {[...new Set(l.times.map(timeFr))].join(", ")}
                            </span>
                          )}
                        </span>
                        <span className="block text-xs text-muted sm:text-right">{l.admin}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </Card>
      <p className="mt-3 text-center text-xs text-muted" data-journal-count>
        {pluriel(num(j.total), "action")}
      </p>
      {j.total > 0 && (
        <p className="mt-2 text-center print:hidden">
          <a
            href={href(kind).replace("/plateforme/journal", "/plateforme/journal/export")}
            className={iconButton}
            data-journal-export
            download
          >
            Télécharger ces actions (CSV)
          </a>
        </p>
      )}
      <Pager page={j.page} pages={j.pages} href={(n) => href(kind, n)} label="Pages du journal" className="mt-3" />
    </>
  );
}

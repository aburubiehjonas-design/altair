import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { dbActivity } from "@/lib/services/platform/db-explorer";
import { Badge, Card, CardTitle, Input, Select, buttonClass, tableClass } from "@/components/ui/primitives";
import { dateTimeFr } from "../../tabs";
import { CHANNEL, READ_ONLY_NOTE } from "../format";
import { pageParam, param } from "@/lib/web/params";
import { pluriel } from "@/lib/format/pluriel";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR · Qui a fait quoi");
export const dynamic = "force-dynamic";

const EVENTS_PER_PAGE = 40;

/** Journal « qui a fait quoi » de toutes les organisations (lot 4 Base de données, v0.491). Valeurs personnelles déjà masquées dans le journal. */
export default async function DatabaseActivityPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const raw = await searchParams;
  const org = param(raw.org),
    q = param(raw.q).trim().slice(0, 60),
    page = pageParam(raw.page, 200);
  const d = await dbActivity(s.user.id, { org, q, limit: EVENTS_PER_PAGE, page });
  const href = (n: number) => {
    const u = new URLSearchParams();
    if (org) u.set("org", org);
    if (q) u.set("q", q);
    if (n > 1) u.set("page", String(n));
    const str = u.toString();
    return `/plateforme/base-de-donnees/qui-a-fait-quoi${str ? `?${str}` : ""}`;
  };
  return (
    <>
      <p className="mb-4 text-sm text-muted">{READ_ONLY_NOTE}</p>
      <Card data-db-activity>
        <CardTitle
          hint="Journal enchaîné : chaque ligne contient l'empreinte de la précédente, contrôlé chaque nuit. Les champs modifiés sont listés, jamais leurs valeurs ; l’auteur est indiqué par son rôle, jamais par son nom."
          action={
            d.chains.total ? (
              d.chains.failed ? (
                <Badge tone="danger">{pluriel(d.chains.failed, "chaîne")} en défaut</Badge>
              ) : (
                <Badge tone="success">Chaînes intactes ({d.chains.total})</Badge>
              )
            ) : (
              <Badge tone="neutral">Pas encore contrôlé</Badge>
            )
          }
        >
          Qui a fait quoi
        </CardTitle>
        <form className="mb-4 flex flex-wrap items-end gap-2" method="get">
          <label className="grid min-w-0 max-w-full grid-cols-[minmax(0,1fr)] gap-1 text-meta text-muted">
            Client
            <Select className="max-w-full" name="org" defaultValue={org}>
              <option value="">Tous les clients</option>
              {d.orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </label>
          <label className="grid min-w-0 max-w-full grid-cols-[minmax(0,1fr)] gap-1 text-meta text-muted">
            Action ou type
            <Input name="q" defaultValue={q} placeholder="ex. employee, delete" className="w-52 max-w-full" />
          </label>
          <button className={buttonClass("secondary", "sm")} type="submit">
            Filtrer
          </button>
        </form>
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <caption className="sr-only">Derniers événements du journal</caption>
            <thead>
              <tr>
                <th scope="col">Quand</th>
                <th scope="col">Rôle</th>
                <th scope="col">Client</th>
                <th scope="col">Action</th>
                <th scope="col">Fiche</th>
                <th scope="col">Champs</th>
                <th scope="col">Canal</th>
              </tr>
            </thead>
            <tbody>
              {d.events.map((e) => (
                <tr key={e.id}>
                  <td className="whitespace-nowrap">{dateTimeFr(new Date(e.at))}</td>
                  <td>{e.who ?? "Système"}</td>
                  <td>{e.org ?? "Plateforme"}</td>
                  <td className="font-mono text-xs">{e.action}</td>
                  <td className="font-mono text-xs text-muted">
                    {e.entityType}
                    {e.entityId ? ` · ${e.entityId.slice(0, 8)}` : ""}
                  </td>
                  <td className="text-xs text-muted">
                    {e.changed?.slice(0, 6).join(", ") ?? "Aucun détail"}
                    {e.changed && e.changed.length > 6 ? "…" : ""}
                  </td>
                  <td className="text-muted">{e.source ? (CHANNEL[e.source] ?? e.source) : "Non précisé"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {d.events.length === 0 && <p className="py-4 text-sm text-muted">Aucun événement ne correspond.</p>}
        {/* Pas de total : le compter obligerait à relire tout le journal à chaque page. */}
        {(page > 1 || d.more) && (
          <nav aria-label="Pages du journal" className="mt-4 flex items-center justify-between gap-3 text-sm">
            {page > 1 ? (
              <Link href={href(page - 1)} rel="prev" className={`${buttonClass("secondary", "sm")} h-11`}>
                Plus récents
              </Link>
            ) : (
              <span />
            )}
            <span className="text-muted">Page {page}</span>
            {d.more ? (
              <Link href={href(page + 1)} rel="next" className={`${buttonClass("secondary", "sm")} h-11`}>
                Plus anciens
              </Link>
            ) : (
              <span />
            )}
          </nav>
        )}
      </Card>
    </>
  );
}

import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { dbActivity } from "@/lib/services/platform/db-explorer";
import { Badge, Card, CardTitle, Input, PageHeader, Select, buttonClass, tableClass } from "@/components/ui/primitives";
import { PlatformTabs, dateTimeFr } from "../../tabs";
import { READ_ONLY_NOTE } from "../format";
import { pluriel } from "@/lib/format/pluriel";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR · Qui a fait quoi");
export const dynamic = "force-dynamic";

/** Journal « qui a fait quoi » de toutes les organisations (lot 4 Base de données, v0.491). Valeurs personnelles déjà masquées dans le journal. */
export default async function DatabaseActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ org?: string; q?: string }>;
}) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const sp = await searchParams;
  const d = await dbActivity(s.user.id, { org: sp.org, q: sp.q, limit: 150 });
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="bdd-journal" />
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
          <label className="grid gap-1 text-meta text-muted">
            Client
            <Select name="org" defaultValue={sp.org ?? ""}>
              <option value="">Tous les clients</option>
              {d.orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </label>
          <label className="grid gap-1 text-meta text-muted">
            Action ou type
            <Input name="q" defaultValue={sp.q ?? ""} placeholder="ex. employee, delete" className="w-52" />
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
                    {e.changed?.slice(0, 6).join(", ") ?? "—"}
                    {e.changed && e.changed.length > 6 ? "…" : ""}
                  </td>
                  <td className="text-muted">{e.source ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

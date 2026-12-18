import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LogIn, Search } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin, listPlatformOrganizations } from "@/lib/services/platform/platform";
import { PACK_LABEL, isPackCode } from "@/lib/modules/packs";
import { getPlatformSettings } from "@/lib/services/platform/platform-settings";
import { overall, systemChecks, type CheckStatus } from "@/lib/services/platform/supervision";
import { founderSummary } from "@/lib/platform/founder-summary";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { startAssistanceAction } from "./actions";
import { PlatformTabs, dateFr, dateTimeFr, iconButton } from "./tabs";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR");
export const dynamic = "force-dynamic";

const HEALTH: Record<CheckStatus, { tone: "success" | "warning" | "danger" | "neutral"; label: string }> = {
  ok: { tone: "success", label: "Tout va bien" },
  attention: { tone: "warning", label: "À surveiller" },
  panne: { tone: "danger", label: "En panne" },
  inconnu: { tone: "neutral", label: "Non mesuré" },
};

/**
 * Espace administrateur ALTAIR : en tête, l'accueil du fondateur (chiffres sur ALTAIR seulement, AD-16), puis tous les
 * clients (informations de compte seulement), accès à leur fiche et connexion d'assistance. Réservé aux administrateurs de la plateforme (relu en base à chaque affichage), « introuvable » sinon.
 */
export default async function PlatformPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; supprime?: string }>;
}) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const sp = await searchParams;
  const q = (sp.q ?? "").trim().toLowerCase();
  const [all, settings, health] = await Promise.all([
    listPlatformOrganizations(s.user.id),
    getPlatformSettings(),
    systemChecks(s.user.id)
      .then(overall)
      .catch((): CheckStatus => "inconnu"),
  ]);
  // Recherche par nom, e-mail du propriétaire, ville ou groupe (AD-10).
  const orgs = q
    ? all.filter((o) => [o.name, o.ownerEmail ?? "", ...o.cities, ...o.groups].some((v) => v.toLowerCase().includes(q)))
    : all;
  // Accueil du fondateur (AD-16) : vrais restaurants seulement, ni le compte de démonstration ni le compte ALTAIR.
  const sum = founderSummary(all);
  const stats: { label: string; value: ReactNode; hint?: string; href?: string }[] = [
    {
      label: "Restaurants inscrits",
      value: sum.restaurants,
      hint: [
        `${sum.establishments} établissement${sum.establishments > 1 ? "s" : ""}`,
        sum.suspended ? `${sum.suspended} suspendu${sum.suspended > 1 ? "s" : ""}` : "",
      ]
        .filter(Boolean)
        .join(" · "),
    },
    { label: "Nouveaux cette semaine", value: sum.newThisWeek },
    {
      label: "Santé du site",
      value: <Badge tone={HEALTH[health].tone}>{HEALTH[health].label}</Badge>,
      href: "/plateforme/site",
    },
    {
      label: "Inscriptions",
      value: settings.signupOpen ? <Badge tone="success">Ouvertes</Badge> : <Badge tone="warning">Fermées</Badge>,
      href: "/plateforme/site",
    },
  ];
  const canAssist = (o: (typeof all)[number]) => !o.suspendedAt && !o.hasPlatformAdmin;
  const kindBadge = (o: (typeof all)[number]) =>
    o.kind !== "production" && (
      <Badge tone={o.kind === "test" ? "info" : "demo"} className="ml-2">
        {o.kind === "test" ? "ALTAIR" : "Démo"}
      </Badge>
    );
  const modules = (o: (typeof all)[number]) => o.modulePacks.filter(isPackCode).map((p) => PACK_LABEL[p]);
  const assistButton = (o: (typeof all)[number], cls: string) => (
    <ActionForm
      action={startAssistanceAction}
      hidden={{ organizationId: o.id }}
      pending="…"
      buttonClass={cls}
      submit={
        <>
          <LogIn className="h-3.5 w-3.5" aria-hidden />
          Se connecter
        </>
      }
    />
  );
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="clients" />
      {sp.supprime === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Client supprimé." />
        </div>
      )}
      <section aria-label="ALTAIR en chiffres" className="mb-6 space-y-3" data-founder-summary>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {stats.map((x) => {
            const body = (
              <>
                <p className="text-xs text-muted">{x.label}</p>
                <div className="num font-display text-2xl font-bold text-fg">{x.value}</div>
                {x.hint && <p className="text-xs text-muted">{x.hint}</p>}
              </>
            );
            const cls = "block rounded-[var(--radius-card)] border border-border bg-surface px-4 py-3 shadow-xs";
            return x.href ? (
              <Link key={x.label} href={x.href} className={`${cls} hover:border-accent`}>
                {body}
              </Link>
            ) : (
              <div key={x.label} className={cls}>
                {body}
              </div>
            );
          })}
        </div>
        <p className="text-sm text-muted" data-founder-modules>
          <span className="font-medium text-fg">Modules choisis : </span>
          {sum.modules.length ? sum.modules.map((m) => `${m.label} ${m.count}`).join(" · ") : "aucun pour l'instant"}
        </p>
      </section>
      <Card className="p-0 sm:p-0">
        <form method="get" className="flex items-center gap-2 border-b border-border px-4 py-3">
          <Search className="h-4 w-4 text-muted" aria-hidden />
          <label htmlFor="pf-q" className="sr-only">
            Rechercher un client
          </label>
          <input
            id="pf-q"
            name="q"
            defaultValue={sp.q ?? ""}
            placeholder="Rechercher (nom, ville, groupe)"
            className="h-8 flex-1 bg-transparent text-sm outline-none placeholder:text-muted"
          />
        </form>
        {orgs.length === 0 ? (
          <div className="p-4">
            <EmptyState title="Aucun client" />
          </div>
        ) : (
          <>
            {/* Téléphone (AD-09) : une carte par client, « Se connecter » toujours visible. */}
            <ul className="divide-y divide-border sm:hidden" data-clients-cards>
              {orgs.map((o) => (
                <li key={o.id} className="flex items-start justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <Link href={`/plateforme/${o.id}`} className="font-medium text-fg hover:text-accent">
                      {o.name}
                    </Link>
                    {kindBadge(o)}
                    {o.suspendedAt && (
                      <Badge tone="danger" className="ml-2">
                        Suspendu
                      </Badge>
                    )}
                    {o.cities.length > 0 && <p className="truncate text-xs text-muted">{o.cities.join(", ")}</p>}
                    {modules(o).length > 0 && <p className="truncate text-xs text-muted">{modules(o).join(", ")}</p>}
                    {o.groups.length > 0 && (
                      <p className="truncate text-xs text-muted">Groupe : {o.groups.join(", ")}</p>
                    )}
                  </div>
                  {canAssist(o) &&
                    assistButton(
                      o,
                      "inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-btn border border-border bg-surface px-3 text-sm font-semibold hover:border-accent",
                    )}
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto px-2 pb-2 sm:block">
              <table className={tableClass} data-clients>
                <thead>
                  <tr>
                    <th>Client</th>
                    <th>Ville</th>
                    <th>Modules</th>
                    <th>Groupe</th>
                    <th>Propriétaire</th>
                    <th className="text-right">Établ.</th>
                    <th>Dernière connexion</th>
                    <th>État</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {orgs.map((o) => (
                    <tr key={o.id}>
                      <td>
                        <Link href={`/plateforme/${o.id}`} className="font-medium text-fg hover:text-accent">
                          {o.name}
                        </Link>
                        {kindBadge(o)}
                        <span className="block text-xs text-muted">Créé le {dateFr(o.createdAt)}</span>
                      </td>
                      <td>{o.cities.join(", ") || "—"}</td>
                      <td className="text-xs">{modules(o).join(", ") || "—"}</td>
                      <td className="text-xs">{o.groups.join(", ") || "—"}</td>
                      <td className="text-muted">{o.ownerEmail ?? "—"}</td>
                      <td className="num text-right">{o.establishments}</td>
                      <td>{dateTimeFr(o.lastLoginAt)}</td>
                      <td>
                        {o.suspendedAt ? <Badge tone="danger">Suspendu</Badge> : <Badge tone="success">Actif</Badge>}
                      </td>
                      <td className="text-right">{canAssist(o) && assistButton(o, iconButton)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
    </>
  );
}

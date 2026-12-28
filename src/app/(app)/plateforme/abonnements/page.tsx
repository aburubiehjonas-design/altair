import { offerShown } from "@/lib/billing/switch";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { dayFr, monthFr, parisDay } from "@/lib/billing/calendar";
import { memberFilters, membersShown, parseMemberFilter } from "@/lib/billing/member-list";
import { centsLabel } from "@/lib/billing/pricing";
import { pluriel } from "@/lib/format/pluriel";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { billingOverview } from "@/lib/services/billing/billing-admin";
import { membersWithoutOffer } from "@/lib/services/billing/billing-run";
import { invoiceMonths } from "@/lib/services/billing/invoice-export";
import { uneLigne } from "@/lib/platform/texte";
import { pageParam, param } from "@/lib/web/params";
import { ActionForm } from "@/components/ui/action-form";
import { FilterChips } from "@/components/ui/filter-chips";
import { Pager } from "@/components/ui/pager";
import { Alert, Badge, Card, CardTitle, EmptyState, Label, Select, buttonClass } from "@/components/ui/primitives";
import { openOfferAction } from "../actions";
import { AdminCodeField } from "../admin-code-field";
import { AdminDialog } from "../admin-dialog";
import { platformMetadata } from "../metadata";
import { ListSearch, STATE, Tiles, smallButton } from "./parts";

export const generateMetadata = platformMetadata("Administration ALTAIR · Abonnements");
export const dynamic = "force-dynamic";

/** Admin ALTAIR › Abonnements : ce qu'il y a à faire, ce qui rentre, et tous les membres. */
export default async function SubscriptionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  if (!offerShown() || !(await isPlatformAdmin(s.user.id))) notFound();
  const [b, without, months, sp] = await Promise.all([
    billingOverview(s.user.id),
    membersWithoutOffer(s.user.id),
    invoiceMonths(s.user.id),
    searchParams,
  ]);
  const q = uneLigne(param(sp.q)).slice(0, 100);
  const filter = parseMemberFilter(param(sp.filtre));
  const list = membersShown(b.members, { q, filter, page: pageParam(sp.page) });
  const href = (f: string, page = 1) => {
    const u = new URLSearchParams();
    if (q) u.set("q", q);
    if (f !== "tous") u.set("filtre", f);
    if (page > 1) u.set("page", String(page));
    const str = u.toString();
    return `/plateforme/abonnements${str ? `?${str}` : ""}#membres`;
  };
  /** Chaque nom ouvre la fiche : l'offre s'y donne aussi à un seul membre. */
  const names = (
    <ul className="mb-3 flex flex-wrap gap-x-4 text-sm">
      {without.map((m) => (
        <li key={m.id} className="min-w-0">
          <Link
            href={`/plateforme/${m.id}`}
            className="inline-flex min-h-8 items-center break-words text-accent underline pointer-coarse:min-h-11"
          >
            {m.name}
          </Link>
        </li>
      ))}
    </ul>
  );
  return (
    <div className="grid gap-6" data-admin-abonnements>
      {!b.open && (
        <Alert tone="info" title="Les abonnements sont fermés.">
          Personne ne peut s&apos;abonner et personne n&apos;est coupé.{" "}
          <Link href="/plateforme/abonnements/reglages" className="underline">
            Ajoutez votre identifiant créancier et votre IBAN
          </Link>{" "}
          pour les ouvrir.
        </Alert>
      )}
      <Tiles
        items={[
          ["Restaurants abonnés", b.places, "249 € HT par mois et par restaurant"],
          ["Total par mois", centsLabel(b.monthlyHt), "Hors taxes, remises comprises, d'après les contrats"],
          ["À recevoir par virement", centsLabel(b.owedTtc), "TTC, factures à régler"],
        ]}
      />
      {b.todo.length > 0 && (
        <Card data-a-faire>
          <CardTitle>À faire</CardTitle>
          <ul className="divide-y divide-border">
            {b.todo.map((t) => (
              <li key={t.text}>
                <Link
                  href={t.href}
                  className="flex min-h-11 items-center justify-between gap-3 py-2.5 text-sm hover:text-accent"
                >
                  <span className="min-w-0">{t.text}</span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {b.open && without.length > 0 && (
        <Card data-sans-offre>
          <CardTitle hint="Inscrits avant l'offre payante : ils ne sont ni facturés, ni coupés. Pour un seul membre, ouvrez sa fiche.">
            {pluriel(without.length, "membre sans offre", "membres sans offre")}
          </CardTitle>
          {without.length > 12 ? (
            <details className="mb-3 text-sm">
              <summary className="flex min-h-11 cursor-pointer items-center font-medium text-accent">
                Voir les noms
              </summary>
              {names}
            </details>
          ) : (
            names
          )}
          <AdminDialog
            id="offre-membres"
            title="Leur donner à tous l'offre de lancement"
            triggerClass={smallButton}
            trigger="Leur donner à tous l'offre de lancement"
          >
            <ActionForm action={openOfferAction} submit="Donner l'offre et prévenir" pending="…">
              <p className="text-meta text-muted">
                Six mois gratuits à partir d&apos;aujourd&apos;hui, puis 249 € HT par mois s&apos;ils s&apos;abonnent.
                Chacun reçoit un e-mail tout de suite.
              </p>
              <AdminCodeField id="code-offre" />
            </ActionForm>
          </AdminDialog>
        </Card>
      )}
      <Card data-membres id="membres" className="scroll-mt-24">
        <CardTitle>Membres</CardTitle>
        {!b.members.length ? (
          <EmptyState title="Aucun membre avec une offre pour le moment." />
        ) : (
          <>
            {b.members.length > 1 && (
              <>
                <ListSearch
                  q={q}
                  label="Rechercher un membre ou un restaurant abonné"
                  placeholder="Membre ou restaurant"
                  anchor="membres"
                  hidden={filter !== "tous" ? { filtre: filter } : {}}
                />
                <FilterChips
                  label="État de l'abonnement"
                  active={filter}
                  items={memberFilters(b.members, q, filter).map((f) => ({ ...f, href: href(f.key) }))}
                />
              </>
            )}
            {!list.rows.length && <EmptyState title="Aucun membre ne correspond" />}
            <ul className="divide-y divide-border">
              {list.rows.map((m) => (
                <li key={m.id}>
                  <Link
                    href={`/plateforme/${m.id}`}
                    className="flex items-center justify-between gap-4 py-3 hover:bg-surface-2"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-body font-semibold">{m.name}</span>
                      <span className="block text-meta text-muted">
                        {m.live.length
                          ? `${pluriel(m.live.length, "restaurant")}, engagé jusqu'au ${dayFr(m.live.map((x) => x.engagedUntil).sort()[0]!)}`
                          : `Gratuit jusqu'au ${dayFr(parisDay(new Date(m.freeUntil.getTime() - 1)))}`}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1 text-right">
                      {m.live.length > 0 && !m.suspended && (
                        <span className="num block text-sm font-semibold">{centsLabel(m.monthlyHt)}</span>
                      )}
                      {m.owedTtc > 0 && (
                        <span className="num block text-meta text-danger">Doit {centsLabel(m.owedTtc)}</span>
                      )}
                      {m.suspended && <Badge tone="warning">Suspendu, non facturé</Badge>}
                      <Badge tone={STATE[m.state.kind].tone}>{STATE[m.state.kind].label}</Badge>
                      {m.alert && <Badge tone="warning">À vérifier</Badge>}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            {list.pages > 1 && (
              <Pager
                page={list.page}
                pages={list.pages}
                href={(n) => href(filter, n)}
                label="Pages des membres"
                className="mt-3"
              />
            )}
          </>
        )}
      </Card>
      {months.length > 0 && (
        <Card data-export-factures>
          <CardTitle hint="Factures et avoirs émis dans le mois, avec la TVA et le paiement, à remettre au comptable. La comptabilité officielle reste Pennylane.">
            Factures du mois
          </CardTitle>
          <form action="/plateforme/abonnements/factures" method="get" className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1 sm:max-w-xs">
              <Label htmlFor="mois-factures">Mois</Label>
              <Select id="mois-factures" name="mois" defaultValue={months[0]}>
                {months.map((m) => (
                  <option key={m} value={m}>
                    {monthFr(`${m}-01`)}
                  </option>
                ))}
              </Select>
            </div>
            <button type="submit" className={`${buttonClass("secondary", "sm")} h-10 shrink-0 pointer-coarse:h-11`}>
              Télécharger (CSV)
            </button>
          </form>
        </Card>
      )}
    </div>
  );
}

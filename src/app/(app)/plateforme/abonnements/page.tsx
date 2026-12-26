import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { dayFr, monthFr, parisDay } from "@/lib/billing/calendar";
import { MEMBERS_PER_PAGE, memberFilters, membersShown, parseMemberFilter } from "@/lib/billing/member-list";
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
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  Input,
  Label,
  Select,
  buttonClass,
} from "@/components/ui/primitives";
import { openOfferAction } from "../actions";
import { AdminCodeField } from "../admin-code-field";
import { AdminDialog } from "../admin-dialog";
import { platformMetadata } from "../metadata";
import { STATE, Tiles, smallButton } from "./parts";

export const generateMetadata = platformMetadata("Administration ALTAIR · Abonnements");
export const dynamic = "force-dynamic";

/** Admin ALTAIR › Abonnements : ce qu'il y a à faire, ce qui rentre, et tous les membres. */
export default async function SubscriptionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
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
    return `/plateforme/abonnements${str ? `?${str}` : ""}`;
  };
  const names = without.map((m) => m.name).join(", ");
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
          <ul className="list-disc space-y-2 pl-5 text-sm">
            {b.todo.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href="/plateforme/abonnements/prelevements" className={buttonClass("primary")}>
              Prélèvements
            </Link>
            <Link href="/plateforme/abonnements/impayes" className={buttonClass("secondary")}>
              Impayés
            </Link>
          </div>
        </Card>
      )}
      {b.open && without.length > 0 && (
        <Card data-sans-offre>
          <CardTitle hint="Inscrits avant l'offre payante : ils ne sont ni facturés, ni coupés.">
            {pluriel(without.length, "membre sans offre", "membres sans offre")}
          </CardTitle>
          {without.length > 12 ? (
            <details className="mb-3 text-sm">
              <summary className="cursor-pointer py-2 font-medium">Voir les noms</summary>
              <p className="break-words text-muted">{names}</p>
            </details>
          ) : (
            <p className="mb-3 break-words text-sm text-muted">{names}</p>
          )}
          <AdminDialog
            id="offre-membres"
            title="Leur donner l'offre de lancement"
            triggerClass={smallButton}
            trigger="Leur donner l'offre de lancement"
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
      <Card data-membres>
        <CardTitle>Membres</CardTitle>
        {!b.members.length ? (
          <EmptyState title="Aucun membre avec une offre pour le moment." />
        ) : (
          <>
            {b.members.length > 1 && (
              <>
                <form method="get" className="mb-4 flex gap-2" role="search">
                  {filter !== "tous" && <input type="hidden" name="filtre" value={filter} />}
                  <Input
                    name="q"
                    type="search"
                    defaultValue={q}
                    maxLength={100}
                    aria-label="Rechercher un membre ou un restaurant abonné"
                    placeholder="Membre ou restaurant"
                    className="min-w-0 flex-1"
                  />
                  <button
                    type="submit"
                    className={`${buttonClass("secondary", "sm")} h-10 shrink-0 pointer-coarse:h-11`}
                  >
                    Rechercher
                  </button>
                </form>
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
                      {m.live.length > 0 && (
                        <span className="num block text-sm font-semibold">{centsLabel(m.monthlyHt)}</span>
                      )}
                      {m.owedTtc > 0 && (
                        <span className="num block text-meta text-danger">Doit {centsLabel(m.owedTtc)}</span>
                      )}
                      <Badge tone={STATE[m.state.kind].tone}>{STATE[m.state.kind].label}</Badge>
                      {m.alert && <Badge tone="warning">À vérifier</Badge>}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            {list.total > MEMBERS_PER_PAGE && (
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

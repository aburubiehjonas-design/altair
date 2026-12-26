import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { dayFr, parisDay } from "@/lib/billing/calendar";
import { centsLabel } from "@/lib/billing/pricing";
import { pluriel } from "@/lib/format/pluriel";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { billingOverview } from "@/lib/services/billing/billing-admin";
import { membersWithoutOffer } from "@/lib/services/billing/billing-run";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState, buttonClass } from "@/components/ui/primitives";
import { openOfferAction } from "../actions";
import { AdminCodeField } from "../admin-code-field";
import { AdminDialog } from "../admin-dialog";
import { platformMetadata } from "../metadata";
import { STATE, Tiles, smallButton } from "./parts";

export const generateMetadata = platformMetadata("Administration ALTAIR · Abonnements");
export const dynamic = "force-dynamic";

/** Admin ALTAIR › Abonnements : ce qu'il y a à faire, ce qui rentre, et tous les membres. */
export default async function SubscriptionsPage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const [b, without] = await Promise.all([billingOverview(s.user.id), membersWithoutOffer(s.user.id)]);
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
          <ul className="divide-y divide-border">
            {b.members.map((m) => (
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
        )}
      </Card>
    </div>
  );
}

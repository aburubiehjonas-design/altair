import { offerShown } from "@/lib/billing/switch";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { dayFr } from "@/lib/billing/calendar";
import { invoicesShown } from "@/lib/billing/invoice-list";
import { centsLabel } from "@/lib/billing/pricing";
import { pluriel } from "@/lib/format/pluriel";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { debitsView } from "@/lib/services/billing/billing-admin";
import { uneLigne } from "@/lib/platform/texte";
import { pageParam, param } from "@/lib/web/params";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState } from "@/components/ui/primitives";
import { platformMetadata } from "../../metadata";
import { createBatchAction } from "../actions";
import { CreditDialog, INVOICES, InvoicePager, InvoiceSearch, MemberName } from "../parts";

export const generateMetadata = platformMetadata("Administration ALTAIR · Prélèvements");
export const dynamic = "force-dynamic";

/** Admin ALTAIR › Abonnements › Prélèvements : créer le fichier du mois, puis dire ce que la banque a répondu. */
export default async function DebitsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  if (!offerShown() || !(await isPlatformAdmin(s.user.id))) notFound();
  const [{ open, waiting, unsent, batches }, sp] = await Promise.all([debitsView(s.user.id), searchParams]);
  const q = uneLigne(param(sp.q)).slice(0, 100);
  const list = invoicesShown(waiting, { q, page: pageParam(sp.page), client: (i) => i.debtor });
  const total = waiting.reduce((n, i) => n + i.ttcCents, 0);
  return (
    <div className="grid gap-6" data-prelevements>
      <Card data-a-prelever id={INVOICES} className="scroll-mt-24">
        <CardTitle hint="Les factures partent le 10. Créez le fichier entre le 10 et le 13 et déposez-le sur le site de votre banque. Le débit a lieu le 15.">
          À prélever
        </CardTitle>
        {!waiting.length ? (
          <p className="text-sm text-muted">Aucune facture à prélever pour le moment.</p>
        ) : (
          <>
            <InvoiceSearch q={q} count={waiting.length} />
            {!list.rows.length && <EmptyState title="Aucune facture ne correspond" />}
            <ul className="mb-4 divide-y divide-border">
              {list.rows.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <span className="min-w-0 flex-1 basis-56">
                    <span className="block break-words font-semibold">{i.place}</span>
                    <span className="block break-words text-meta text-muted">
                      <MemberName name={i.debtor} id={i.organizationId} /> · {i.number} · le {dayFr(i.dueOn)}
                    </span>
                  </span>
                  <span className="num font-semibold">{centsLabel(i.ttcCents)}</span>
                  <CreditDialog id={i.id} number={i.number} />
                </li>
              ))}
            </ul>
            <InvoicePager path="/plateforme/abonnements/prelevements" q={q} page={list.page} pages={list.pages} />
            <ActionForm
              action={createBatchAction}
              submit={`Créer le fichier : ${pluriel(waiting.length, "prélèvement")}, ${centsLabel(total)}`}
              pending="Création…"
              confirm="Créer le fichier de prélèvements ? Chaque facture n'y entre qu'une fois. Rien ne part tout seul à la banque."
            />
          </>
        )}
        {unsent > 0 && (
          <p className="mt-3 text-sm text-muted">
            {pluriel(unsent, "facture part", "factures partent")} encore par e-mail : prélevable cinq jours après.
          </p>
        )}
        {!open && (
          <Alert tone="info" title="Les abonnements sont fermés.">
            <Link href="/plateforme/abonnements/reglages" className="underline">
              Ajoutez d&apos;abord votre identifiant créancier et votre IBAN
            </Link>
            .
          </Alert>
        )}
      </Card>
      <Card data-fichiers>
        <CardTitle>Fichiers créés</CardTitle>
        {!batches.length ? (
          <p className="text-sm text-muted">Aucun fichier pour le moment.</p>
        ) : (
          <ul className="divide-y divide-border">
            {batches.map((b) => (
              <li key={b.id}>
                <Link
                  href={`/plateforme/abonnements/prelevements/${b.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm hover:bg-surface-2"
                >
                  <span className="min-w-0 flex-1 basis-56">
                    <span className="block font-semibold">Débit du {dayFr(b.collectOn)}</span>
                    <span className="block text-meta text-muted">
                      {b.reference} · {pluriel(b.count, "prélèvement")}
                    </span>
                  </span>
                  <span className="num font-semibold">{centsLabel(b.totalCents)}</span>
                  <Badge tone={b.cancelledAt ? "neutral" : b.confirmedAt ? "success" : "warning"}>
                    {b.cancelledAt ? "Abandonné" : b.confirmedAt ? "Encaissé" : "À confirmer"}
                  </Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

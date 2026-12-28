import { offerShown } from "@/lib/billing/switch";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { dayFr, daysBetween, parisDay } from "@/lib/billing/calendar";
import { invoicesShown, owedBy } from "@/lib/billing/invoice-list";
import { centsLabel } from "@/lib/billing/pricing";
import { pluriel } from "@/lib/format/pluriel";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { unpaidView } from "@/lib/services/billing/billing-admin";
import { uneLigne } from "@/lib/platform/texte";
import { pageParam, param } from "@/lib/web/params";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState } from "@/components/ui/primitives";
import { platformMetadata } from "../../metadata";
import { markAllTransfersAction, markTransferAction, undoTransferAction } from "../actions";
import { CreditDialog, INVOICES, InvoicePager, InvoiceSearch, MemberName, smallButton } from "../parts";

export const generateMetadata = platformMetadata("Administration ALTAIR · Impayés");
export const dynamic = "force-dynamic";

/** Admin ALTAIR › Abonnements › Impayés : virements attendus, et derniers virements enregistrés. */
export default async function UnpaidPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  if (!offerShown() || !(await isPlatformAdmin(s.user.id))) notFound();
  const [{ owed, received }, sp] = await Promise.all([unpaidView(s.user.id), searchParams]);
  const q = uneLigne(param(sp.q)).slice(0, 100);
  const payer = (i: (typeof owed)[number]) => i.accountRef;
  const list = invoicesShown(owed, { q, page: pageParam(sp.page), client: (i) => i.buyer.name, payer });
  const debts = owedBy(owed, payer);
  /** Le bouton « tout réglé » d'un client : une fois, sur sa première facture affichée. */
  const first = new Map([...list.rows].reverse().map((i) => [payer(i), i.id]));
  const now = new Date();
  const today = parisDay(now);
  return (
    <div className="grid gap-6" data-impayes>
      <Card id={INVOICES} className="scroll-mt-24">
        <CardTitle
          action={
            owed.length > 0 && (
              <span className="num shrink-0 text-body font-semibold">
                {centsLabel(owed.reduce((n, i) => n + i.ttcCents, 0))}
              </span>
            )
          }
          hint="Cherchez la référence sur votre compte bancaire. L'accès du membre rouvre dès que vous enregistrez son virement. Les virements annoncés sont en tête."
        >
          Virements attendus
        </CardTitle>
        {!owed.length ? (
          <p className="text-sm text-muted">Aucune facture à régler. Tout est à jour.</p>
        ) : (
          <>
            <InvoiceSearch q={q} count={owed.length} />
            {!list.rows.length && <EmptyState title="Aucune facture ne correspond" />}
            <ul className="divide-y divide-border">
              {list.rows.map((i) => {
                const late = daysBetween(i.dueOn, today);
                const debt = debts.get(payer(i))!;
                return (
                  <li key={i.id} className="space-y-2 py-4 text-sm">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="min-w-0 break-words font-semibold">
                        <MemberName name={i.buyer.name} id={i.organizationId} />{" "}
                        <span className="font-normal text-muted">· {i.place}</span>
                      </span>
                      <span className="num text-body font-semibold">{centsLabel(i.ttcCents)}</span>
                    </div>
                    <p className="text-meta text-muted">
                      Référence{" "}
                      <a href={`/plateforme/abonnements/document/facture/${i.id}`} className="underline">
                        {i.number}
                      </a>
                      , du {dayFr(i.periodStart)} au {dayFr(i.periodEnd)}. À payer le {dayFr(i.dueOn)}
                      {late > 0 && <span className="text-danger">, en retard de {pluriel(late, "jour")}</span>}. Contact
                      :{" "}
                      <a href={`mailto:${i.buyer.email}`} className="break-all underline">
                        {i.buyer.email}
                      </a>
                      {i.refusal ? `. Refus : ${i.refusal}` : ""}
                    </p>
                    {debt.count > 1 && (
                      <p className="text-meta text-muted" data-total-client>
                        Ce client doit {centsLabel(debt.ttc)} en tout, pour {pluriel(debt.count, "facture")} : un seul
                        virement peut toutes les régler.
                      </p>
                    )}
                    {debt.count > 1 && first.get(payer(i)) === i.id && (
                      <ActionForm
                        action={markAllTransfersAction}
                        hidden={{ id: i.id, total: String(debt.ttc) }}
                        submit={`Virement de ${centsLabel(debt.ttc)} reçu : tout est réglé`}
                        quoi={i.buyer.name}
                        pending="…"
                        confirm={`Un virement de ${centsLabel(debt.ttc)} est bien sur votre compte ? Les ${debt.count} factures de ce client passent en « Payée ».`}
                        buttonClass={smallButton}
                      />
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={i.blocksFrom && i.blocksFrom > now ? "warning" : "danger"}>
                        {!i.organizationId
                          ? "Ancien compte"
                          : i.blocksFrom && i.blocksFrom > now
                            ? `Accès ouvert jusqu'au ${dayFr(parisDay(new Date(i.blocksFrom.getTime() - 1)))}`
                            : "Accès fermé"}
                      </Badge>
                      {i.declaredAt && <Badge tone="info">Virement annoncé le {dayFr(parisDay(i.declaredAt))}</Badge>}
                    </div>
                    <div className="flex flex-wrap items-start gap-2">
                      <ActionForm
                        action={markTransferAction}
                        hidden={{ id: i.id }}
                        submit="Virement reçu"
                        quoi={i.number}
                        pending="…"
                        confirm={`Le virement de ${centsLabel(i.ttcCents)} est bien sur votre compte ?`}
                        buttonClass={smallButton}
                      />
                      <CreditDialog id={i.id} number={i.number} />
                    </div>
                  </li>
                );
              })}
            </ul>
            <InvoicePager path="/plateforme/abonnements/impayes" q={q} page={list.page} pages={list.pages} />
          </>
        )}
      </Card>
      {received.length > 0 && (
        <Card data-virements>
          <CardTitle>Derniers virements reçus</CardTitle>
          <ul className="divide-y divide-border">
            {received.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <span className="min-w-0 flex-1 basis-56">
                  <span className="block break-words font-semibold">
                    <MemberName name={i.buyer.name} id={i.organizationId} />
                  </span>
                  <span className="block text-meta text-muted">
                    {i.number}, reçu le {dayFr(parisDay(i.paidAt!))}
                  </span>
                </span>
                <span className="num font-semibold">{centsLabel(i.ttcCents)}</span>
                <ActionForm
                  action={undoTransferAction}
                  hidden={{ id: i.id }}
                  submit="C'était une erreur"
                  quoi={i.number}
                  pending="…"
                  confirm="Remettre cette facture à régler ? L'accès du membre se referme si son mois a commencé."
                  buttonClass={smallButton}
                />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

import type { Metadata } from "next";
import { LuDehors } from "@/components/ui/lu-dehors";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { listCustomerInvoices } from "@/lib/services/finance/customer-invoices";
import { pennylaneCustomers } from "@/lib/services/finance/pennylane-lists";
import { Money, formatEUR } from "@/lib/finance";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { NeverReadAlert } from "@/components/finance/never-read";
import { neverReadInPennylane } from "@/lib/services/finance/pennylane-commun";
import { ConfirmForm } from "@/components/finance/confirm-form";
import { saleAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";
import { ownKey } from "@/lib/web/params";
import { SALE_STATES, saleState, toCollect } from "@/lib/pennylane/sale-state";
import { logged } from "@/lib/fallback";

export const metadata: Metadata = { title: "Factures client" };
const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
/** Résultat d'un geste (codes fixes : aucun texte venu de l'adresse n'est affiché). */
const PL: Record<string, { ok: boolean; text: string }> = {
  creee: { ok: true, text: "Brouillon créé dans Pennylane." },
  creee_finalisee: { ok: true, text: "Facture créée et finalisée dans Pennylane." },
  finalisee: { ok: true, text: "Facture finalisée dans Pennylane." },
  envoyee: { ok: true, text: "Facture envoyée au client par Pennylane." },
  non_confirme: { ok: false, text: "Geste non confirmé : rien n'a été changé dans Pennylane." },
  payee: { ok: true, text: "Facture marquée payée dans Pennylane." },
  deja_envoyee: { ok: false, text: "Cette facture a déjà été envoyée." },
  pas_pret: { ok: false, text: "Pennylane prépare encore le PDF : réessayez dans quelques minutes." },
  droit: {
    ok: false,
    text: "La clé d'accès Pennylane n'a pas ce droit : recréez-la en suivant la page Finance › Pennylane.",
  },
  refusee: { ok: false, text: "Pennylane refuse ce changement." },
  erreur: {
    ok: false,
    text: "Pennylane n'a pas répondu. Vérifiez dans Pennylane si le changement est passé avant de réessayer.",
  },
};
const btn =
  "h-9 rounded-lg border border-border bg-surface px-3 text-sm font-semibold text-fg hover:border-border-strong hover:bg-surface-2";

async function nomsClients(ctx: AccessContext, etablissements: string[]) {
  const listes = await Promise.all(
    etablissements.map(async (e) =>
      ((await pennylaneCustomers(ctx, e).catch(logged("factures/clients", null))) ?? []).map(
        (c) => [`${e}:${c.id}`, c.name] as const,
      ),
    ),
  );
  return new Map(listes.flat());
}

const nomClient = async (names: Promise<Map<string, string>>, cle: string) => (await names).get(cle) ?? "Client";

/** Ventes facturées dans Pennylane (lot 4 « Pennylane dans ALTAIR ») : factures client, gestes d'un clic. */
export default async function SalesInvoicesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const write = hasPermission(s.ctx, "pennylane.write");
  const rows = await listCustomerInvoices(s.ctx, scope.establishmentIds);
  // Nom du client lu dans Pennylane quand la facture ne le porte pas (la liste ne donne que customer.id).
  // La liste s'affiche sans l'attendre (C10-186).
  const names = nomsClients(s.ctx, [...new Set(rows.filter((r) => !r.thirdParty).map((r) => r.establishmentId))]);
  const who = (r: (typeof rows)[number]) => {
    const cid = ((r.raw as Record<string, unknown>).customer as { id?: unknown } | null)?.id;
    if (r.thirdParty || cid == null) return r.thirdParty ?? "Client";
    return (
      <LuDehors
        chez="Pennylane"
        attente="Client"
        partie={() => nomClient(names, `${r.establishmentId}:${String(cid)}`)}
      />
    );
  };
  const due = toCollect(rows);
  const neverRead = await neverReadInPennylane(s.ctx, scope.establishmentIds);
  const unknown = neverRead.length > 0 && neverRead.length === scope.establishmentIds.length;
  const plKey = ownKey(PL, sp.pl);
  const pl = plKey ? PL[plKey]! : null;
  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="Factures client"
        meta={
          unknown
            ? undefined
            : `À encaisser : ${formatEUR(due.total)}${due.unknown ? ` + ${pluriel(due.unknown, "facture")} au reste inconnu` : ""}`
        }
        actions={
          write && (
            <Link
              href={`/finance/factures/clients/nouvelle${scope.establishmentIds.length === 1 ? `?e=${scope.establishmentIds[0]}` : ""}`}
              className="inline-flex h-10 items-center rounded-lg bg-accent px-4 text-sm font-semibold text-white hover:bg-accent-strong"
            >
              Nouvelle facture
            </Link>
          )
        }
      />
      {pl && (
        <div className="mb-4" aria-live="polite">
          <Alert tone={pl.ok ? "success" : "warning"} title={pl.text} />
        </div>
      )}
      <NeverReadAlert
        names={neverRead.map((id) => scope.establishments.find((e) => e.id === id)?.name ?? "")}
        all={unknown}
        what="les factures"
        canConnect={hasPermission(s.ctx, "bank.view")}
      />
      {rows.length ? (
        <Card className="p-0">
          <ul className="divide-y divide-border/70">
            {rows.map((r) => {
              const st = SALE_STATES[saleState(r)];
              const raw = r.raw as Record<string, unknown>;
              const hidden = <input type="hidden" name="id" value={r.id} />;
              return (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3" data-sale={r.id}>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-fg">{who(r)}</p>
                    <p className="truncate text-xs text-muted">
                      {r.number ? `${r.number} · ` : ""}
                      {day(r.date)}
                      {r.paymentStatus === "partial"
                        ? ` · ${r.remaining ? `reste ${formatEUR(Money.of(r.remaining))}` : "payée en partie, reste inconnu"}`
                        : ""}
                      {r.label ? ` · ${r.label}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={st.tone}>{st.label}</Badge>
                    <span className="num w-24 text-right text-sm font-semibold">
                      {r.amount ? formatEUR(Money.of(r.amount)) : "Donnée manquante"}
                    </span>
                    {write && saleState(r) === "brouillon" && (
                      <ConfirmForm
                        action={saleAction}
                        message="La facture recevra son numéro définitif dans Pennylane : elle ne pourra plus être modifiée, seulement annulée par un avoir."
                        confirmLabel="Finaliser"
                      >
                        {hidden}
                        <input type="hidden" name="action" value="finalize" />
                        <button className={btn}>Finaliser</button>
                      </ConfirmForm>
                    )}
                    {write &&
                      saleState(r) !== "brouillon" &&
                      saleState(r) !== "annulee" &&
                      raw.email_status !== "sent" &&
                      raw.email_status !== "opened" && (
                        <ConfirmForm
                          action={saleAction}
                          message="Pennylane envoie la facture à l'e-mail du client."
                          confirmLabel="Envoyer"
                        >
                          {hidden}
                          <input type="hidden" name="action" value="send" />
                          <button className={btn}>Envoyer</button>
                        </ConfirmForm>
                      )}
                    {write && (r.paymentStatus === "unpaid" || r.paymentStatus === "partial") && (
                      <ConfirmForm
                        action={saleAction}
                        message="La facture sera marquée payée dans Pennylane."
                        confirmLabel="Marquer payée"
                      >
                        {hidden}
                        <input type="hidden" name="action" value="paid" />
                        <button className={btn}>Payée</button>
                      </ConfirmForm>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : unknown ? null : (
        <EmptyState title="Aucune facture client">
          Les factures que vous faites à vos clients dans Pennylane s&apos;affichent ici à la prochaine lecture.
        </EmptyState>
      )}
    </>
  );
}

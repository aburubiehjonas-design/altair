import { LienIci, RestaurantFiche } from "@/components/ui/lien-ici";
import { KeptSelect } from "@/components/ui/kept-select";
import { FormPending } from "@/components/ui/form-pending";
import type { Metadata } from "next";
import { LuDehors } from "@/components/ui/lu-dehors";
import { ownKey } from "@/lib/web/params";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { operationDetail, operationRecord } from "@/lib/services/finance/bank-operations";
import { pennylaneAllCategories } from "@/lib/services/finance/pennylane-lists";
import { Alert, Badge, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { categoryAction, matchAction, unmatchAction } from "./actions";
import { logged } from "@/lib/fallback";

export const metadata: Metadata = { title: "Opération" };
const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
/** Résultat d'un geste (codes fixes : aucun texte venu de l'adresse n'est affiché). */
const PL: Record<string, { ok: boolean; text: string }> = {
  categorie: { ok: true, text: "Catégorie enregistrée dans Pennylane." },
  justifiee: { ok: true, text: "Opération justifiée dans Pennylane." },
  defait: { ok: true, text: "Facture retirée de l'opération dans Pennylane." },
  droit: {
    ok: false,
    text: "La clé d'accès Pennylane n'a pas ce droit : recréez-la en suivant la page Finance › Pennylane.",
  },
  refusee: { ok: false, text: "Pennylane refuse ce changement pour cette opération." },
  erreur: {
    ok: false,
    text: "Pennylane n'a pas répondu. Vérifiez dans Pennylane si le changement est passé avant de réessayer.",
  },
};
const btn =
  "h-10 rounded-lg border border-border bg-surface px-3 text-sm font-semibold text-fg hover:border-border-strong hover:bg-surface-2";

export default async function OperationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("bank.view");
  const { id } = await params;
  const sp = await searchParams;
  const t = await operationRecord(s.ctx, id);
  if (!t) notFound();
  const plKey = ownKey(PL, sp.pl);
  const pl = plKey ? PL[plKey]! : null;
  const amount = t.amount ? Money.of(t.amount) : null;

  return (
    <>
      <RestaurantFiche id={t.establishmentId} />
      <PageHeader
        eyebrow="Finance › Opérations"
        title={t.label ?? "Opération"}
        meta={`${day(t.date)} · ${amount ? formatEUR(amount) : "Donnée manquante"}`}
        actions={
          <LienIci href="/banque/mouvements" className={`${btn} inline-flex items-center gap-1.5`}>
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Opérations
          </LienIci>
        }
      />
      {pl && (
        <div className="mb-4" aria-live="polite">
          <Alert tone={pl.ok ? "success" : "warning"} title={pl.text} />
        </div>
      )}
      <LuDehors chez="Pennylane" cle={t.id} partie={() => Cartes({ ctx: s.ctx, id: t.id })} />
    </>
  );
}

/** Factures reliées ou possibles, et catégorie : lues en direct chez Pennylane. */
async function Cartes({ ctx, id }: { ctx: AccessContext; id: string }) {
  const write = hasPermission(ctx, "pennylane.write");
  const fiche = await operationRecord(ctx, id);
  if (!fiche) return null;
  const [d, toutes] = await Promise.all([
    operationDetail(ctx, id),
    write ? pennylaneAllCategories(ctx, fiche.establishmentId).catch(logged("mouvements/[id]", null)) : null,
  ]);
  if (!d) return null;
  const t = d.record;
  const want = d.out ? "out" : "in";
  const cats = toutes?.filter((c) => c.direction === null || c.direction === want);
  const hidden = <input type="hidden" name="id" value={t.id} />;
  const deposit = `/finance/factures/deposer?${new URLSearchParams({ e: t.establishmentId, tx: t.id })}`;
  return (
    <>
      <div className="grid max-w-4xl gap-4 md:grid-cols-2">
        <Card data-section="operation-invoices">
          <CardTitle>{d.out ? "Facture fournisseur" : "Facture client"}</CardTitle>
          {d.row.toJustify && (
            <p className="mb-2">
              <Badge tone="warning">À justifier</Badge>
            </p>
          )}
          {d.matched === null && (
            <p className="text-sm text-muted">Pennylane n'a pas répondu : factures reliées inconnues.</p>
          )}
          {d.matched?.map((m) => (
            <div key={`${m.type}${m.id}`} className="flex items-center justify-between gap-3 py-1.5 text-sm">
              {m.recordId && m.type === "supplier" ? (
                <Link
                  href={`/finance/factures/${m.recordId}`}
                  className="truncate font-medium text-accent hover:underline"
                >
                  {m.label}
                </Link>
              ) : (
                <span className="truncate font-medium text-fg">{m.label}</span>
              )}
              {write && (
                <form action={unmatchAction}>
                  <FormPending />
                  {hidden}
                  <input type="hidden" name="type" value={m.type} />
                  <input type="hidden" name="invoice" value={m.id} />
                  <button className={btn}>Défaire</button>
                </form>
              )}
            </div>
          ))}
          {d.candidates.map((c) => (
            <div
              key={c.id}
              className="flex items-center justify-between gap-3 border-t border-border/70 py-2 text-sm first:border-0"
            >
              <div className="min-w-0">
                <p className="truncate font-medium text-fg">
                  {c.credit ? "Avoir · " : ""}
                  {c.thirdParty ?? "Facture"}
                  {c.number ? ` · ${c.number}` : ""}
                </p>
                <p className="text-xs text-muted">
                  {day(c.date)} · {formatEUR(Money.of(c.amount))}
                  {c.exact ? "" : " (montant proche)"}
                </p>
              </div>
              {write && (
                <form action={matchAction}>
                  <FormPending />
                  {hidden}
                  <input type="hidden" name="invoice" value={c.id} />
                  <button className={btn}>Justifier</button>
                </form>
              )}
            </div>
          ))}
          {!d.candidates.length && !d.matched?.length && (
            <p className="text-sm text-muted">Aucune facture au même montant.</p>
          )}
          {write && d.out && !d.matched?.length && (
            <Link
              href={deposit}
              className="mt-3 inline-flex h-10 items-center rounded-lg bg-accent px-4 text-sm font-semibold text-white hover:bg-accent-strong"
            >
              Ajouter le justificatif
            </Link>
          )}
        </Card>

        <Card data-section="operation-category">
          <CardTitle>Catégorie</CardTitle>
          <p className="text-sm font-medium text-fg">
            {d.row.categories.length ? d.row.categories.join(", ") : "Aucune"}
          </p>
          {write && cats && cats.length > 0 && (
            <form action={categoryAction} className="mt-3 flex gap-2">
              <FormPending />
              {hidden}
              <KeptSelect
                name="category"
                aria-label="Catégorie"
                defaultValue={(t.categories ?? [])[0]?.id ?? ""}
                required
                className="h-10 min-w-0 flex-1 rounded-lg border border-border bg-surface px-2 text-sm text-fg"
              >
                <option value="" disabled>
                  Choisir…
                </option>
                {cats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </KeptSelect>
              <button className={btn}>Ranger</button>
            </form>
          )}
        </Card>
      </div>
    </>
  );
}

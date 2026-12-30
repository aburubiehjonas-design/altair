import { FormPending } from "@/components/ui/form-pending";
import type { Metadata } from "next";
import { LuDehors } from "@/components/ui/lu-dehors";
import { LienIci } from "@/components/ui/lien-ici";
import { requirePage } from "@/lib/auth/session";
import { addDays } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { pennylaneSuppliers, pennylaneRelie } from "@/lib/services/finance/pennylane-lists";
import { operationRecord } from "@/lib/services/finance/bank-operations";
import { Money } from "@/lib/finance";
import { Alert, Card, Input, Label, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { depositAction } from "./actions";
import { logged } from "@/lib/fallback";
import { ownKey } from "@/lib/web/params";

export const metadata: Metadata = { title: "Déposer une facture" };

/** Résultat d'un dépôt (codes fixes : aucun texte venu de l'adresse n'est affiché). */
const PL: Record<string, string> = {
  fichier: "Choisissez un PDF ou une photo (JPEG, PNG).",
  trop_gros: "Fichier trop lourd : 5 Mo au plus.",
  fournisseur: "Choisissez le fournisseur.",
  droit: "La clé d'accès Pennylane n'a pas ce droit : recréez-la en suivant la page Finance › Pennylane.",
  pas_pret: "Pennylane prépare encore le fichier : réessayez dans une minute.",
  refusee: "Pennylane refuse cette facture : vérifiez les dates et le montant.",
  deja_fait: "Cette facture vient déjà d'être déposée dans Pennylane : rien n'a été renvoyé.",
  interrompu:
    "Un envoi identique a été interrompu : la facture est peut-être déjà dans Pennylane. Vérifiez-y avant de recommencer.",
  erreur: "Pennylane n'a pas répondu. Réessayez : ALTAIR vous dira si la facture est peut-être déjà partie.",
};
const field = "h-10 w-full rounded-lg border border-border bg-surface px-2 text-sm text-fg";
const VAT = [
  { v: "0.2", l: "20 %" },
  { v: "0.1", l: "10 %" },
  { v: "0.055", l: "5,5 %" },
  { v: "0.021", l: "2,1 %" },
  { v: "0", l: "0 %" },
];

export default async function DepositPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("pennylane.write");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishmentIds[0] ?? null;
  // Pennylane muet : le formulaire reste, seule la liste manque (C10-186). « Pas relié » s'affichait à tort.
  const relie = est ? await pennylaneRelie(s.ctx, est).catch(logged("factures/deposer", false)) : false;
  const suppliers = est && relie ? pennylaneSuppliers(s.ctx, est).catch(logged("factures/deposer", null)) : null;
  const plKey = ownKey(PL, sp.pl);
  const pl = plKey ? PL[plKey] : null;
  const today = todayParis();
  // Justificatif d'une opération bancaire (lot 3) : montant et date repris de l'opération, puis rapprochement.
  const op =
    typeof sp.tx === "string" && /^[0-9a-f-]{36}$/i.test(sp.tx)
      ? await operationRecord(s.ctx, sp.tx).catch(logged("factures/deposer", null))
      : null;
  const opAmount = op?.amount ? Money.of(op.amount) : null;
  const prefillAmount = opAmount
    ? (opAmount.isNegative() ? opAmount.negate() : opAmount).toFixed().replace(".", ",")
    : "";
  const prefillDate = op?.date ?? today;

  return (
    <>
      <PageHeader
        eyebrow="Finance › Factures"
        title="Déposer une facture"
        description={op ? `Justificatif de « ${op.label ?? "l'opération"} ».` : "Le fichier part dans Pennylane."}
      />
      {pl && (
        <div className="mb-4" aria-live="polite">
          <Alert tone="warning" title={pl} />
        </div>
      )}
      <Card className="max-w-xl">
        {scope.establishments.length > 1 && (
          <form method="get" className="mb-4 flex gap-2">
            <select name="e" defaultValue={est ?? ""} aria-label="Restaurant" className={field}>
              {scope.establishments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
            <button className="h-10 shrink-0 rounded-lg border border-border px-3 text-sm font-semibold">
              Changer
            </button>
          </form>
        )}
        {!est || !suppliers ? (
          <p className="text-sm text-muted">
            Pennylane n'est pas relié pour ce restaurant.{" "}
            <LienIci href="/banque/pennylane" className="text-accent hover:underline">
              Relier Pennylane
            </LienIci>
          </p>
        ) : (
          <form action={depositAction} className="space-y-4" data-form="deposit">
            <FormPending />
            <input type="hidden" name="e" value={est} />
            {op && <input type="hidden" name="tx" value={op.id} />}
            <div>
              <Label htmlFor="d-file">Facture (PDF ou photo)</Label>
              <input
                id="d-file"
                name="file"
                type="file"
                accept="application/pdf,image/jpeg,image/png"
                required
                className="block w-full text-sm text-fg file:mr-3 file:h-10 file:rounded-lg file:border-0 file:bg-surface-2 file:px-3 file:font-semibold"
              />
            </div>
            <div>
              <Label htmlFor="d-supplier">Fournisseur</Label>
              <LuDehors
                chez="Pennylane"
                cle={est}
                attente={<FournisseurChoix liste={[]} attente />}
                partie={() => FournisseurLus({ liste: suppliers })}
              />
              <Input
                name="newSupplier"
                placeholder="Nom du nouveau fournisseur"
                maxLength={200}
                aria-label="Nom du nouveau fournisseur"
                className="mt-2"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="d-amount">Montant TTC (€)</Label>
                <Input id="d-amount" name="amount" inputMode="decimal" required defaultValue={prefillAmount} />
              </div>
              <div>
                <Label htmlFor="d-vat">TVA</Label>
                <select id="d-vat" name="vat" defaultValue="0.055" className={field}>
                  {VAT.map((x) => (
                    <option key={x.v} value={x.v}>
                      {x.l}
                    </option>
                  ))}
                </select>
              </div>
              <details className="col-span-2" data-second-rate>
                <summary className="cursor-pointer text-sm font-medium text-muted">Facture à deux taux de TVA</summary>
                <div className="mt-2 grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="d-amount2">Dont TTC au second taux (€)</Label>
                    <Input id="d-amount2" name="amount2" inputMode="decimal" />
                  </div>
                  <div>
                    <Label htmlFor="d-vat2">Second taux</Label>
                    <select id="d-vat2" name="vat2" defaultValue="0.2" className={field}>
                      {VAT.map((x) => (
                        <option key={x.v} value={x.v}>
                          {x.l}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </details>
              <div>
                <Label htmlFor="d-date">Date</Label>
                <Input id="d-date" name="date" type="date" defaultValue={prefillDate} required />
              </div>
              <div>
                <Label htmlFor="d-deadline">Échéance</Label>
                <Input id="d-deadline" name="deadline" type="date" defaultValue={addDays(prefillDate, 30)} required />
              </div>
            </div>
            <div>
              <Label htmlFor="d-number">Numéro (facultatif)</Label>
              <Input id="d-number" name="number" maxLength={100} />
            </div>
            <button className="h-11 w-full rounded-lg bg-accent px-4 text-sm font-semibold text-white hover:bg-accent-strong">
              Envoyer dans Pennylane
            </button>
          </form>
        )}
      </Card>
    </>
  );
}

/** Pendant la lecture, le choix vide et obligatoire retient l'envoi sans effacer la saisie. */
function FournisseurChoix({ liste, attente = false }: { liste: { id: string; name: string }[]; attente?: boolean }) {
  return (
    <select id="d-supplier" name="supplier" required defaultValue="" className={field}>
      <option value="" disabled>
        {attente ? "Lecture chez Pennylane…" : "Choisir…"}
      </option>
      {liste.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
      {!attente && <option value="nouveau">Nouveau fournisseur…</option>}
    </select>
  );
}

async function FournisseurLus({ liste }: { liste: Promise<{ id: string; name: string }[] | null> }) {
  const lue = await liste;
  return (
    <>
      <FournisseurChoix liste={lue ?? []} />
      {lue === null && (
        <p role="status" className="mt-1 text-sm text-warning">
          Pennylane n&apos;a pas répondu : votre liste n&apos;est pas affichée. Rechargez la page dans un instant.
        </p>
      )}
    </>
  );
}

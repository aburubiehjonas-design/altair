import { FormPending } from "@/components/ui/form-pending";
import type { Metadata } from "next";
import { LuDehors } from "@/components/ui/lu-dehors";
import { LienIci } from "@/components/ui/lien-ici";
import { requirePage } from "@/lib/auth/session";
import { addDays } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { pennylaneCustomers, pennylaneRelie } from "@/lib/services/finance/pennylane-lists";
import { Alert, Card, Input, Label, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../../../scope-data";
import { newSaleAction } from "../actions";
import { logged } from "@/lib/fallback";
import { ownKey } from "@/lib/web/params";

export const metadata: Metadata = { title: "Nouvelle facture client" };

const PL: Record<string, string> = {
  client: "Choisissez le client.",
  adresse: "Adresse du nouveau client incomplète (rue, code postal, ville).",
  droit: "La clé d'accès Pennylane n'a pas ce droit : recréez-la en suivant la page Finance › Pennylane.",
  refusee: "Pennylane refuse cette facture : vérifiez les lignes et les dates.",
  pas_pret: "Pennylane est occupé : réessayez dans quelques minutes.",
  deja_fait: "Cette facture vient déjà d'être créée dans Pennylane : rien n'a été renvoyé.",
  interrompu:
    "Un envoi identique a été interrompu : la facture est peut-être déjà dans Pennylane. Vérifiez-y avant de recommencer.",
  erreur: "Pennylane n'a pas répondu. Réessayez : ALTAIR vous dira si la facture est peut-être déjà partie.",
};
const field = "h-10 w-full rounded-lg border border-border bg-surface px-2 text-sm text-fg";
const VAT = [
  { v: "0.1", l: "10 %" },
  { v: "0.2", l: "20 %" },
  { v: "0.055", l: "5,5 %" },
  { v: "0", l: "0 %" },
];

/** Une ligne de facture ; seule la première est obligatoire. */
function SaleLine({ i }: { i: number }) {
  return (
    <div className="grid grid-cols-[70px_1fr_90px] gap-2 max-sm:mb-4 sm:grid-cols-[1fr_70px_100px_90px]">
      <Input
        name={`l${i}`}
        className="max-sm:col-span-3"
        placeholder={i === 0 ? "Menu groupe" : "Libellé"}
        aria-label={`Libellé ${i + 1}`}
        required={i === 0}
      />
      <Input name={`q${i}`} placeholder="Qté" aria-label={`Quantité ${i + 1}`} inputMode="decimal" required={i === 0} />
      <Input
        name={`p${i}`}
        placeholder="Prix HT"
        aria-label={`Prix HT ${i + 1}`}
        inputMode="decimal"
        required={i === 0}
      />
      <select name={`t${i}`} aria-label={`TVA ${i + 1}`} defaultValue="0.1" className={field}>
        {VAT.map((x) => (
          <option key={x.v} value={x.v}>
            {x.l}
          </option>
        ))}
      </select>
    </div>
  );
}

export default async function NewSalePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("pennylane.write");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishmentIds[0] ?? null;
  // Pennylane muet : le formulaire reste, seule la liste manque (C10-186). « Pas relié » s'affichait à tort.
  const relie = est ? await pennylaneRelie(s.ctx, est).catch(logged("clients/nouvelle", false)) : false;
  const customers = est && relie ? pennylaneCustomers(s.ctx, est).catch(logged("clients/nouvelle", null)) : null;
  const plKey = ownKey(PL, sp.pl);
  const pl = plKey ? PL[plKey] : null;
  const today = todayParis();
  return (
    <>
      <PageHeader eyebrow="Finance › Factures client" title="Nouvelle facture" description="Créée dans Pennylane." />
      {pl && (
        <div className="mb-4" aria-live="polite">
          <Alert tone="warning" title={pl} />
        </div>
      )}
      <Card className="max-w-3xl">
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
        {!est || !customers ? (
          <p className="text-sm text-muted">
            Pennylane n'est pas relié pour ce restaurant.{" "}
            <LienIci href="/banque/pennylane" className="text-accent hover:underline">
              Relier Pennylane
            </LienIci>
          </p>
        ) : (
          <form action={newSaleAction} className="space-y-4" data-form="new-sale">
            <FormPending />
            <input type="hidden" name="e" value={est} />
            <div>
              <Label htmlFor="s-customer">Client</Label>
              <LuDehors
                chez="Pennylane"
                cle={est}
                attente={<ClientChoix liste={[]} attente />}
                partie={() => ClientLus({ liste: customers })}
              />
              <details className="mt-2 rounded-lg border border-border p-3">
                <summary className="cursor-pointer text-sm font-semibold text-fg">Nouveau client</summary>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  <select name="ctype" aria-label="Type de client" className={field} defaultValue="company">
                    <option value="company">Entreprise</option>
                    <option value="individual">Particulier</option>
                  </select>
                  <Input name="cname" placeholder="Nom de l'entreprise" aria-label="Nom de l'entreprise" />
                  <Input name="cfirst" placeholder="Prénom (particulier)" aria-label="Prénom" />
                  <Input name="clast" placeholder="Nom (particulier)" aria-label="Nom" />
                  <Input name="cemail" type="email" placeholder="E-mail" aria-label="E-mail du client" />
                  <Input name="caddress" placeholder="Adresse" aria-label="Adresse" />
                  <Input name="cpostal" placeholder="Code postal" aria-label="Code postal" inputMode="numeric" />
                  <Input name="ccity" placeholder="Ville" aria-label="Ville" />
                </div>
              </details>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="s-date">Date</Label>
                <Input id="s-date" name="date" type="date" defaultValue={today} required />
              </div>
              <div>
                <Label htmlFor="s-deadline">Échéance</Label>
                <Input id="s-deadline" name="deadline" type="date" defaultValue={addDays(today, 30)} required />
              </div>
            </div>
            <div>
              <Label htmlFor="s-label">Objet (facultatif)</Label>
              <Input id="s-label" name="label" maxLength={200} placeholder="Privatisation du 20/12" />
            </div>
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm font-medium text-fg">Lignes (prix HT)</legend>
              <SaleLine i={0} />
              <details>
                <summary className="cursor-pointer py-2 text-sm font-semibold text-accent">
                  Ajouter d&apos;autres lignes
                </summary>
                <div className="mt-2 space-y-2">
                  {[1, 2, 3, 4].map((i) => (
                    <SaleLine key={i} i={i} />
                  ))}
                </div>
              </details>
            </fieldset>
            <div className="flex flex-wrap gap-2">
              <button
                name="mode"
                value="draft"
                className="h-11 flex-1 rounded-lg border border-border bg-surface px-4 text-sm font-semibold text-fg"
              >
                Enregistrer en brouillon
              </button>
              <button
                name="mode"
                value="finalize"
                className="h-11 flex-1 rounded-lg bg-accent px-4 text-sm font-semibold text-white hover:bg-accent-strong"
              >
                Créer et finaliser
              </button>
            </div>
          </form>
        )}
      </Card>
    </>
  );
}

/** Pendant la lecture, le choix vide et obligatoire retient l'envoi sans effacer la saisie. */
function ClientChoix({ liste, attente = false }: { liste: { id: string; name: string }[]; attente?: boolean }) {
  return (
    <select id="s-customer" name="customer" required defaultValue="" className={field}>
      <option value="" disabled>
        {attente ? "Lecture chez Pennylane…" : "Choisir…"}
      </option>
      {liste.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
      {!attente && <option value="nouveau">Nouveau client…</option>}
    </select>
  );
}

async function ClientLus({ liste }: { liste: Promise<{ id: string; name: string }[] | null> }) {
  const lue = await liste;
  return (
    <>
      <ClientChoix liste={lue ?? []} />
      {lue === null && (
        <p role="status" className="mt-1 text-sm text-warning">
          Pennylane n&apos;a pas répondu : votre liste n&apos;est pas affichée. Rechargez la page dans un instant.
        </p>
      )}
    </>
  );
}

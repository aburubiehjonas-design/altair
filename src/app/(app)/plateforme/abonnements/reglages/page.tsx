import { offerShown } from "@/lib/billing/switch";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { EDITOR } from "@/lib/site/legal";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { settingsView } from "@/lib/services/billing/settings";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, Input, Label, Select } from "@/components/ui/primitives";
import { AdminCodeField } from "../../admin-code-field";
import { platformMetadata } from "../../metadata";
import { saveSettingsAction } from "../actions";

export const generateMetadata = platformMetadata("Administration ALTAIR · Réglages des abonnements");
export const dynamic = "force-dynamic";

const Help = ({ children }: { children: React.ReactNode }) => <p className="mt-1 text-meta text-muted">{children}</p>;

/** Admin ALTAIR › Abonnements › Réglages : ce que la banque du fondateur lui a donné. Les enregistrer ouvre les abonnements. */
export default async function BillingSettingsPage() {
  const s = await requirePage();
  if (!offerShown() || !(await isPlatformAdmin(s.user.id))) notFound();
  const v = await settingsView(s.user.id);
  return (
    <div className="grid items-start gap-6 lg:grid-cols-2" data-reglages-abonnements>
      <Card>
        <CardTitle hint={`Ils apparaissent sur les autorisations signées, au nom de ${EDITOR.name}.`}>
          Ma banque
        </CardTitle>
        <p className="mb-4">
          <Badge tone={v ? "success" : "warning"}>{v ? "Abonnements ouverts" : "Abonnements fermés"}</Badge>
        </p>
        <ActionForm
          action={saveSettingsAction}
          submit={v ? "Enregistrer" : "Enregistrer et ouvrir les abonnements"}
          className="space-y-4"
        >
          <div>
            <Label htmlFor="ics">Identifiant créancier SEPA (ICS)</Label>
            <Input
              id="ics"
              name="creditorId"
              required
              defaultValue={v?.creditorId ?? ""}
              placeholder="FR00 ZZZ 000000"
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              maxLength={20}
            />
            <Help>13 caractères, donnés par votre banque avec le contrat « émission de prélèvements ».</Help>
          </div>
          <div>
            <Label htmlFor="iban-ajm">IBAN qui reçoit l&apos;argent</Label>
            <Input
              id="iban-ajm"
              name="iban"
              required={!v}
              placeholder={v ? `Laisser vide pour garder ···· ${v.ibanLast4}` : "FR76"}
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              maxLength={42}
            />
            <Help>Il est montré aux membres seulement quand ils doivent payer par virement.</Help>
          </div>
          <div>
            <Label htmlFor="version">Version du fichier demandée par la banque</Label>
            <Select id="version" name="fileVersion" defaultValue={v?.fileVersion ?? "08"}>
              <option value="08">pain.008.001.08 (la plus récente)</option>
              <option value="02">pain.008.001.02 (ancienne)</option>
            </Select>
            <Help>Si la banque refuse le fichier, essayez l&apos;autre version.</Help>
          </div>
          <div>
            <Label htmlFor="pennylane">Clé Pennylane (facultatif)</Label>
            <Input
              id="pennylane"
              name="pennylaneToken"
              type="password"
              autoComplete="off"
              placeholder={v?.pennylane ? "Laisser vide pour la garder" : ""}
            />
            <Help>
              Pour envoyer chaque facture au format électronique. Droits à cocher dans Pennylane : clients, factures
              clients et fichiers, en écriture. La clé est essayée tout de suite. Sans clé, le membre reçoit sa facture
              PDF.
            </Help>
            {v?.pennylane && (
              <label className="mt-2 flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" name="removePennylane" value="1" />
                Retirer la clé enregistrée
              </label>
            )}
          </div>
          <AdminCodeField id="code-reglages" />
        </ActionForm>
      </Card>
      <Card>
        <CardTitle>Chaque mois</CardTitle>
        <ol className="list-decimal space-y-3 pl-5 text-sm">
          <li>Le 10, ALTAIR crée et envoie les factures du mois suivant. Vous recevez un e-mail.</li>
          <li>Entre le 10 et le 13, créez le fichier dans Prélèvements et déposez-le sur le site de votre banque.</li>
          <li>Le 15, la banque prélève. Deux jours après, signalez les refus et confirmez le reste.</li>
          <li>
            Un membre qui n&apos;a pas payé est fermé au début du mois. Son virement reçu, enregistrez-le : tout rouvre.
          </li>
        </ol>
      </Card>
    </div>
  );
}

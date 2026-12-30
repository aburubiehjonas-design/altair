/** Prélèvements laboratoire : le contrat. */
import { deNom } from "@/lib/format/lieu";
import { OpenedSince } from "@/components/ui/opened-since";
import { PhoneFileInput } from "@/components/team/phone-file-input";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, Input, Label } from "@/components/ui/primitives";
import { saveLabContractAction } from "./actions";
import { LabDocs } from "./lab-docs";
import { formatPhone } from "@/lib/contact";
import { pluriel } from "@/lib/format/pluriel";
import { area, fr, type Contrat, type Suivi } from "./commun";

/** Contrat en cours, changement de laboratoire et anciens contrats. */
export function ContratDuLaboratoire({
  o,
  c,
  establishmentId,
  canManage,
}: {
  o: Suivi;
  c: Contrat;
  establishmentId: string;
  canManage: boolean;
}) {
  return (
    <Card id="contrat" className="scroll-mt-20">
      <CardTitle>Contrat du laboratoire</CardTitle>
      {c && (
        <ul className="mb-3 space-y-1 text-sm">
          <li className="font-semibold">{c.providerName}</li>
          <li className="text-muted">
            {c.visitsPerYear ? `${pluriel(c.visitsPerYear, "passage")} par an` : "Fréquence : Donnée manquante"}
            {c.startsOn ? ` · du ${fr(c.startsOn)}` : ""}
            {c.endsOn ? ` au ${fr(c.endsOn)}` : ""}
          </li>
          {(c.contactPhone || c.contactEmail) && (
            <li className="text-muted">{[formatPhone(c.contactPhone), c.contactEmail].filter(Boolean).join(" · ")}</li>
          )}
          <li className="pt-1">
            <span className="text-meta font-medium text-fg">Contrat signé</span>
            {!c.documents.length && !canManage ? (
              <span className="text-muted"> : Donnée manquante</span>
            ) : (
              <LabDocs
                kind="contrat"
                targetId={c.id}
                docs={c.documents}
                canEdit={canManage}
                addLabel={c.documents.length ? "Ajouter" : "Déposer le contrat"}
              />
            )}
          </li>
        </ul>
      )}
      {canManage ? (
        <details open={!c}>
          <summary className="cursor-pointer text-meta font-medium text-muted hover:text-fg">
            {c ? "Modifier le contrat" : "Ajouter le contrat"}
          </summary>
          <LabContractForm key={c?.id ?? "nouveau"} establishmentId={establishmentId} c={c} p="lc" />
        </details>
      ) : (
        !c && <p className="text-sm text-muted">Donnée manquante.</p>
      )}
      {/* C01-158 : corriger le nom du contrat en cours changeait aussi le laboratoire écrit sur tous les anciens passages. */}
      {canManage && c && (
        <details className="mt-2" data-nouveau-contrat>
          <summary className="cursor-pointer text-meta font-medium text-muted hover:text-fg">
            Changer de laboratoire
          </summary>
          <p className="mt-2 text-xs text-muted">
            Les passages déjà notés gardent le nom {deNom(c.providerName)}. Son contrat reste consultable ci-dessous.
          </p>
          <LabContractForm establishmentId={establishmentId} c={null} p="lc-n" />
        </details>
      )}
      {o.formerContracts.length > 0 && (
        <details className="mt-2" data-anciens-contrats>
          <summary className="cursor-pointer text-meta font-medium text-muted hover:text-fg">
            {pluriel(o.formerContracts.length, "ancien contrat", "anciens contrats")}
          </summary>
          <ul className="mt-2 space-y-2 text-sm">
            {o.formerContracts.map((x) => (
              <li key={x.id}>
                <span className="font-semibold text-fg">{x.providerName}</span>
                <span className="text-muted">
                  {x.startsOn ? ` · du ${fr(x.startsOn)}` : ""}
                  {x.endsOn ? ` au ${fr(x.endsOn)}` : ""} · remplacé le {fr(todayParis(x.archivedAt!))}
                </span>
                {x.documents.length > 0 && (
                  <LabDocs kind="contrat" targetId={x.id} docs={x.documents} canEdit={false} addLabel="Ajouter" />
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}

/** Contrat en cours à modifier (`c`), ou contrat d'un nouveau laboratoire (null) : l'ancien est alors gardé. */
function LabContractForm({
  establishmentId,
  c,
  p,
}: {
  establishmentId: string;
  c: Contrat;
  /** Préfixe des champs : deux formulaires peuvent être sur la page. */
  p: string;
}) {
  return (
    <ActionForm
      action={saveLabContractAction}
      uneFois
      hidden={{ establishmentId, id: c?.id ?? "" }}
      submit="Enregistrer le contrat"
      className="mt-2"
      reset={!c}
    >
      <OpenedSince />
      <div>
        <Label htmlFor={`${p}-name`} required>
          Laboratoire
        </Label>
        <Input id={`${p}-name`} name="providerName" required maxLength={160} defaultValue={c?.providerName ?? ""} />
      </div>
      <div className="grid grid-cols-1 min-[480px]:grid-cols-2 gap-2">
        <div>
          <Label htmlFor={`${p}-tel`}>Téléphone</Label>
          <Input
            id={`${p}-tel`}
            name="contactPhone"
            type="tel"
            autoComplete="off"
            maxLength={40}
            defaultValue={formatPhone(c?.contactPhone)}
          />
        </div>
        <div>
          <Label htmlFor={`${p}-mail`}>E-mail</Label>
          <Input
            id={`${p}-mail`}
            name="contactEmail"
            autoComplete="off"
            type="email"
            maxLength={160}
            defaultValue={c?.contactEmail ?? ""}
          />
        </div>
        <div>
          <Label htmlFor={`${p}-from`}>Début</Label>
          <Input id={`${p}-from`} name="startsOn" type="date" defaultValue={c?.startsOn ?? ""} />
        </div>
        <div>
          <Label htmlFor={`${p}-to`}>Fin</Label>
          <Input id={`${p}-to`} name="endsOn" type="date" defaultValue={c?.endsOn ?? ""} />
        </div>
      </div>
      <div>
        <Label htmlFor={`${p}-n`}>Passages par an</Label>
        <Input
          id={`${p}-n`}
          name="visitsPerYear"
          type="number"
          min={1}
          max={52}
          defaultValue={c?.visitsPerYear ?? ""}
        />
      </div>
      {!c && (
        <div>
          <Label htmlFor={`${p}-doc`}>Contrat (photo ou PDF)</Label>
          <PhoneFileInput
            id={`${p}-doc`}
            name="doc"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            multiple
            required={false}
            hint="Facultatif, 5 Mo en tout"
          />
        </div>
      )}
      <div>
        <Label htmlFor={`${p}-notes`}>Notes</Label>
        <textarea
          id={`${p}-notes`}
          name="notes"
          maxLength={1000}
          rows={2}
          className={area}
          defaultValue={c?.notes ?? ""}
        />
      </div>
    </ActionForm>
  );
}

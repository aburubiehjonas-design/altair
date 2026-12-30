/** Nuisibles : contrat du prestataire, anciens contrats et formulaire. */
import { deNom } from "@/lib/format/lieu";
import { OpenedSince } from "@/components/ui/opened-since";
import { PhoneFileInput } from "@/components/team/phone-file-input";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, Input, Label } from "@/components/ui/primitives";
import { saveContractAction } from "./actions";
import { PestDocs } from "./pest-docs";
import { formatPhone } from "@/lib/contact";
import { pluriel } from "@/lib/format/pluriel";
import { area, fr, type Contrat, type Suivi } from "./commun";

/** Contrat en cours, changement de prestataire et contrats remplacés. */
export function CarteContrat({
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
      <CardTitle>Contrat du prestataire</CardTitle>
      {c && <ResumeContrat c={c} canManage={canManage} />}
      {canManage ? (
        <details open={!c}>
          <summary className="cursor-pointer text-meta font-medium text-muted hover:text-fg">
            {c ? "Modifier le contrat" : "Ajouter le contrat"}
          </summary>
          <ContractForm key={c?.id ?? "nouveau"} establishmentId={establishmentId} c={c} p="pc" />
        </details>
      ) : (
        !c && <p className="text-sm text-muted">Donnée manquante.</p>
      )}
      {/* C01-158 : corriger le nom du contrat en cours changeait aussi le prestataire écrit sur tous les anciens passages. */}
      {canManage && c && (
        <details className="mt-2" data-nouveau-contrat>
          <summary className="cursor-pointer text-meta font-medium text-muted hover:text-fg">
            Changer de prestataire
          </summary>
          <p className="mt-2 text-xs text-muted">
            Les passages déjà notés gardent le nom {deNom(c.providerName)}. Son contrat reste consultable ci-dessous.
          </p>
          <ContractForm establishmentId={establishmentId} c={null} p="pc-n" />
        </details>
      )}
      {o.formerContracts.length > 0 && <AnciensContrats contrats={o.formerContracts} />}
      <p className="mt-3 text-xs leading-relaxed text-muted">
        Le n° Certibiocide figure sur le certificat du technicien ou de l&apos;entreprise&nbsp;: demandez-le au
        prestataire. La fréquence des passages est celle du contrat, à valider avec votre plan de maîtrise sanitaire.
      </p>
    </Card>
  );
}

/** Prestataire, fréquence, contact, plan des pièges et contrat signé. */
function ResumeContrat({ c, canManage }: { c: NonNullable<Contrat>; canManage: boolean }) {
  return (
    <ul className="mb-3 space-y-1 text-sm">
      <li>
        <span className="font-semibold">{c.providerName}</span>
        {c.certibiocideNumber ? ` · Certibiocide n° ${c.certibiocideNumber}` : " · n° Certibiocide : Donnée manquante"}
      </li>
      <li className="text-muted">
        {c.visitsPerYear ? `${pluriel(c.visitsPerYear, "passage")} par an` : "Fréquence : Donnée manquante"}
        {c.startsOn ? ` · du ${fr(c.startsOn)}` : ""}
        {c.endsOn ? ` au ${fr(c.endsOn)}` : ""}
      </li>
      {(c.contactPhone || c.contactEmail) && (
        <li className="text-muted">{[formatPhone(c.contactPhone), c.contactEmail].filter(Boolean).join(" · ")}</li>
      )}
      <li>
        {c.hasPlan ? (
          <a
            href={`/haccp/nuisibles/plan/${c.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-accent hover:underline"
          >
            Voir le plan des pièges
          </a>
        ) : (
          <span className="text-muted">Plan des pièges&nbsp;: Donnée manquante</span>
        )}
      </li>
      <li className="pt-1">
        <span className="text-meta font-medium text-fg">Contrat signé</span>
        {!c.documents.length && !canManage ? (
          <span className="text-muted"> : Donnée manquante</span>
        ) : (
          <PestDocs
            kind="contrat"
            targetId={c.id}
            docs={c.documents}
            canEdit={canManage}
            addLabel={c.documents.length ? "Ajouter" : "Déposer le contrat"}
          />
        )}
      </li>
    </ul>
  );
}

/** Contrats remplacés, toujours consultables. */
function AnciensContrats({ contrats }: { contrats: Suivi["formerContracts"] }) {
  return (
    <details className="mt-2" data-anciens-contrats>
      <summary className="cursor-pointer text-meta font-medium text-muted hover:text-fg">
        {pluriel(contrats.length, "ancien contrat", "anciens contrats")}
      </summary>
      <ul className="mt-2 space-y-2 text-sm">
        {contrats.map((x) => (
          <li key={x.id}>
            <span className="font-semibold text-fg">{x.providerName}</span>
            <span className="text-muted">
              {x.startsOn ? ` · du ${fr(x.startsOn)}` : ""}
              {x.endsOn ? ` au ${fr(x.endsOn)}` : ""} · remplacé le {fr(todayParis(x.archivedAt!))}
            </span>
            {x.hasPlan && (
              <a
                href={`/haccp/nuisibles/plan/${x.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="block font-medium text-accent hover:underline"
              >
                Voir le plan des pièges
              </a>
            )}
            {x.documents.length > 0 && (
              <PestDocs kind="contrat" targetId={x.id} docs={x.documents} canEdit={false} addLabel="Ajouter" />
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Contrat en cours à modifier (`c`), ou contrat d'un nouveau prestataire (null) : l'ancien est alors gardé. */
function ContractForm({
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
      action={saveContractAction}
      uneFois
      hidden={{ establishmentId, id: c?.id ?? "" }}
      submit="Enregistrer le contrat"
      className="mt-2"
      reset={!c}
    >
      <OpenedSince />
      <div>
        <Label htmlFor={`${p}-name`} required>
          Prestataire
        </Label>
        <Input id={`${p}-name`} name="providerName" required maxLength={160} defaultValue={c?.providerName ?? ""} />
      </div>
      <div>
        <Label
          htmlFor={`${p}-cert`}
          aide="Le numéro du certificat obligatoire pour utiliser les produits contre les rongeurs et les insectes. Demandez-le à votre prestataire."
        >
          N° Certibiocide
        </Label>
        <Input id={`${p}-cert`} name="certibiocideNumber" maxLength={60} defaultValue={c?.certibiocideNumber ?? ""} />
      </div>
      <div className="grid grid-cols-2 gap-2">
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
        <Label htmlFor={`${p}-plan`}>Plan des pièges (photo ou PDF, 5&nbsp;Mo)</Label>
        <PhoneFileInput
          id={`${p}-plan`}
          name="trapPlan"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          required={false}
          hint="Facultatif, 5 Mo"
        />
      </div>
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

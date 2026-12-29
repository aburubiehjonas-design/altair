"use client";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import { useActionState, useState } from "react";
import Link from "next/link";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import {
  createCompanyAction,
  createEstablishmentAction,
  createHoldingAction,
  deleteHoldingAction,
  saveCompanyFiscalAction,
  updateCompanyAction,
  updateEstablishmentAction,
  type AdminState,
} from "./actions";
import { SiretAutofill } from "@/components/structure/siret-autofill";
import { AddressField } from "@/app/(app)/equipe/address-field";
import { lookupStructureAddressAction } from "./siret-actions";
import { ESTABLISHMENT_KINDS, ESTABLISHMENT_KIND_LABEL } from "@/lib/compliance/rules";
import { AVIS_HORS_HCR, IDCC_DISCLAIMER, IDCC_OPTIONS, horsHcr } from "@/lib/structure/identifiers";
import { apeExample, commonApe } from "@/lib/structure/naf";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { formatPhone } from "@/lib/contact";
import { confirmSubmit } from "@/components/ui/confirm-dialog";

const init: AdminState = { status: "idle", message: null };
function Result({ s }: { s: AdminState }) {
  return (
    <div aria-live="polite">
      {s.message && (
        <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message}>
          {s.suite && (
            <Link href={s.suite.href} className="inline-flex min-h-11 items-center font-semibold text-accent underline">
              {s.suite.label}
            </Link>
          )}
        </Alert>
      )}
    </div>
  );
}

type CompanyValues = {
  legalName?: string;
  legalForm?: string | null;
  siren?: string | null;
  vatNumber?: string | null;
  representativeName?: string | null;
  representativeTitle?: string | null;
  registeredAddress?: string | null;
  isHolding?: boolean;
};

/** Fiche société : un SIRET (ou SIREN) tapé remplit raison sociale, forme, SIREN, TVA, représentant et siège (v0.282). */
function CompanyFields({ prefix, values = {} }: { prefix: string; values?: CompanyValues }) {
  return (
    <>
      <div className="rounded-xl border border-accent/25 bg-accent-soft/30 p-3">
        <Label htmlFor={`${prefix}-lookup`}>SIRET ou SIREN</Label>
        <Input
          id={`${prefix}-lookup`}
          inputMode="numeric"
          autoComplete="off"
          placeholder="Ex. 552 032 534 00646"
          data-siret-lookup
        />
        <SiretAutofill
          inputId={`${prefix}-lookup`}
          allowSiren
          fill={{
            legalName: `${prefix}-name`,
            legalForm: `${prefix}-form`,
            siren: `${prefix}-siren`,
            vatNumber: `${prefix}-vat`,
            representativeName: `${prefix}-rep`,
            representativeTitle: `${prefix}-rep-title`,
            registeredAddress: `${prefix}-seat`,
          }}
        />
      </div>
      <div>
        <Label htmlFor={`${prefix}-name`} required>
          Raison sociale
        </Label>
        <Input id={`${prefix}-name`} name="legalName" required defaultValue={values.legalName ?? ""} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor={`${prefix}-form`}>Forme juridique</Label>
          <Input
            id={`${prefix}-form`}
            name="legalForm"
            placeholder="SAS, SARL…"
            defaultValue={values.legalForm ?? ""}
          />
        </div>
        <div>
          <Label htmlFor={`${prefix}-siren`}>SIREN</Label>
          <Input
            id={`${prefix}-siren`}
            name="siren"
            inputMode="numeric"
            placeholder="9 chiffres"
            defaultValue={values.siren ?? ""}
          />
        </div>
      </div>
      <div>
        <Label
          htmlFor={`${prefix}-vat`}
          aide="Le numéro de TVA de la société : FR, deux chiffres, puis le SIREN. Il est sur vos factures. Vide si vous ne le connaissez pas."
        >
          TVA intracommunautaire
        </Label>
        <Input
          id={`${prefix}-vat`}
          name="vatNumber"
          placeholder="Ex. FR12345678901"
          defaultValue={values.vatNumber ?? ""}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor={`${prefix}-rep`} aide="La personne qui signe au nom de la société. Son nom est sur le Kbis.">
            Représentant légal
          </Label>
          <Input
            id={`${prefix}-rep`}
            name="representativeName"
            placeholder="Prénom NOM"
            defaultValue={values.representativeName ?? ""}
          />
        </div>
        <div>
          <Label
            htmlFor={`${prefix}-rep-title`}
            aide="La fonction du représentant dans la société, écrite sur le Kbis : gérant, président…"
          >
            Fonction
          </Label>
          <Input
            id={`${prefix}-rep-title`}
            name="representativeTitle"
            placeholder="Gérant, Président…"
            defaultValue={values.representativeTitle ?? ""}
          />
        </div>
      </div>
      <div>
        <Label htmlFor={`${prefix}-seat`}>Siège social</Label>
        <AddressField
          id={`${prefix}-seat`}
          name="registeredAddress"
          kind="address"
          oneLine
          defaultValue={values.registeredAddress ?? ""}
          placeholder="Numéro et rue, puis choisissez"
          lookup={lookupStructureAddressAction}
        />
      </div>
    </>
  );
}

function HoldingFlag({ checked = false }: { checked?: boolean }) {
  return (
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <input type="checkbox" name="isHolding" defaultChecked={checked} className="h-4 w-4 shrink-0" /> Société holding
    </label>
  );
}

export function CompanyForm() {
  const [s, a, p] = useActionState(sansCoupure(createCompanyAction, { uneFois: true }), init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4">
      <CompanyFields prefix="c" />
      <HoldingFlag />
      <Button type="submit" size="sm" className="h-10! px-4! text-sm! max-sm:w-full" disabled={p}>
        Créer la société
      </Button>
      <Result s={s} />
    </form>
  );
}

/** Modifier une société existante (v0.282), dépliée sous sa ligne dans « Sociétés et participations ». */
export function CompanyEditForm({ company }: { company: CompanyValues & { id: string } }) {
  const [s, a, p] = useActionState(sansCoupure(updateCompanyAction), init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4" data-company-edit>
      <input type="hidden" name="companyId" value={company.id} />
      <input
        type="hidden"
        name={CHAMPS_LUS}
        value={champsLus({
          legalName: company.legalName,
          legalForm: company.legalForm,
          siren: company.siren,
          vatNumber: company.vatNumber,
          representativeName: company.representativeName,
          representativeTitle: company.representativeTitle,
          registeredAddress: company.registeredAddress,
          isHolding: company.isHolding ? "on" : "",
        })}
      />
      <CompanyFields prefix={`ce-${company.id.slice(0, 8)}`} values={company} />
      <input type="hidden" name="holdingField" value="1" />
      <HoldingFlag checked={company.isHolding} />
      <Button type="submit" size="sm" className="h-10! px-4! text-sm! max-sm:w-full" disabled={p}>
        {p ? "Enregistrement…" : "Enregistrer la société"}
      </Button>
      <Result s={s} />
    </form>
  );
}

const MOIS = [
  "Janvier",
  "Février",
  "Mars",
  "Avril",
  "Mai",
  "Juin",
  "Juillet",
  "Août",
  "Septembre",
  "Octobre",
  "Novembre",
  "Décembre",
];

/** Exercice et impôt de la société (C07-053) : ce réglage n'avait plus d'écran depuis le retrait de Conformité (v0.747). */
export function CompanyFiscalForm({
  companyId,
  settings,
}: {
  companyId: string;
  settings: { fiscalYearEndMonth: number | null; corporateTax: boolean | null; dsnDay: 5 | 15 | null } | null;
}) {
  const [s, a, p] = useActionState(sansCoupure(saveCompanyFiscalAction), init);
  const aSubmit = useKeptSubmit(s, a);
  const id = `cf-${companyId.slice(0, 8)}`;
  const v = {
    fiscalYearEndMonth: settings?.fiscalYearEndMonth ? String(settings.fiscalYearEndMonth) : "",
    corporateTax: settings?.corporateTax === true ? "oui" : settings?.corporateTax === false ? "non" : "",
    dsnDay: settings?.dsnDay ? String(settings.dsnDay) : "",
  };
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4" data-company-fiscal>
      <input type="hidden" name="companyId" value={companyId} />
      <input type="hidden" name={CHAMPS_LUS} value={champsLus(v)} />
      <h3 className="text-body font-semibold text-fg">Exercice et impôt</h3>
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <Label htmlFor={`${id}-fin`}>Fin de l&apos;exercice</Label>
          <Select id={`${id}-fin`} name="fiscalYearEndMonth" defaultValue={v.fiscalYearEndMonth}>
            <option value="">Non renseignée</option>
            {MOIS.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label
            htmlFor={`${id}-is`}
            aide="Oui si la société paie elle-même l'impôt sur son bénéfice. Non si ce sont les associés qui le paient. Votre comptable le sait."
          >
            Impôt sur les sociétés
          </Label>
          <Select id={`${id}-is`} name="corporateTax" defaultValue={v.corporateTax}>
            <option value="">Non renseigné</option>
            <option value="oui">Oui</option>
            <option value="non">Non (impôt des associés)</option>
          </Select>
        </div>
        <div>
          <Label
            htmlFor={`${id}-dsn`}
            aide="La déclaration mensuelle des salaires à l'URSSAF : le 5 à partir de 50 salariés, le 15 en dessous. En cas de doute, demandez à votre comptable."
          >
            Date de la DSN
          </Label>
          <Select id={`${id}-dsn`} name="dsnDay" defaultValue={v.dsnDay}>
            <option value="">Selon l&apos;effectif</option>
            <option value="5">Le 5 du mois</option>
            <option value="15">Le 15 du mois</option>
          </Select>
        </div>
      </div>
      <p className="text-meta text-muted">Sert au bénéfice, au pré-bilan et aux dates à payer.</p>
      <Button type="submit" size="sm" className="h-10! px-4! text-sm! max-sm:w-full" disabled={p}>
        {p ? "Enregistrement…" : "Enregistrer l'exercice"}
      </Button>
      <Result s={s} />
    </form>
  );
}

export function EstablishmentForm({
  companies,
  billed = false,
}: {
  companies: { id: string; legalName: string }[];
  /** Compte abonné : le restaurant ajouté aura besoin de son abonnement, on le dit avant. */
  billed?: boolean;
}) {
  const [s, a, p] = useActionState(sansCoupure(createEstablishmentAction, { uneFois: true }), init);
  const aSubmit = useKeptSubmit(s, a);
  if (!companies.length) return <p className="text-sm text-muted">Créez d&apos;abord une société.</p>;
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4">
      {billed && (
        <p className="text-meta text-muted" data-etablissement-facture>
          Ce restaurant aura besoin de son propre abonnement : vous aurez au moins 14 jours pour le signer dans
          Abonnement.
        </p>
      )}
      <div>
        <Label htmlFor="e-co" required>
          Société exploitante
        </Label>
        <Select id="e-co" name="companyId">
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.legalName}
            </option>
          ))}
        </Select>
      </div>
      <IdentityFields prefix="e" />
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="e-name" required>
            Nom
          </Label>
          <Input id="e-name" name="name" required />
        </div>
        <div>
          <Label htmlFor="e-kind">Type</Label>
          <Select id="e-kind" name="kind">
            {ESTABLISHMENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {ESTABLISHMENT_KIND_LABEL[k]}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <div>
        <Label htmlFor="e-addr">Adresse</Label>
        <AddressField
          id="e-addr"
          name="addressLine"
          kind="address"
          defaultValue=""
          fill={{ postalCode: "e-cp", city: "e-city" }}
          placeholder="Numéro et rue, puis choisissez"
          lookup={lookupStructureAddressAction}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="e-cp">Code postal</Label>
          <Input id="e-cp" name="postalCode" inputMode="numeric" autoComplete="off" />
        </div>
        <div>
          <Label htmlFor="e-city">Ville</Label>
          <Input id="e-city" name="city" />
        </div>
      </div>
      <Button type="submit" size="sm" className="h-10! px-4! text-sm! max-sm:w-full" disabled={p}>
        Créer l&apos;établissement
      </Button>
      <Result s={s} />
    </form>
  );
}

export function HoldingForm({ companies }: { companies: { id: string; legalName: string }[] }) {
  const [s, a, p] = useActionState(sansCoupure(createHoldingAction, { uneFois: true }), init);
  const aSubmit = useKeptSubmit(s, a);
  if (companies.length < 2) return <p className="text-sm text-muted">Au moins deux sociétés sont nécessaires.</p>;
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="h-p" required>
            Société détentrice
          </Label>
          <Select id="h-p" name="parentCompanyId">
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.legalName}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="h-c" required>
            Société détenue
          </Label>
          <Select id="h-c" name="childCompanyId" defaultValue={companies[1]?.id}>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.legalName}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <div>
        <Label htmlFor="h-pct" required>
          Pourcentage de détention
        </Label>
        <Input id="h-pct" name="ownershipPct" inputMode="decimal" placeholder="Ex. 51" />
      </div>
      <Button type="submit" size="sm" className="h-10! px-4! text-sm! max-sm:w-full" disabled={p}>
        Enregistrer la participation
      </Button>
      <Result s={s} />
    </form>
  );
}

/** « Retirer » une participation : confirmation simple (aucune donnée métier ne dépend d'une participation). */
export function DeleteHoldingButton({ id, label }: { id: string; label: string }) {
  const [s, a, p] = useActionState(sansCoupure(deleteHoldingAction), init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form
      action={a}
      className="inline"
      data-delete-holding={label}
      onSubmit={(e) => confirmSubmit(e, `Retirer la participation : ${label} ?`, aSubmit)}
    >
      <input type="hidden" name="holdingId" value={id} />
      <button
        type="submit"
        disabled={p}
        className="ml-1.5 inline-flex h-6 items-center rounded-md px-2 text-xs font-semibold text-danger hover:bg-danger/8 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {p ? "Retrait…" : "Retirer"}
      </button>
      {s.status === "error" && <Result s={s} />}
    </form>
  );
}

type Identity = { siret?: string | null; apeCode?: string | null; idcc?: string | null };

/** Choix de la liste pour une convention enregistrée : son code, « autre » hors de la liste, vide si non renseignée. */
const idccChoice = (idcc: string | null | undefined): string =>
  !idcc ? "" : IDCC_OPTIONS.some((o) => o.code === idcc) ? idcc : "autre";

/** SIRET, code APE et convention collective (IDCC) : saisis à la création comme à la modification. */
export function IdentityFields({ prefix, values = {} }: { prefix: string; values?: Identity }) {
  const [choice, setChoice] = useState(idccChoice(values.idcc));
  const [other, setOther] = useState(idccChoice(values.idcc) === "autre" ? (values.idcc ?? "") : "");
  return (
    <fieldset className="space-y-3" data-identity-fields>
      <legend className="sr-only">Identité de l&apos;établissement</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${prefix}-siret`}>SIRET</Label>
          <Input
            id={`${prefix}-siret`}
            name="siret"
            inputMode="numeric"
            placeholder="14 chiffres"
            defaultValue={values.siret ?? ""}
          />
          <SiretAutofill
            inputId={`${prefix}-siret`}
            onlyIfEmpty={["tradeName"]}
            fill={{
              tradeName: `${prefix}-name`,
              addressLine: `${prefix}-addr`,
              postalCode: `${prefix}-cp`,
              city: `${prefix}-city`,
              apeCode: `${prefix}-ape`,
            }}
            onFacts={(f) => {
              if (!f.idcc) return [];
              const k = IDCC_OPTIONS.some((o) => o.code === f.idcc);
              setChoice(k ? f.idcc : "autre");
              if (!k) setOther(f.idcc);
              return ["convention collective"];
            }}
          />
        </div>
        <div>
          <Label
            htmlFor={`${prefix}-ape`}
            aide="L'activité déclarée du restaurant. Il est sur l'avis de situation INSEE et sur les bulletins de paie."
          >
            Code APE
          </Label>
          <Input
            id={`${prefix}-ape`}
            name="apeCode"
            placeholder={`Ex. ${apeExample()}`}
            list={`${prefix}-ape-list`}
            defaultValue={values.apeCode ?? ""}
          />
          <datalist id={`${prefix}-ape-list`}>
            {commonApe().map((a) => (
              <option key={a.code} value={a.code}>
                {a.label}
              </option>
            ))}
          </datalist>
          <p className="mt-1 text-xs text-muted">
            4 chiffres et une lettre (ex. {apeExample()}, restauration traditionnelle).
          </p>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className={choice === "autre" ? undefined : "sm:col-span-2"}>
          <Label htmlFor={`${prefix}-idcc`}>Convention collective</Label>
          <Select id={`${prefix}-idcc`} name="idccChoice" value={choice} onChange={(ev) => setChoice(ev.target.value)}>
            <option value="">Non renseignée</option>
            {IDCC_OPTIONS.map((o) => (
              <option key={o.code} value={o.code}>
                {o.label} (IDCC {o.code})
              </option>
            ))}
            <option value="autre">Autre (numéro IDCC)</option>
          </Select>
        </div>
        {choice === "autre" && (
          <div>
            <Label htmlFor={`${prefix}-idcc-other`} required>
              Numéro IDCC
            </Label>
            <Input
              id={`${prefix}-idcc-other`}
              name="idccOther"
              inputMode="numeric"
              maxLength={4}
              placeholder="4 chiffres"
              value={other}
              onChange={(ev) => setOther(ev.target.value)}
            />
          </div>
        )}
      </div>
      {horsHcr(choice === "autre" ? other : choice) && (
        <p role="status" className="text-xs font-medium text-wait-deep" data-hors-hcr>
          {AVIS_HORS_HCR}
        </p>
      )}
      <p className="text-xs text-muted">{IDCC_DISCLAIMER}</p>
    </fieldset>
  );
}

type EstablishmentValues = Identity & {
  id: string;
  name: string;
  kind: string;
  addressLine: string | null;
  postalCode: string | null;
  city: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
};

export function EstablishmentEditForm({ establishment: e }: { establishment: EstablishmentValues }) {
  const [s, a, p] = useActionState(sansCoupure(updateEstablishmentAction), init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4" data-establishment-edit>
      <input type="hidden" name="establishmentId" value={e.id} />
      <input
        type="hidden"
        name={CHAMPS_LUS}
        value={champsLus({
          name: e.name,
          kind: e.kind,
          addressLine: e.addressLine,
          postalCode: e.postalCode,
          city: e.city,
          contactEmail: e.contactEmail,
          contactPhone: formatPhone(e.contactPhone),
          siret: e.siret,
          apeCode: e.apeCode,
          idccChoice: idccChoice(e.idcc),
          idccOther: idccChoice(e.idcc) === "autre" ? e.idcc : "",
        })}
      />
      {/* Le SIRET remplit le reste : il passe en premier, comme à la création (C07-153). */}
      <IdentityFields key={e.idcc ?? ""} prefix="ee" values={e} />
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="ee-name" required>
            Nom
          </Label>
          <Input id="ee-name" name="name" required defaultValue={e.name} />
        </div>
        <div>
          <Label htmlFor="ee-kind">Type</Label>
          <Select id="ee-kind" name="kind" defaultValue={e.kind}>
            {ESTABLISHMENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {ESTABLISHMENT_KIND_LABEL[k]}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <div>
        <Label htmlFor="ee-addr">Adresse</Label>
        <AddressField
          id="ee-addr"
          name="addressLine"
          kind="address"
          defaultValue={e.addressLine ?? ""}
          fill={{ postalCode: "ee-cp", city: "ee-city" }}
          placeholder="Numéro et rue, puis choisissez"
          lookup={lookupStructureAddressAction}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="ee-cp">Code postal</Label>
          <Input
            id="ee-cp"
            name="postalCode"
            inputMode="numeric"
            autoComplete="off"
            defaultValue={e.postalCode ?? ""}
          />
        </div>
        <div>
          <Label htmlFor="ee-city">Ville</Label>
          <Input id="ee-city" name="city" defaultValue={e.city ?? ""} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="ee-mail">E-mail</Label>
          <Input id="ee-mail" name="contactEmail" type="email" maxLength={200} defaultValue={e.contactEmail ?? ""} />
        </div>
        <div>
          <Label htmlFor="ee-tel">Téléphone</Label>
          <Input id="ee-tel" name="contactPhone" type="tel" maxLength={25} defaultValue={formatPhone(e.contactPhone)} />
        </div>
      </div>
      <Button type="submit" size="sm" className="h-10! px-4! text-sm! max-sm:w-full" disabled={p}>
        {p ? "Enregistrement…" : "Enregistrer"}
      </Button>
      <Result s={s} />
    </form>
  );
}

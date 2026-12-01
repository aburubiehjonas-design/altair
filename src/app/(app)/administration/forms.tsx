"use client";
import { useActionState, useState } from "react";
import { createCompanyAction, createEstablishmentAction, createHoldingAction, deleteHoldingAction, updateEstablishmentAction, type AdminState } from "./actions";
import { COMMON_APE, IDCC_DISCLAIMER, IDCC_OPTIONS } from "@/lib/structure/identifiers";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { useKeptSubmit } from "@/components/ui/kept-submit";

const init: AdminState = { status: "idle", message: null };
function Result({ s }: { s: AdminState }) {
  return <div aria-live="polite">{s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}</div>;
}

export function CompanyForm() {
  const [s, a, p] = useActionState(createCompanyAction, init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4">
      <div><Label htmlFor="c-name" required>Raison sociale</Label><Input id="c-name" name="legalName" required /></div>
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="c-form">Forme juridique</Label><Input id="c-form" name="legalForm" placeholder="SAS, SARL…" /></div>
        <div><Label htmlFor="c-siren">SIREN</Label><Input id="c-siren" name="siren" inputMode="numeric" placeholder="9 chiffres" /></div>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="isHolding" className="h-4 w-4 shrink-0" /> Société holding</label>
      <Button type="submit" size="sm" className="h-10! px-4! text-sm! max-sm:w-full" disabled={p}>Créer la société</Button>
      <Result s={s} />
    </form>
  );
}

export function EstablishmentForm({ companies }: { companies: { id: string; legalName: string }[] }) {
  const [s, a, p] = useActionState(createEstablishmentAction, init);
  const aSubmit = useKeptSubmit(s, a);
  if (!companies.length) return <p className="text-sm text-muted">Créez d&apos;abord une société.</p>;
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4">
      <div><Label htmlFor="e-co" required>Société exploitante</Label><Select id="e-co" name="companyId">{companies.map((c) => <option key={c.id} value={c.id}>{c.legalName}</option>)}</Select></div>
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="e-name" required>Nom</Label><Input id="e-name" name="name" required /></div>
        <div><Label htmlFor="e-kind">Type</Label><Select id="e-kind" name="kind"><option value="restaurant">Restaurant</option><option value="brasserie">Brasserie</option><option value="cafe">Café</option><option value="bar">Bar</option><option value="autre">Autre</option></Select></div>
      </div>
      <div><Label htmlFor="e-addr">Adresse</Label><Input id="e-addr" name="addressLine" /></div>
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="e-cp">Code postal</Label><Input id="e-cp" name="postalCode" /></div>
        <div><Label htmlFor="e-city">Ville</Label><Input id="e-city" name="city" /></div>
      </div>
      <IdentityFields prefix="e" />
      <Button type="submit" size="sm" className="h-10! px-4! text-sm! max-sm:w-full" disabled={p}>Créer l&apos;établissement</Button>
      <Result s={s} />
    </form>
  );
}

export function HoldingForm({ companies }: { companies: { id: string; legalName: string }[] }) {
  const [s, a, p] = useActionState(createHoldingAction, init);
  const aSubmit = useKeptSubmit(s, a);
  if (companies.length < 2) return <p className="text-sm text-muted">Au moins deux sociétés sont nécessaires.</p>;
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div><Label htmlFor="h-p" required>Société détentrice</Label><Select id="h-p" name="parentCompanyId">{companies.map((c) => <option key={c.id} value={c.id}>{c.legalName}</option>)}</Select></div>
        <div><Label htmlFor="h-c" required>Société détenue</Label><Select id="h-c" name="childCompanyId" defaultValue={companies[1]?.id}>{companies.map((c) => <option key={c.id} value={c.id}>{c.legalName}</option>)}</Select></div>
      </div>
      <div><Label htmlFor="h-pct" required>Pourcentage de détention</Label><Input id="h-pct" name="ownershipPct" inputMode="decimal" placeholder="Ex. 51" /></div>
      <Button type="submit" size="sm" className="h-10! px-4! text-sm! max-sm:w-full" disabled={p}>Enregistrer la participation</Button>
      <Result s={s} />
    </form>
  );
}

/** « Retirer » une participation : confirmation simple (aucune donnée métier ne dépend d'une participation). */
export function DeleteHoldingButton({ id, label }: { id: string; label: string }) {
  const [s, a, p] = useActionState(deleteHoldingAction, init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} className="inline" data-delete-holding={label}
      onSubmit={(e) => { if (!window.confirm(`Retirer la participation : ${label} ?`)) { e.preventDefault(); return; } aSubmit(e); }}>
      <input type="hidden" name="holdingId" value={id} />
      <button type="submit" disabled={p} className="ml-1.5 inline-flex h-6 items-center rounded-md px-2 text-xs font-semibold text-danger hover:bg-danger/8 disabled:cursor-not-allowed disabled:opacity-50">{p ? "Retrait…" : "Retirer"}</button>
      {s.status === "error" && <Result s={s} />}
    </form>
  );
}

type Identity = { siret?: string | null; apeCode?: string | null; idcc?: string | null };

/** SIRET, code APE et convention collective (IDCC) : saisis à la création comme à la modification. */
export function IdentityFields({ prefix, values = {} }: { prefix: string; values?: Identity }) {
  const known = IDCC_OPTIONS.some((o) => o.code === values.idcc);
  const [choice, setChoice] = useState(values.idcc ? (known ? values.idcc : "autre") : "");
  return (
    <fieldset className="space-y-3 rounded-xl border border-border bg-surface-2/60 p-4" data-identity-fields>
      <legend className="float-left w-full p-0 text-sm font-semibold text-fg">Identité de l&apos;établissement</legend>
      <div className="clear-both grid gap-3 pt-1 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${prefix}-siret`}>SIRET</Label>
          <Input id={`${prefix}-siret`} name="siret" inputMode="numeric" placeholder="14 chiffres" defaultValue={values.siret ?? ""} />
          <p className="mt-1 text-[11px] text-muted">Clé de contrôle vérifiée. Figure sur l&apos;avis de situation Sirene ou le Kbis.</p>
        </div>
        <div>
          <Label htmlFor={`${prefix}-ape`}>Code APE</Label>
          <Input id={`${prefix}-ape`} name="apeCode" placeholder="Ex. 56.10A" list={`${prefix}-ape-list`} defaultValue={values.apeCode ?? ""} />
          <datalist id={`${prefix}-ape-list`}>{COMMON_APE.map((a) => <option key={a.code} value={a.code}>{a.label}</option>)}</datalist>
          <p className="mt-1 text-[11px] text-muted">Format NN.NNL (ex. 56.10A, restauration traditionnelle).</p>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${prefix}-idcc`}>Convention collective</Label>
          <Select id={`${prefix}-idcc`} name="idccChoice" value={choice} onChange={(ev) => setChoice(ev.target.value)}>
            <option value="">Non renseignée</option>
            {IDCC_OPTIONS.map((o) => <option key={o.code} value={o.code}>{o.label} (IDCC {o.code})</option>)}
            <option value="autre">Autre (numéro IDCC)</option>
          </Select>
        </div>
        {choice === "autre" && (
          <div>
            <Label htmlFor={`${prefix}-idcc-other`} required>Numéro IDCC</Label>
            <Input id={`${prefix}-idcc-other`} name="idccOther" inputMode="numeric" maxLength={4} placeholder="4 chiffres" defaultValue={known ? "" : values.idcc ?? ""} />
          </div>
        )}
      </div>
      <p className="text-[11px] text-muted">{IDCC_DISCLAIMER}</p>
    </fieldset>
  );
}

type EstablishmentValues = Identity & { id: string; name: string; kind: string; addressLine: string | null; postalCode: string | null; city: string | null };

export function EstablishmentEditForm({ establishment: e }: { establishment: EstablishmentValues }) {
  const [s, a, p] = useActionState(updateEstablishmentAction, init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4" data-establishment-edit>
      <input type="hidden" name="establishmentId" value={e.id} />
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="ee-name" required>Nom</Label><Input id="ee-name" name="name" required defaultValue={e.name} /></div>
        <div><Label htmlFor="ee-kind">Type</Label><Select id="ee-kind" name="kind" defaultValue={e.kind}><option value="restaurant">Restaurant</option><option value="brasserie">Brasserie</option><option value="cafe">Café</option><option value="bar">Bar</option><option value="autre">Autre</option></Select></div>
      </div>
      <div><Label htmlFor="ee-addr">Adresse</Label><Input id="ee-addr" name="addressLine" defaultValue={e.addressLine ?? ""} /></div>
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="ee-cp">Code postal</Label><Input id="ee-cp" name="postalCode" defaultValue={e.postalCode ?? ""} /></div>
        <div><Label htmlFor="ee-city">Ville</Label><Input id="ee-city" name="city" defaultValue={e.city ?? ""} /></div>
      </div>
      <IdentityFields prefix="ee" values={e} />
      <Button type="submit" size="sm" className="h-10! px-4! text-sm! max-sm:w-full" disabled={p}>{p ? "Enregistrement…" : "Enregistrer"}</Button>
      <Result s={s} />
    </form>
  );
}

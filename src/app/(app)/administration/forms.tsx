"use client";
import { useActionState } from "react";
import { createCompanyAction, createEstablishmentAction, createHoldingAction, type AdminState } from "./actions";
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
    <form action={a} onSubmit={aSubmit} className="space-y-3">
      <div><Label htmlFor="c-name" required>Raison sociale</Label><Input id="c-name" name="legalName" required /></div>
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="c-form">Forme juridique</Label><Input id="c-form" name="legalForm" placeholder="SAS, SARL…" /></div>
        <div><Label htmlFor="c-siren">SIREN</Label><Input id="c-siren" name="siren" inputMode="numeric" placeholder="9 chiffres" /></div>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="isHolding" className="accent-[var(--accent)]" /> Société holding</label>
      <Button type="submit" size="sm" disabled={p}>Créer la société</Button>
      <Result s={s} />
    </form>
  );
}

export function EstablishmentForm({ companies }: { companies: { id: string; legalName: string }[] }) {
  const [s, a, p] = useActionState(createEstablishmentAction, init);
  const aSubmit = useKeptSubmit(s, a);
  if (!companies.length) return <p className="text-sm text-muted">Créez d&apos;abord une société.</p>;
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-3">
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
      <Button type="submit" size="sm" disabled={p}>Créer l&apos;établissement</Button>
      <Result s={s} />
    </form>
  );
}

export function HoldingForm({ companies }: { companies: { id: string; legalName: string }[] }) {
  const [s, a, p] = useActionState(createHoldingAction, init);
  const aSubmit = useKeptSubmit(s, a);
  if (companies.length < 2) return <p className="text-sm text-muted">Au moins deux sociétés sont nécessaires.</p>;
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="h-p" required>Société détentrice</Label><Select id="h-p" name="parentCompanyId">{companies.map((c) => <option key={c.id} value={c.id}>{c.legalName}</option>)}</Select></div>
        <div><Label htmlFor="h-c" required>Société détenue</Label><Select id="h-c" name="childCompanyId" defaultValue={companies[1]?.id}>{companies.map((c) => <option key={c.id} value={c.id}>{c.legalName}</option>)}</Select></div>
      </div>
      <div><Label htmlFor="h-pct" required>Pourcentage de détention</Label><Input id="h-pct" name="ownershipPct" inputMode="decimal" placeholder="Ex. 51" /></div>
      <Button type="submit" size="sm" disabled={p}>Enregistrer la participation</Button>
      <Result s={s} />
    </form>
  );
}

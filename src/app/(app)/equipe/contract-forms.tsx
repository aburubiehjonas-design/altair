"use client";
import { useActionState } from "react";
import { addContractAction, partTimeTermsAction, archiveEmployeeAction, deleteEmployeeAction, endContractAction, planningHiddenAction, type ActionState } from "./actions";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { ContractFields, type ContractValues } from "./contract-fields";
import { useKeptSubmit } from "@/components/ui/kept-submit";

const init: ActionState = { status: "idle", message: null, fieldErrors: {} };
const Msg = ({ s }: { s: ActionState }) => <div aria-live="polite">{s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}</div>;

export function AddContractForm({ employeeId, amends }: { employeeId: string; amends?: { id: string; values: ContractValues } }) {
  const [s, a, p] = useActionState(addContractAction, init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4">
      <input type="hidden" name="employeeId" value={employeeId} />
      {amends && <input type="hidden" name="amendsId" value={amends.id} />}
      {amends && <p className="text-xs text-muted">L&apos;avenant reprend le contrat en cours : modifiez ce qui change et indiquez sa date d&apos;effet. La version précédente se termine la veille.</p>}
      <ContractFields errors={s.fieldErrors} initial={amends ? { ...amends.values, startDate: "", trialEndDate: "" } : undefined} />
      {amends && (
        <div>
          <Label htmlFor={`retro-${amends.id}`}>Motif, si la date d&apos;effet est passée</Label>
          <Input id={`retro-${amends.id}`} name="retroReason" maxLength={500} placeholder="Ex. revalorisation de la grille négociée en octobre" />
          <p className="mt-1 text-xs text-muted">Un avenant rétroactif recalcule la masse salariale déjà écoulée : le motif est obligatoire et l&apos;effet chiffré est inscrit au journal. Un mois clôturé doit d&apos;abord être rouvert.</p>
        </div>
      )}
      <Button type="submit" size="sm" disabled={p}>{p ? "Enregistrement…" : amends ? "Enregistrer l'avenant" : "Ajouter le contrat"}</Button>
      <Msg s={s} />
    </form>
  );
}

export function EndContractForm({ contractId, reasons, defaultDate }: { contractId: string; reasons: readonly { code: string; label: string }[]; defaultDate?: string }) {
  const [s, a, p] = useActionState(endContractAction, init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-3">
      <input type="hidden" name="contractId" value={contractId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <div><Label htmlFor={`end-${contractId}`} required>Dernier jour travaillé</Label><Input id={`end-${contractId}`} name="endDate" type="date" defaultValue={defaultDate ?? ""} /></div>
        <div><Label htmlFor={`reason-${contractId}`} required>Motif</Label><Select id={`reason-${contractId}`} name="endReason" defaultValue=""><option value="">—</option>{reasons.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}</Select></div>
      </div>
      <Button type="submit" size="sm" variant="secondary" disabled={p}>{p ? "Enregistrement…" : "Enregistrer la fin de contrat"}</Button>
      <Msg s={s} />
    </form>
  );
}

/** Temps partiel déjà embauché : compléter la répartition écrite (et le motif sous 24 h) sans faire d'avenant. */
export function PartTimeTermsForm({ contractId, schedule, derogation, below24 }: { contractId: string; schedule: string | null; derogation: string | null; below24: boolean }) {
  const [s, a, p] = useActionState(partTimeTermsAction, init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-3" data-testid="part-time-terms">
      <input type="hidden" name="contractId" value={contractId} />
      <p className="text-xs text-muted">À reprendre du contrat signé. Une nouvelle répartition décidée ensuite se fait par avenant.</p>
      <div><Label htmlFor={`pts-${contractId}`} required>Répartition des heures entre les jours</Label><Input id={`pts-${contractId}`} name="partTimeSchedule" defaultValue={schedule ?? ""} maxLength={400} placeholder="Ex. lundi 5 h, mardi 5 h, vendredi 5 h, samedi 5 h" /></div>
      {below24 && <div><Label htmlFor={`ptd-${contractId}`} required>Motif de la durée inférieure à 24 h</Label><Input id={`ptd-${contractId}`} name="partTimeDerogation" defaultValue={derogation ?? ""} maxLength={200} placeholder="Ex. demande écrite du salarié (études)" /></div>}
      <Button type="submit" size="sm" variant="secondary" disabled={p}>{p ? "Enregistrement…" : "Enregistrer la répartition"}</Button>
      <Msg s={s} />
    </form>
  );
}

export function ArchiveEmployeeForm({ id, archived }: { id: string; archived: boolean }) {
  const [s, a, p] = useActionState(archiveEmployeeAction, init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="archived" value={archived ? "0" : "1"} />
      <Button type="submit" size="sm" variant="secondary" disabled={p}>{archived ? "Réintégrer dans les effectifs" : "Sortir des effectifs"}</Button>
      <Msg s={s} />
    </form>
  );
}

export function PlanningHiddenForm({ id, hidden }: { id: string; hidden: boolean }) {
  const [s, a, p] = useActionState(planningHiddenAction, init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-2" data-planning-hidden={hidden ? "1" : "0"}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="hidden" value={hidden ? "0" : "1"} />
      <Button type="submit" size="sm" variant="secondary" disabled={p}>{hidden ? "Afficher au planning" : "Masquer du planning"}</Button>
      <Msg s={s} />
    </form>
  );
}

export function DeleteEmployeeForm({ id, name }: { id: string; name: string }) {
  const [s, a, p] = useActionState(deleteEmployeeAction, init);
  return (
    <form action={a} className="space-y-2" data-delete-employee
      onSubmit={(e) => { if (!window.confirm(`Supprimer définitivement la fiche de ${name} ? Ses shifts et absences planifiés seront aussi supprimés.`)) e.preventDefault(); }}>
      <input type="hidden" name="id" value={id} />
      <Button type="submit" size="sm" variant="danger" disabled={p}>{p ? "Suppression…" : "Supprimer la fiche"}</Button>
      <Msg s={s} />
    </form>
  );
}

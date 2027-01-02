"use client";
import { deNom } from "@/lib/format/lieu";
import { useActionState, useState } from "react";
import { OpenedSince } from "@/components/ui/opened-since";
import {
  addContractAction,
  correctContractAction,
  archiveEmployeeAction,
  deleteEmployeeAction,
  endContractAction,
  planningHiddenAction,
  type ActionState,
} from "./actions";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { ContractFields, type ContractValues } from "./contract-fields";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { showToast } from "@/components/ui/toast";
import { confirmSubmit } from "@/components/ui/confirm-dialog";
import { sansCoupure } from "@/lib/web/coupure-reseau";

const init: ActionState = { status: "idle", message: null, fieldErrors: {} };
const Msg = ({ s }: { s: ActionState }) => (
  <div aria-live="polite">
    {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
  </div>
);

export function AddContractForm({
  employeeId,
  amends,
  rouvrir,
}: {
  employeeId: string;
  /** `leavesOn` : départ déjà saisi sur ce contrat, gardé par l'avenant sauf avis contraire. `returnsOn` : retour d'un avenant temporaire en cours. */
  amends?: { id: string; values: ContractValues; leavesOn?: string | null; returnsOn?: string | null };
  /** Réembauche d'une personne qui avait un accès : proposé d'un même geste (tour 232, extras rappelés chaque semaine). */
  rouvrir?: boolean;
}) {
  const [s, a, p] = useActionState(sansCoupure(addContractAction), init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4">
      <input type="hidden" name="employeeId" value={employeeId} />
      {amends && <input type="hidden" name="amendsId" value={amends.id} />}
      {amends && <OpenedSince />}
      {amends && (
        <p className="text-xs text-muted">
          L&apos;avenant reprend le contrat en cours : modifiez ce qui change et indiquez sa date d&apos;effet. La
          version précédente se termine la veille.
        </p>
      )}
      <ContractFields
        errors={s.fieldErrors}
        initial={amends ? { ...amends.values, startDate: "", trialEndDate: "" } : undefined}
      />
      {amends?.leavesOn && (
        <label className="flex min-h-11 items-center gap-3 text-sm" data-cancel-exit>
          <input type="checkbox" name="cancelExit" className="h-5 w-5 shrink-0 accent-[var(--accent)]" />
          Le salarié reste finalement : annuler son départ prévu le {amends.leavesOn.split("-").reverse().join("/")}
        </label>
      )}
      {amends?.returnsOn && (
        <p className="text-sm text-muted" data-returns-on>
          Un avenant temporaire est en cours. Ce changement s&apos;arrête avec lui : dès le{" "}
          {amends.returnsOn.split("-").reverse().join("/")}, le contrat reprend ses conditions d&apos;avant. Pour garder
          ce changement ensuite, corrigez aussi ce retour dans « Tous les contrats et avenants ».
        </p>
      )}
      {amends && !amends.returnsOn && (
        <div>
          <Label htmlFor={`jusqu-${amends.id}`}>Avenant temporaire : dernier jour (facultatif)</Label>
          <Input id={`jusqu-${amends.id}`} name="temporaryUntil" type="date" className="sm:max-w-xs" />
          <p className="mt-1 text-xs text-muted">
            Le lendemain, le contrat reprend seul ses conditions d&apos;avant. L&apos;avenant à signer le dit. Laissez
            vide si le changement est définitif. Temps partiel : une hausse d&apos;heures provisoire reste sous 35 h et
            demande un accord de branche, à vérifier avec votre comptable.
          </p>
        </div>
      )}
      {amends && (
        <div>
          <Label htmlFor={`retro-${amends.id}`}>Motif, si la date d&apos;effet est passée</Label>
          <Input
            id={`retro-${amends.id}`}
            name="retroReason"
            maxLength={500}
            placeholder="Ex. revalorisation de la grille négociée en octobre"
          />
          <p className="mt-1 text-xs text-muted">
            Un avenant rétroactif recalcule la masse salariale déjà écoulée : le motif est obligatoire et l&apos;effet
            chiffré est inscrit au journal. Un mois clôturé doit d&apos;abord être rouvert.
          </p>
        </div>
      )}
      {rouvrir && (
        <label className="flex min-h-11 items-center gap-3 text-sm" data-rouvrir-acces>
          <input
            type="checkbox"
            name="rouvrirAcces"
            defaultChecked
            className="h-5 w-5 shrink-0 accent-[var(--accent)]"
          />
          Rouvrir son accès à Mon planning, avec son mot de passe habituel
        </label>
      )}
      <Button type="submit" size="sm" disabled={p}>
        {p ? "Enregistrement…" : amends ? "Enregistrer l'avenant" : "Ajouter le contrat"}
      </Button>
      <Msg s={s} />
    </form>
  );
}

/** Corriger la saisie d'un contrat ou d'un avenant (v0.289) : tous les champs, dates comprises, et le motif. */
export function CorrectContractForm({
  employeeId,
  contract,
  isAmendment,
  hasNext,
}: {
  employeeId: string;
  contract: { id: string; values: ContractValues };
  isAmendment: boolean;
  hasNext: boolean;
}) {
  const [s, a, p] = useActionState(sansCoupure(correctContractAction), init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4" data-correct-contract>
      <input type="hidden" name="employeeId" value={employeeId} />
      <input type="hidden" name="correctId" value={contract.id} />
      <OpenedSince />
      <p className="text-xs text-muted">
        Corrige une erreur de saisie ({isAmendment ? "cet avenant" : "ce contrat"} est remplacé, sans avenant).
        Seulement tant qu&apos;il n&apos;est pas signé par le salarié ; une demande de signature en attente est annulée.
        {hasNext ? " La date de fin suit l'avenant suivant." : ""}
      </p>
      <ContractFields errors={s.fieldErrors} initial={contract.values} />
      <div>
        <Label htmlFor={`cr-${contract.id}`} required>
          Motif de la correction
        </Label>
        <Input
          id={`cr-${contract.id}`}
          name="correctReason"
          maxLength={500}
          placeholder="Ex. mauvaise date de début (aujourd'hui, pas demain)"
        />
      </div>
      <Button type="submit" size="sm" disabled={p}>
        {p ? "Enregistrement…" : "Enregistrer la correction"}
      </Button>
      <Msg s={s} />
    </form>
  );
}

/** Le salarié sort des effectifs : la fenêtre se ferme avec son message, qui passe donc en bas de l'écran. */
const endContractAndSay = async (s: ActionState, f: FormData) => {
  const r = await endContractAction(s, f);
  if (r.status === "success" && r.message) showToast(r.message);
  return r;
};

export function EndContractForm({
  contractId,
  reasons,
  defaultDate,
  defaultReason,
  planned = [],
}: {
  contractId: string;
  /** `hint` : préavis ou délai à connaître avant de choisir le dernier jour ; `warning` : rupture interdite en ce moment. */
  reasons: readonly { code: string; label: string; hint?: string | null; warning?: string | null }[];
  defaultDate?: string;
  /** Motif déjà enregistré : rouvrir la fenêtre pour changer la date ne le fait plus ressaisir. */
  defaultReason?: string;
  /** Dates d'effet des changements déjà prévus : un départ avant eux les retire, à dire avant d'enregistrer (C02-349). */
  planned?: readonly string[];
}) {
  const [s, a, p] = useActionState(sansCoupure(endContractAndSay), init);
  const aSubmit = useKeptSubmit(s, a);
  const [reason, setReason] = useState(defaultReason ?? "");
  const [lastDay, setLastDay] = useState(defaultDate ?? "");
  const lost = /^2\d{3}-/.test(lastDay) ? planned.filter((d) => d > lastDay) : [];
  const { hint, warning } = reasons.find((r) => r.code === reason) ?? {};
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-3">
      <input type="hidden" name="contractId" value={contractId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`end-${contractId}`} required>
            Dernier jour travaillé
          </Label>
          <Input
            id={`end-${contractId}`}
            name="endDate"
            type="date"
            defaultValue={defaultDate ?? ""}
            onChange={(e) => setLastDay(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor={`reason-${contractId}`} required>
            Motif
          </Label>
          <Select
            key={defaultReason}
            id={`reason-${contractId}`}
            name="endReason"
            defaultValue={defaultReason ?? ""}
            aria-describedby={hint || warning ? `reason-hint-${contractId}` : undefined}
            onChange={(e) => setReason(e.target.value)}
          >
            <option value="">—</option>
            {reasons.map((r) => (
              <option key={r.code} value={r.code}>
                {r.label}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <div id={`reason-hint-${contractId}`} role="status" className="space-y-2 text-xs text-muted">
        {lost.length > 0 && (
          <p className="text-sm font-medium text-danger" data-lost-changes>
            Changement de contrat prévu le {lost.map((d) => d.split("-").reverse().join("/")).join(" et le ")}, après ce
            dernier jour : il n&apos;aura pas lieu. Vérifiez la date : si elle était fausse, il faudrait le refaire, et
            le faire signer de nouveau s&apos;il l&apos;était.
          </p>
        )}
        {warning && <p className="text-sm font-medium text-danger">{warning}</p>}
        {hint && <p>{hint}</p>}
      </div>
      <Button type="submit" size="sm" disabled={p}>
        {p ? "Enregistrement…" : "Enregistrer la fin de contrat"}
      </Button>
      <Msg s={s} />
    </form>
  );
}

export function ArchiveEmployeeForm({ id, archived }: { id: string; archived: boolean }) {
  const [s, a, p] = useActionState(sansCoupure(archiveEmployeeAction), init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="archived" value={archived ? "0" : "1"} />
      <Button type="submit" size="sm" variant="secondary" disabled={p}>
        {archived ? "Réintégrer dans les effectifs" : "Sortir des effectifs"}
      </Button>
      <Msg s={s} />
    </form>
  );
}

export function PlanningHiddenForm({ id, hidden }: { id: string; hidden: boolean }) {
  const [s, a, p] = useActionState(sansCoupure(planningHiddenAction), init);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-2" data-planning-hidden={hidden ? "1" : "0"}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="hidden" value={hidden ? "0" : "1"} />
      <Button type="submit" size="sm" variant="secondary" disabled={p}>
        {hidden ? "Afficher au planning" : "Masquer du planning"}
      </Button>
      <Msg s={s} />
    </form>
  );
}

export function DeleteEmployeeForm({ id, name }: { id: string; name: string }) {
  const [s, a, p] = useActionState(sansCoupure(deleteEmployeeAction), init);
  return (
    <form
      action={a}
      className="space-y-2"
      data-delete-employee
      onSubmit={(e) =>
        confirmSubmit(
          e,
          `Supprimer définitivement la fiche ${deNom(name)} ? Ses shifts et absences planifiés seront aussi supprimés.`,
        )
      }
    >
      <input type="hidden" name="id" value={id} />
      <Button type="submit" size="sm" variant="danger" disabled={p}>
        {p ? "Suppression…" : "Supprimer la fiche"}
      </Button>
      <Msg s={s} />
    </form>
  );
}

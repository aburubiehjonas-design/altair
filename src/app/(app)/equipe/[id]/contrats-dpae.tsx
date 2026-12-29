/** La DPAE dans la fiche salarié. */

import { dpaeVue } from "@/lib/team/dpae";
import { type DpaeOverview } from "@/lib/services/team/dpae";
import { DPAE_STATE_LABEL, dpaeState } from "@/lib/compliance/rules";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Input, Label, Select } from "@/components/ui/primitives";
import { recordDpaeAction } from "../actions";
import { sendDpaeAction } from "../dpae-actions";
import { day } from "./contrats-donnees";
/** Où en est la DPAE. */
function EtatDpae({
  st,
  contract,
  o,
}: {
  st: Awaited<ReturnType<typeof dpaeState>>;
  contract: {
    id: string;
    startDate: string;
    hireTime: string | null;
    dpaeStatus: string | null;
    dpaeDeclaredOn: string | null;
    dpaeReference: string | null;
    dpaeNote: string | null;
  };
  o: DpaeOverview | null;
}) {
  return (
    <p className="flex flex-wrap items-center gap-2">
      <span className="font-medium">DPAE</span>
      <Badge
        className="max-w-full !whitespace-normal"
        tone={
          st === "enregistree"
            ? "success"
            : st === "non_concernee_declaree"
              ? "info"
              : st === "non_enregistree_contrat_commence"
                ? "warning"
                : "neutral"
        }
      >
        {DPAE_STATE_LABEL[st]}
      </Badge>
      {contract.dpaeDeclaredOn && <span className="text-muted">le {day(contract.dpaeDeclaredOn)}</span>}
      {contract.dpaeReference && <span className="text-muted">· n° {contract.dpaeReference}</span>}
      {contract.dpaeNote && <span className="text-muted">· {contract.dpaeNote}</span>}
      {o?.receipt && (
        <a href={`/fichiers/${o.receipt.id}`} target="_blank" rel="noopener" className="text-accent hover:underline">
          Accusé de réception
        </a>
      )}
      {o?.prepared && (
        <a href={`/fichiers/${o.prepared.id}`} target="_blank" rel="noopener" className="text-accent hover:underline">
          DPAE préparée le {o.prepared.createdAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}
        </a>
      )}
    </p>
  );
}

/** DPAE du contrat initial (ADR-094) : constat sur ce qui est enregistré dans ALTAIR, sans délai légal. */
export function DpaeBlock({
  contract,
  canManage,
  today,
  overview: o,
}: {
  contract: {
    id: string;
    startDate: string;
    hireTime: string | null;
    dpaeStatus: string | null;
    dpaeDeclaredOn: string | null;
    dpaeReference: string | null;
    dpaeNote: string | null;
  };
  canManage: boolean;
  today: string;
  overview: DpaeOverview | null;
}) {
  const st = dpaeState(contract, today);
  const btn =
    "inline-flex h-8 items-center rounded-btn bg-accent px-3 text-xs font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50";
  return (
    <div
      id={st.startsWith("non_enregistree") ? "dpae" : undefined}
      className="mb-2 scroll-mt-24 rounded-xl border border-border bg-surface-2/60 px-4 py-3 text-xs"
      data-dpae={st}
    >
      <EtatDpae st={st} contract={contract} o={o} />
      {o && o.notApplicable && <p className="mt-1 text-muted">{o.notApplicable}</p>}
      {o?.lastSend && (
        <p className="mt-1 text-muted" data-dpae-envoi={o.lastSend.result}>
          {o.lastSend.test ? "Essai envoyé" : "Envoyée à l'URSSAF"} le{" "}
          {o.lastSend.at.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })}
          {o.lastSend.fluxId ? ` (flux ${o.lastSend.fluxId})` : ""} :{" "}
          {o.lastSend.result === "en_attente"
            ? "accusé de réception en attente, il se rangera seul dans le dossier."
            : o.lastSend.result === "enregistree"
              ? o.lastSend.test
                ? "essai conforme."
                : "accusé reçu et rangé dans le dossier."
              : `non enregistrée${o.lastSend.detail ? ` (${o.lastSend.detail})` : ""}.`}
        </p>
      )}
      {o &&
        !o.notApplicable &&
        canManage &&
        st !== "enregistree" &&
        st !== "non_concernee_declaree" &&
        !(o.lastSend && !o.lastSend.test && o.lastSend.result === "en_attente") && (
          <div className="mt-2 space-y-2" data-dpae-envoyer>
            {o.transport.mode !== "api" ? (
              <p className="text-muted">{o.transport.reason}</p>
            ) : o.xmlMissing.length > 0 ? (
              <div className="rounded-lg border border-border bg-surface p-3">
                <p className="mb-1 font-medium">Pour envoyer la DPAE, complétez :</p>
                <ul className="list-disc pl-4">
                  {o.xmlMissing.map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <ActionForm
                action={sendDpaeAction}
                hidden={{ contractId: contract.id }}
                submit={o.transport.test ? "Envoyer la DPAE (essai)" : "Envoyer la DPAE"}
                pending="Envoi à l'URSSAF…"
                buttonClass={btn}
                confirm={
                  o.transport.test
                    ? "Envoyer une DPAE d'essai à l'URSSAF ? Aucune embauche ne sera enregistrée."
                    : "Envoyer la DPAE à l'URSSAF maintenant ? C'est la vraie déclaration d'embauche."
                }
                className="flex flex-wrap items-end gap-2 space-y-0"
              >
                <div>
                  <Label htmlFor={`dpae-h-${contract.id}`} required>
                    Heure d&apos;embauche
                  </Label>
                  <Input
                    id={`dpae-h-${contract.id}`}
                    name="hireTime"
                    type="time"
                    required
                    defaultValue={contract.hireTime ?? ""}
                    className="h-8 w-28"
                  />
                </div>
              </ActionForm>
            )}
            {o.transport.mode === "api" && o.missing.some((x) => x.startsWith("Numéro de sécurité sociale")) && (
              <p className="text-muted">
                Numéro de sécurité sociale non renseigné : la DPAE part avec la date et le lieu de naissance.
              </p>
            )}
          </div>
        )}
      {canManage && (
        <details className="mt-2">
          <summary className="cursor-pointer font-medium text-accent hover:underline">
            Saisir à la main ou corriger
          </summary>
          <ActionForm
            // Page rafraîchie avec une autre DPAE : les cases repartent de ce qui est enregistré, comme `dpaeVue`.
            key={dpaeVue(contract)}
            action={recordDpaeAction}
            hidden={{ contractId: contract.id, dpaeVue: dpaeVue(contract) }}
            submit="Enregistrer"
            className="mt-2 space-y-2"
            buttonClass="inline-flex h-8 items-center rounded-btn bg-accent px-3 text-xs font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
          >
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <Label htmlFor={`dpae-s-${contract.id}`}>État</Label>
                <Select id={`dpae-s-${contract.id}`} name="status" defaultValue={contract.dpaeStatus ?? ""}>
                  <option value="">Non renseignée</option>
                  <option value="enregistree">DPAE enregistrée</option>
                  <option value="non_concernee_declaree">Non concerné (déclaration de l&apos;établissement)</option>
                </Select>
              </div>
              <div>
                <Label
                  htmlFor={`dpae-d-${contract.id}`}
                  aide="Le jour où l'embauche a été déclarée à l'URSSAF. La déclaration se fait toujours avant le début du travail."
                >
                  Date de la DPAE
                </Label>
                <Input
                  id={`dpae-d-${contract.id}`}
                  name="declaredOn"
                  type="date"
                  max={today}
                  defaultValue={contract.dpaeDeclaredOn ?? ""}
                />
              </div>
              <div>
                <Label
                  htmlFor={`dpae-r-${contract.id}`}
                  aide="Le numéro écrit sur l'accusé de réception envoyé par l'URSSAF après la déclaration."
                >
                  N° d&apos;accusé (facultatif)
                </Label>
                <Input
                  id={`dpae-r-${contract.id}`}
                  name="reference"
                  maxLength={40}
                  defaultValue={contract.dpaeReference ?? ""}
                />
              </div>
              <div>
                <Label htmlFor={`dpae-n-${contract.id}`}>Motif ou note</Label>
                <Input
                  id={`dpae-n-${contract.id}`}
                  name="note"
                  maxLength={300}
                  defaultValue={contract.dpaeNote ?? ""}
                  placeholder="Obligatoire pour « non concerné »"
                />
              </div>
            </div>
            <p className="text-xs text-muted">
              ALTAIR ne transmet rien à l&apos;URSSAF et n&apos;indique aucun délai : il garde la trace de ce que vous
              avez fait. Chaque correction est inscrite au journal.
            </p>
          </ActionForm>
        </details>
      )}
    </div>
  );
}

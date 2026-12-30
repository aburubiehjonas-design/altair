/** Les fenêtres de l'onglet « Contrats » : détail, nouveau, corriger, supprimer, terminer, mutuelle et transport. */

import { deNom } from "@/lib/format/lieu";
import { endReasonsFor } from "@/lib/services/team/team-contrats";
import { extensionText } from "@/lib/team/trial-extension";
import { DISMISSALS } from "@/lib/team/dismissal-protection";
import {
  CDD_REASONS,
  MEAL_BENEFITS,
  amendmentsAfter,
  categoryLabel,
  contractDuration,
  contractKindLabel,
} from "@/lib/team/hr";
import { endReasonHint } from "@/lib/team/notice-period";
import { employedSince } from "@/lib/team/holiday-rights";
import { DISPENSE_REASONS } from "@/lib/team/coverage";
import { TRANSPORT_KINDS } from "@/lib/services/team/employee-file";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import { AddContractForm, CorrectContractForm, EndContractForm } from "../contract-forms";
import { addTransportAction } from "../fiche-actions";
import { deleteContractAction } from "../actions";
import { CoverageForm } from "./fiche-forms";
import { Drawer, LockedField, Modal } from "./fiche-parts";
import { type DonneesContrats, day, measure, pay } from "./contrats-donnees";
/** Tous les champs du contrat, en lecture seule. */
export function DetailContrat({ v }: { v: DonneesContrats }) {
  const { e, canSeePay, base, detail, renewedEnd, trialLonger } = v;
  return (
    <>
      {detail && (
        <Drawer title={`Contrat ${deNom(e.firstName.toUpperCase())}`} closeHref={base}>
          <p className="mb-3 text-xs font-medium uppercase tracking-wide text-muted">Contrat</p>
          <LockedField label="Type de contrat" value={contractKindLabel(detail.kind)} />
          <LockedField label="Mesure du temps de travail" value={measure(detail)} required />
          <LockedField label="Date de début de contrat" value={day(detail.startDate)} required />
          {detail.endDate && <LockedField label="Date de fin" value={day(detail.endDate)} />}
          {detail.trialEndDate && (
            <LockedField
              label="Fin de la période d'essai"
              value={`${day(renewedEnd ?? detail.trialEndDate)}${renewedEnd ? " (renouvelée)" : ""}${trialLonger ? `, ${extensionText(trialLonger)}` : ""}`}
            />
          )}
          <LockedField label="Durée" value={contractDuration(detail)} />
          <LockedField label="Rémunération brute" value={pay(detail, canSeePay)} />
          {detail.partTimeSchedule && <LockedField label="Répartition par jour" value={detail.partTimeSchedule} />}
          {detail.kind === "stage" && (
            <LockedField
              label="Tuteur et lieu du stage"
              value={[detail.internTutor, detail.internPlace].filter(Boolean).join(" · ") || null}
            />
          )}
          {detail.cddReason && (
            <LockedField
              label="Motif du CDD"
              value={`${CDD_REASONS.find((r) => r.code === detail.cddReason)?.label ?? detail.cddReason}${detail.replacedPerson ? ` : ${detail.replacedPerson}` : ""}`}
            />
          )}
          <p className="mb-3 mt-6 text-xs font-medium uppercase tracking-wide text-muted">Emploi et qualification</p>
          <LockedField label="Intitulé de l'emploi" value={detail.position} />
          <LockedField
            label="Classification (convention HCR)"
            value={detail.level ? `Niveau ${detail.level}${detail.step ? `, échelon ${detail.step}` : ""}` : null}
          />
          <LockedField label="Catégorie" value={categoryLabel(detail.category)} required />
          <LockedField
            label="Avantage repas"
            value={MEAL_BENEFITS.find((m) => m.code === detail.mealBenefit)?.label ?? null}
          />
          <p className="mb-3 mt-6 text-xs font-medium uppercase tracking-wide text-muted">Rattachement</p>
          <LockedField label="Version" value={detail.amendsId ? "Avenant" : "Contrat initial"} />
          <p className="mt-6 text-xs text-muted">
            Les champs sont verrouillés : pour les modifier, utilisez « Déclarer un changement » (avenant ou
            rectification) depuis le contrat en cours.
          </p>
        </Drawer>
      )}
    </>
  );
}

/** Nouveau contrat après celui-ci, saisie à corriger ou à supprimer. */
export function FenetresSaisie({ v }: { v: DonneesContrats }) {
  const { e, current, canManage, base, win, real, isLast, target } = v;
  return (
    <>
      {win === "nouveau" && current && real?.endDate && canManage && (
        <Modal title="Nouveau contrat" closeHref={base}>
          <p className="mb-4 text-sm text-muted">
            Le contrat en cours se termine le {day(real.endDate)}. Le nouveau contrat commence après cette date.
          </p>
          <AddContractForm employeeId={e.id} />
        </Modal>
      )}
      {win === "corriger" && target && canManage && (
        <Modal
          title={target.amendsId ? "Corriger la saisie de l'avenant" : "Corriger la saisie du contrat"}
          closeHref={base}
          wide
        >
          <CorrectContractForm
            employeeId={e.id}
            contract={{ id: target.id, values: target }}
            isAmendment={!!target.amendsId}
            hasNext={!isLast(target)}
          />
        </Modal>
      )}
      {win === "supprimer" && target && canManage && (
        <Modal
          title={target.amendsId ? "Supprimer l'avenant saisi par erreur" : "Supprimer le contrat saisi par erreur"}
          closeHref={base}
        >
          {isLast(target) ? (
            <ActionForm
              action={deleteContractAction}
              hidden={{ employeeId: e.id, contractId: target.id }}
              submit="Supprimer"
              className="space-y-3"
              confirm="Supprimer définitivement cette saisie ? Elle reste inscrite au journal."
              buttonClass="inline-flex h-10 items-center rounded-full bg-danger px-5 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
            >
              <p className="text-sm text-muted">
                {target.amendsId
                  ? "La version précédente retrouve sa date de fin d'origine."
                  : "Seulement un contrat jamais signé et sans DPAE enregistrée."}{" "}
                Pour un contrat réel qui s&apos;arrête, utilisez plutôt « Terminer le contrat ».
              </p>
              <div>
                <Label htmlFor="del-reason" required>
                  Motif
                </Label>
                <Input id="del-reason" name="reason" maxLength={500} placeholder="Ex. contrat saisi en double" />
              </div>
            </ActionForm>
          ) : (
            <p className="text-sm text-muted">Supprimez d&apos;abord l&apos;avenant qui suit.</p>
          )}
        </Modal>
      )}
    </>
  );
}

/** Fin du contrat et ce qu'elle entraîne. */
export function FenetreFin({ v }: { v: DonneesContrats }) {
  const { e, contracts, current, base, editable, win, today, rootOf, protectedBy, real } = v;
  const name = `${e.firstName}`;
  const hint = (reason: string, c: NonNullable<typeof current>) =>
    endReasonHint(
      reason,
      {
        ...c,
        startDate: rootOf(c).startDate,
        since: employedSince(contracts, today) ?? rootOf(c).startDate,
      },
      today,
    );
  return (
    <>
      {win === "terminer" && current && editable && (
        <Modal title="Terminer le contrat" closeHref={base}>
          <div className="mb-4 space-y-2">
            <Alert
              tone="info"
              title={`${name} n'apparaîtra plus sur les plannings au-delà de la date de fin de son contrat.`}
            />
            {e.userId && (
              <Alert
                tone="info"
                title={`${name} a un accès ALTAIR : il est retiré à la sortie des effectifs, avec son code de pointeuse. Ses documents restent conservés.`}
              />
            )}
          </div>
          <EndContractForm
            contractId={current.id}
            reasons={endReasonsFor(current.kind).map((r) => ({
              ...r,
              hint: hint(r.code, current),
              warning: DISMISSALS.has(r.code) ? protectedBy : null,
            }))}
            defaultDate={real?.endDate ?? undefined}
            defaultReason={real?.endReason ?? undefined}
            planned={amendmentsAfter(contracts, current)}
          />
        </Modal>
      )}
    </>
  );
}

/** Ajouter une mutuelle, une dispense ou une indemnité de transport. */
export function FenetresAjout({ v }: { v: DonneesContrats }) {
  const { e, today, base, editable, win, options } = v;
  return (
    <>
      {win === "mutuelle" && editable && (
        <Modal title="Ajouter une mutuelle ou une dispense" closeHref={`${base}#mutuelle`} wide>
          <CoverageForm employeeId={e.id} contracts={options} reasons={DISPENSE_REASONS} today={today} />
        </Modal>
      )}

      {win === "transport" && editable && (
        <Modal title="Ajouter une indemnité de transport" closeHref={`${base}#transport`}>
          <ActionForm
            action={addTransportAction}
            hidden={{ employeeId: e.id }}
            submit="Ajouter"
            className="space-y-4"
            buttonClass="inline-flex h-10 items-center rounded-full bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
          >
            <div>
              <Label htmlFor="t-kind" required>
                Dispositif
              </Label>
              <Select id="t-kind" name="kind" defaultValue="transports_publics">
                {TRANSPORT_KINDS.map((k) => (
                  <option key={k.code} value={k.code}>
                    {k.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="t-label">Nom (facultatif)</Label>
              <Input id="t-label" name="label" maxLength={120} placeholder="Ex. Navigo mensuel" />
            </div>
            <div>
              <Label htmlFor="t-amount" required>
                Montant mensuel pris en charge par l&apos;employeur (€)
              </Label>
              <Input id="t-amount" name="monthlyAmount" inputMode="decimal" />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="t-start" required>
                  À partir du
                </Label>
                <Input id="t-start" name="startDate" type="date" defaultValue={today} />
              </div>
              <div>
                <Label htmlFor="t-end">Jusqu&apos;au (facultatif)</Label>
                <Input id="t-end" name="endDate" type="date" />
              </div>
            </div>
            <p className="text-xs text-muted">
              L&apos;abonnement de transports publics est pris en charge au moins à 50 % (article L3261-2 du Code du
              travail). Le montant est à reporter dans le logiciel de paie : ALTAIR ne le transmet pas.
            </p>
          </ActionForm>
        </Modal>
      )}
    </>
  );
}

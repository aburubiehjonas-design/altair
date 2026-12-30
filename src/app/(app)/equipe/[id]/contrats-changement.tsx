/** Déclarer un changement : avenant ou rectification. */

import { OpenedSince } from "@/components/ui/opened-since";
import { RectifyPositionFields } from "../contract-fields";
import { CDD_REASONS, MEAL_BENEFITS, temporary } from "@/lib/team/hr";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select } from "@/components/ui/primitives";
import { AddContractForm } from "../contract-forms";
import { rectifyContractAction } from "../fiche-actions";
import { Modal } from "./fiche-parts";
import { type Contract, type DonneesContrats } from "./contrats-donnees";
/** Avenant ou rectification : ce que chacun change. */
function ChoisirChangement({ v }: { v: DonneesContrats }) {
  const { e, base } = v;
  return (
    <Modal title="Déclarer un changement" closeHref={base}>
      <form method="get" action={`/equipe/${e.id}`} className="space-y-3">
        <input type="hidden" name="onglet" value="contrats" />
        <input type="hidden" name="fenetre" value="changement" />
        <p className="text-sm text-fg">Le changement sur le contrat nécessite-t-il un avenant ?</p>
        <label className="flex cursor-pointer gap-3 rounded-2xl border border-border p-4 has-[:checked]:border-accent has-[:checked]:ring-2 has-[:checked]:ring-accent-soft">
          <input type="radio" name="choix" value="avenant" defaultChecked className="mt-1" />
          <span>
            <span className="block text-sm font-semibold">Créer un avenant</span>
            <span className="text-xs text-muted">
              L&apos;avenant est nécessaire en cas de modification d&apos;une information essentielle telle que le type
              de contrat, le temps de travail, la rémunération, la qualification ou le poste. Il prend effet à la date
              choisie.
            </span>
          </span>
        </label>
        <label className="flex cursor-pointer gap-3 rounded-2xl border border-border p-4 has-[:checked]:border-accent has-[:checked]:ring-2 has-[:checked]:ring-accent-soft">
          <input type="radio" name="choix" value="rectifier" className="mt-1" />
          <span>
            <span className="block text-sm font-semibold">Rectifier des informations du contrat</span>
            <span className="block text-xs text-muted">
              Les informations non essentielles peuvent être corrigées sans avenant (intitulé du poste, classification,
              avantage repas…).
            </span>
            <span className="mt-1 block text-xs text-muted">
              Important : toute modification s&apos;applique rétroactivement. Pour fixer une date d&apos;effet précise,
              créez plutôt un avenant.
            </span>
          </span>
        </label>
        <div className="flex justify-end pt-2">
          <button
            type="submit"
            className="inline-flex h-10 items-center rounded-full bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong"
          >
            Suivant
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Les informations qui se corrigent sans avenant. */
function Rectifier({ v, current }: { v: DonneesContrats; current: Contract }) {
  const { e, base } = v;
  return (
    <Modal title="Rectifier des informations du contrat" closeHref={base} wide>
      <ActionForm
        action={rectifyContractAction}
        hidden={{ employeeId: e.id, contractId: current.id }}
        submit="Enregistrer la rectification"
        className="space-y-4"
        buttonClass="inline-flex h-10 items-center rounded-full bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
      >
        <OpenedSince />
        <div className="grid gap-3 sm:grid-cols-2">
          <RectifyPositionFields
            initial={{
              position: current.position,
              level: current.level,
              step: current.step,
              category: current.category,
            }}
          />
          <div>
            <Label htmlFor="r-measure" required>
              Mesure du temps de travail
            </Label>
            <Select id="r-measure" name="timeMeasure" defaultValue={current.timeMeasure}>
              <option value="heures">Heures</option>
              <option value="jours">Jours (forfait, cadre autonome)</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="r-meal">Avantage repas</Label>
            <Select id="r-meal" name="mealBenefit" defaultValue={current.mealBenefit ?? ""}>
              <option value="">—</option>
              {MEAL_BENEFITS.map((m) => (
                <option key={m.code} value={m.code}>
                  {m.label}
                </option>
              ))}
            </Select>
          </div>
          {current.kind === "cdd" && (
            <>
              <div>
                <Label htmlFor="r-cdd">Motif du CDD</Label>
                <Select id="r-cdd" name="cddReason" defaultValue={current.cddReason ?? ""}>
                  <option value="">—</option>
                  {CDD_REASONS.map((m) => (
                    <option key={m.code} value={m.code}>
                      {m.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="r-repl">Personne remplacée</Label>
                <Input id="r-repl" name="replacedPerson" defaultValue={current.replacedPerson ?? ""} maxLength={120} />
              </div>
            </>
          )}
          {["cdi", "cdd", "saisonnier"].includes(current.kind) &&
            current.weeklyHours &&
            Number(current.weeklyHours) < 35 && (
              <div className="sm:col-span-2">
                <Label htmlFor="r-pts">Répartition par jour (temps partiel)</Label>
                <Input
                  id="r-pts"
                  name="partTimeSchedule"
                  defaultValue={current.partTimeSchedule ?? ""}
                  maxLength={300}
                  placeholder="Ex. mardi au samedi, 4 h par jour, de 11 h à 15 h"
                />
              </div>
            )}
          {current.kind === "stage" && (
            <>
              <div>
                <Label htmlFor="r-tutor">Tuteur du stage</Label>
                <Input id="r-tutor" name="internTutor" defaultValue={current.internTutor ?? ""} maxLength={120} />
              </div>
              <div>
                <Label htmlFor="r-place">Lieu de présence</Label>
                <Input
                  id="r-place"
                  name="internPlace"
                  defaultValue={current.internPlace ?? ""}
                  maxLength={200}
                  placeholder="Vide = cet établissement"
                />
              </div>
            </>
          )}
          <div className="sm:col-span-2">
            <Label htmlFor="r-reason" required>
              Motif de la rectification
            </Label>
            <Input
              id="r-reason"
              name="reason"
              maxLength={500}
              placeholder="Ex. faute de frappe dans l'intitulé du poste"
            />
          </div>
        </div>
        <p className="text-xs text-muted">
          Type de contrat, dates, durée du travail et rémunération se modifient par un avenant. La rectification est
          rétroactive : l&apos;avant et l&apos;après sont inscrits au journal ; un mois clôturé doit d&apos;abord être
          rouvert.
        </p>
      </ActionForm>
    </Modal>
  );
}

/** La fenêtre « Déclarer un changement », étape par étape. */
export function FenetreChangement({ v }: { v: DonneesContrats }) {
  const { e, current, contracts, sp, base, editable, win } = v;
  return (
    <>
      {win === "changement" &&
        current &&
        editable &&
        (sp.choix !== "avenant" && sp.choix !== "rectifier" ? (
          <ChoisirChangement v={v} />
        ) : sp.choix === "avenant" ? (
          <Modal title="Créer un avenant" closeHref={base} wide>
            <AddContractForm
              employeeId={e.id}
              amends={{
                id: current.id,
                values: current,
                leavesOn: current.endReason && current.endReason !== "avenant" ? current.endDate : null,
                returnsOn: temporary(current, contracts)?.back.startDate ?? null,
              }}
            />
          </Modal>
        ) : (
          <Rectifier v={v} current={current} />
        ))}
    </>
  );
}

"use client";
/** Formulaires interactifs de la fiche salarié (v0.211) : disponibilités, mutuelle. */
import { shownAvailability } from "@/lib/team/availability";
import { useState } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select } from "@/components/ui/primitives";
import { addCoverageAction, saveAvailabilityAction } from "../fiche-actions";

const primary =
  "inline-flex h-10 pointer-coarse:h-12 items-center justify-center rounded-full bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50";

type Day = {
  weekday: number;
  label: string;
  status: string;
  fromTime: string | null;
  toTime: string | null;
  note: string | null;
};
export function AvailabilityForm({
  employeeId,
  days,
  action = saveAvailabilityAction,
  buttonClass = primary,
  note = "Indicatif pour la personne qui fait le planning : ALTAIR ne bloque pas un shift posé sur un jour indisponible.",
}: {
  employeeId?: string;
  days: Day[];
  /** A-15 (v0.559) : même formulaire dans « Mon espace », enregistré par le salarié lui-même. */
  action?: typeof saveAvailabilityAction;
  buttonClass?: string;
  note?: string;
}) {
  const [st, setSt] = useState<Record<number, string>>(Object.fromEntries(days.map((d) => [d.weekday, d.status])));
  // Page relue (enregistrement, retour dans l'appli) : un jour pas touché à l'écran prend la valeur enregistrée entre-temps.
  const [seen, setSeen] = useState(days);
  if (shownAvailability(seen) !== shownAvailability(days)) {
    const was = new Map(seen.map((d) => [d.weekday, d.status]));
    setSeen(days);
    setSt(
      Object.fromEntries(
        days.map((d) => [d.weekday, st[d.weekday] === was.get(d.weekday) ? d.status : (st[d.weekday] ?? d.status)]),
      ),
    );
  }
  return (
    <ActionForm
      action={action}
      hidden={{ ...(employeeId ? { employeeId } : {}), avant: shownAvailability(days) }}
      submit="Enregistrer les disponibilités"
      buttonClass={buttonClass}
      className="space-y-4"
    >
      <div className="divide-y divide-border rounded-2xl border border-border">
        {days.map((d) => (
          <div key={d.weekday} className="grid gap-2 px-4 py-3 sm:grid-cols-[7rem_1fr]">
            <span className="pt-2 text-sm font-medium">{d.label}</span>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                aria-label={`${d.label} : disponibilité`}
                name={`s${d.weekday}`}
                value={st[d.weekday]}
                onChange={(e) => setSt({ ...st, [d.weekday]: e.target.value })}
                className="h-9 w-auto"
              >
                <option value="disponible">Disponible</option>
                <option value="partiel">Sur un créneau</option>
                <option value="indisponible">Indisponible</option>
              </Select>
              {st[d.weekday] === "partiel" && (
                <>
                  <Input
                    aria-label={`${d.label} : de`}
                    type="time"
                    name={`from${d.weekday}`}
                    defaultValue={d.fromTime ?? ""}
                    className="h-9 w-28"
                  />
                  <span className="text-xs text-muted">à</span>
                  <Input
                    aria-label={`${d.label} : à`}
                    type="time"
                    name={`to${d.weekday}`}
                    defaultValue={d.toTime ?? ""}
                    className="h-9 w-28"
                  />
                </>
              )}
              <Input
                aria-label={`${d.label} : remarque`}
                name={`note${d.weekday}`}
                defaultValue={d.note ?? ""}
                maxLength={200}
                placeholder="Remarque"
                className="h-9 min-w-32 flex-1"
              />
            </div>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted">{note}</p>
    </ActionForm>
  );
}

export function CoverageForm({
  employeeId,
  contracts,
  reasons,
  today,
}: {
  employeeId: string;
  contracts: { id: string; label: string }[];
  reasons: readonly { code: string; label: string }[];
  today: string;
}) {
  const [kind, setKind] = useState<"adhesion" | "dispense">("adhesion");
  return (
    <ActionForm
      action={addCoverageAction}
      hidden={{ employeeId, kind }}
      submit={kind === "adhesion" ? "Ajouter la mutuelle" : "Enregistrer la dispense"}
      buttonClass={primary}
      className="space-y-4"
    >
      <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Mutuelle ou dispense">
        {(
          [
            ["adhesion", "Adhésion à la mutuelle", "Le salarié est couvert par la mutuelle d'entreprise."],
            [
              "dispense",
              "Dispense d'adhésion",
              "Le salarié refuse la mutuelle pour un motif prévu par la loi (justificatif à ranger dans ses documents).",
            ],
          ] as const
        ).map(([k, t, d]) => (
          <label
            key={k}
            className={`cursor-pointer rounded-2xl border p-4 text-sm ${kind === k ? "border-accent ring-2 ring-accent-soft" : "border-border"}`}
          >
            <span className="flex items-center gap-2 font-semibold">
              <input type="radio" name="kindChoice" checked={kind === k} onChange={() => setKind(k)} />
              {t}
            </span>
            <span className="mt-1 block text-xs text-muted">{d}</span>
          </label>
        ))}
      </div>
      <div>
        <Label htmlFor="cov-contract">Contrat de travail</Label>
        <Select id="cov-contract" name="contractId" defaultValue={contracts[0]?.id ?? ""}>
          <option value="">Aucun en particulier</option>
          {contracts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </Select>
      </div>
      {kind === "adhesion" ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-3">
            <Label htmlFor="cov-insurer" required>
              Organisme (mutuelle)
            </Label>
            <Input id="cov-insurer" name="insurer" maxLength={120} placeholder="Nom de l'organisme" />
          </div>
          <div>
            <Label
              htmlFor="cov-er"
              aide="Ce que le restaurant paie chaque mois pour la mutuelle de ce salarié. Le montant est sur le bulletin de paie."
            >
              Part employeur (€ / mois)
            </Label>
            <Input id="cov-er" name="employerShare" inputMode="decimal" />
          </div>
          <div>
            <Label
              htmlFor="cov-ee"
              aide="Ce qui est retiré chaque mois du salaire pour la mutuelle. Le montant est sur le bulletin de paie."
            >
              Part salarié (€ / mois)
            </Label>
            <Input id="cov-ee" name="employeeShare" inputMode="decimal" />
          </div>
        </div>
      ) : (
        <div>
          <Label htmlFor="cov-reason" required>
            Motif de dispense
          </Label>
          <Select id="cov-reason" name="dispenseReason" defaultValue="">
            <option value="">Choisir un motif</option>
            {reasons.map((r) => (
              <option key={r.code} value={r.code}>
                {r.label}
              </option>
            ))}
          </Select>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="cov-start" required>
            Début de couverture
          </Label>
          <Input id="cov-start" name="startDate" type="date" defaultValue={today} />
        </div>
        <div>
          <Label htmlFor="cov-end">Fin (facultatif)</Label>
          <Input id="cov-end" name="endDate" type="date" />
        </div>
      </div>
      <div>
        <Label htmlFor="cov-note">Remarque</Label>
        <Input id="cov-note" name="note" maxLength={300} />
      </div>
      <p className="text-xs text-muted">
        La part employeur doit couvrir au moins 50 % de la cotisation du panier de soins minimal : à vérifier avec votre
        expert-comptable. ALTAIR ne transmet rien à l&apos;organisme ni au logiciel de paie.
      </p>
    </ActionForm>
  );
}

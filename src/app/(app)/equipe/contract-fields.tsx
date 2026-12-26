"use client";
import { heuresSaisies } from "@/lib/format/heures-saisies";
import { useState, type ChangeEvent } from "react";
import { Input, Label, Select } from "@/components/ui/primitives";
import {
  CATEGORIES,
  CDD_REASONS,
  CONTRACT_KINDS,
  HCR_LEVELS,
  HCR_STEPS,
  MEAL_BENEFITS,
  hcrPosition,
} from "@/lib/team/hr";
import { dec, useContrat, type ContractValues } from "./contract-etat";
import { DureeEtSalaire } from "./contract-paie";
import { Classification, PositionSelect } from "./contract-poste";

export type { ContractValues } from "./contract-etat";

/** Champs d'un contrat (ou d'un avenant). `prefix` distingue le contrat initial dans le formulaire de création. */
export function ContractFields({
  prefix = "",
  errors,
  initial,
}: {
  prefix?: string;
  errors: Record<string, string>;
  initial?: ContractValues;
}) {
  const c = useContrat(prefix, errors, initial);
  const { kind, pickKind, pickStart, reason, setReason, fixed, cls, pickPosition, pay, err } = c;
  const f = (k: keyof ContractValues, label: string, props: Record<string, unknown> = {}, required = false) => (
    <div>
      <Label htmlFor={`${prefix}k-${k}`} required={required}>
        {label}
      </Label>
      <Input
        id={`${prefix}k-${k}`}
        name={prefix + k}
        defaultValue={
          ["weeklyHours", "hourlyRateGross", "monthlyGross"].includes(k) ? dec(initial?.[k]) : (initial?.[k] ?? "")
        }
        aria-invalid={!!err(k)}
        {...props}
      />
      {err(k) && <p className="mt-1 text-xs text-danger">{err(k)}</p>}
    </div>
  );
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <Label htmlFor={`${prefix}k-kind`} required>
          Type de contrat
        </Label>
        <Select id={`${prefix}k-kind`} name={prefix + "kind"} value={kind} onChange={(e) => pickKind(e.target.value)}>
          {CONTRACT_KINDS.map((k) => (
            <option key={k.code} value={k.code}>
              {k.label}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor={`${prefix}k-position`} required>
          Poste
        </Label>
        <PositionSelect
          id={`${prefix}k-position`}
          name={prefix + "position"}
          value={cls.position}
          onChange={pickPosition}
          invalid={!!err("position")}
          dirigeant={kind === "dirigeant"}
        />
        {err("position") && <p className="mt-1 text-xs text-danger">{err("position")}</p>}
      </div>
      {f(
        "startDate",
        "Date de début",
        { type: "date", onChange: (e: ChangeEvent<HTMLInputElement>) => pickStart(e.target.value) },
        true,
      )}
      {f("hireTime", "Heure d'embauche (DPAE)", { type: "time" })}
      {fixed ? f("endDate", "Date de fin", { type: "date" }, true) : <div className="hidden" />}
      {f("trialEndDate", "Fin de la période d'essai", { type: "date" })}
      <Classification c={c} />
      <div>
        <Label htmlFor={`${prefix}k-meal`}>Repas</Label>
        <Select id={`${prefix}k-meal`} name={prefix + "mealBenefit"} defaultValue={initial?.mealBenefit ?? "nature"}>
          {MEAL_BENEFITS.map((m) => (
            <option key={m.code} value={m.code}>
              {m.label}
            </option>
          ))}
        </Select>
      </div>
      <DureeEtSalaire c={c} />
      {kind === "cdd" || kind === "extra" || kind === "saisonnier" ? (
        <div>
          <Label htmlFor={`${prefix}k-reason`} required={kind === "cdd"}>
            Motif du recours
          </Label>
          <Select
            id={`${prefix}k-reason`}
            name={prefix + "cddReason"}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            aria-invalid={!!err("cddReason")}
          >
            <option value="">—</option>
            {CDD_REASONS.map((r) => (
              <option key={r.code} value={r.code}>
                {r.label}
              </option>
            ))}
          </Select>
          {err("cddReason") && <p className="mt-1 text-xs text-danger">{err("cddReason")}</p>}
        </div>
      ) : null}
      {reason === "remplacement" &&
        (kind === "cdd" || kind === "extra" || kind === "saisonnier") &&
        f("replacedPerson", "Personne remplacée (nom, poste)", {}, true)}
      {/* RH-003 : temps partiel, la répartition par jour est écrite dans le contrat (L3123-6). */}
      {["cdi", "cdd", "saisonnier"].includes(kind) && Number(heuresSaisies(pay.weeklyHours) || "35") < 35 && (
        <div className="sm:col-span-2">
          {f(
            "partTimeSchedule",
            "Répartition par jour (temps partiel)",
            { placeholder: "Ex. mardi au samedi, 4 h par jour, de 11 h à 15 h" },
            true,
          )}
        </div>
      )}
      {/* RH-004 : partie stagiaires du registre du personnel. */}
      {kind === "stage" && f("internTutor", "Tuteur du stage (nom, prénom)", {}, true)}
      {kind === "stage" && f("internPlace", "Lieu de présence", { placeholder: "Vide = cet établissement" })}
    </div>
  );
}

/** Rectification d'un contrat (v0.264) : poste en liste déroulante ; un poste de la liste impose sa classification HCR. */
export function RectifyPositionFields({
  initial,
}: {
  initial: { position: string; level: string | null; step: string | null; category: string };
}) {
  const [cls, setCls] = useState({
    position: initial.position,
    level: initial.level ?? "",
    step: initial.step ?? "",
    category: initial.category,
  });
  const locked = hcrPosition(cls.position);
  const pick = (v: string) => {
    const p = hcrPosition(v);
    setCls(p ? { position: v, level: p.level, step: p.step, category: p.category } : { ...cls, position: v });
  };
  return (
    <>
      <div className="sm:col-span-2">
        <Label htmlFor="r-position" required>
          Intitulé du poste
        </Label>
        <PositionSelect id="r-position" name="position" value={cls.position} onChange={pick} />
      </div>
      {locked ? (
        <>
          <input type="hidden" name="level" value={cls.level} />
          <input type="hidden" name="step" value={cls.step} />
          <input type="hidden" name="category" value={cls.category} />
          <p className="text-sm sm:col-span-2" data-position-locked>
            {locked.pole} · {CATEGORIES.find((c) => c.code === locked.category)?.label} · niveau-échelon {locked.level}-
            {locked.step} <span className="text-xs text-muted">(d&apos;après le poste, non modifiable)</span>
          </p>
        </>
      ) : (
        <>
          <div>
            <Label
              htmlFor="r-level"
              aide="La place du poste dans la grille des hôtels, cafés et restaurants, de 1 à 5. Avec l'échelon, elle fixe le salaire minimum."
            >
              Niveau HCR
            </Label>
            <Select
              id="r-level"
              name="level"
              value={cls.level}
              onChange={(e) => setCls({ ...cls, level: e.target.value })}
            >
              <option value="">—</option>
              {HCR_LEVELS.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label
              htmlFor="r-step"
              aide="L'expérience dans le niveau, de 1 à 3. Le bulletin de paie l'indique à côté du niveau."
            >
              Échelon
            </Label>
            <Select id="r-step" name="step" value={cls.step} onChange={(e) => setCls({ ...cls, step: e.target.value })}>
              <option value="">—</option>
              {HCR_STEPS.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="r-category" required>
              Catégorie
            </Label>
            <Select
              id="r-category"
              name="category"
              value={cls.category}
              onChange={(e) => setCls({ ...cls, category: e.target.value })}
            >
              {CATEGORIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </Select>
          </div>
        </>
      )}
    </>
  );
}

"use client";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { heuresSaisies } from "@/lib/format/heures-saisies";
import { useState } from "react";
import { Input, Label, Select } from "@/components/ui/primitives";
import { hourlyFromMonthly, monthlyFromHourly } from "@/lib/team/salary";
import { minimumHourlyOn } from "@/lib/team/minimum-wage";
import {
  CATEGORIES,
  CDD_REASONS,
  CONTRACT_KINDS,
  FIXED_TERM,
  HCR_LEVELS,
  HCR_POLES,
  HCR_POSITIONS,
  DIRIGEANT_ROLES,
  HCR_STEPS,
  MEAL_BENEFITS,
  hcrPosition,
  type ContractKind,
} from "@/lib/team/hr";

/**
 * Liste déroulante des postes (v0.264), groupés par pôle. Un poste hors liste déjà enregistré (contrat ancien) reste
 * proposé tel quel pour ne pas le perdre lors d'un avenant ou d'une rectification.
 */
export function PositionSelect({
  id,
  name,
  value,
  onChange,
  invalid,
  dirigeant = false,
}: {
  id: string;
  name: string;
  value: string;
  onChange: (v: string) => void;
  invalid?: boolean;
  /** Dirigeant non salarié : mandats (gérant, président…) au lieu des postes HCR. */
  dirigeant?: boolean;
}) {
  const roles: readonly string[] = DIRIGEANT_ROLES;
  const legacy = value && !hcrPosition(value) && !(dirigeant && roles.includes(value)) ? value : null;
  if (dirigeant)
    return (
      <Select
        id={id}
        name={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={invalid}
        data-position-select="dirigeant"
      >
        <option value="">Choisir le mandat…</option>
        {legacy && <option value={legacy}>{legacy} (actuel)</option>}
        {roles.map((r) => (
          <option key={r} value={r}>
            {r}
          </option>
        ))}
      </Select>
    );
  return (
    <Select
      id={id}
      name={name}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-invalid={invalid}
      data-position-select
    >
      <option value="">Choisir un poste…</option>
      {legacy && <option value={legacy}>{legacy} (poste actuel)</option>}
      {HCR_POLES.map((pole) => (
        <optgroup key={pole} label={pole}>
          {HCR_POSITIONS.filter((p) => p.pole === pole).map((p) => (
            <option key={p.label} value={p.label}>
              {p.label}
            </option>
          ))}
        </optgroup>
      ))}
    </Select>
  );
}

export type ContractValues = Partial<
  Record<
    | "kind"
    | "startDate"
    | "endDate"
    | "trialEndDate"
    | "position"
    | "level"
    | "step"
    | "category"
    | "weeklyHours"
    | "hourlyRateGross"
    | "monthlyGross"
    | "cddReason"
    | "replacedPerson"
    | "partTimeSchedule"
    | "internTutor"
    | "internPlace"
    | "mealBenefit"
    | "hireTime",
    string | null
  >
>;
const dec = (v: string | null | undefined) => (v ? String(Number(v)).replace(".", ",") : "");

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
  const [kind, setKind] = useState<string>(initial?.kind ?? "cdi");
  const [reason, setReason] = useState<string>(initial?.cddReason ?? "");
  const fixed = FIXED_TERM.includes(kind as ContractKind);
  // Poste choisi dans la liste : niveau, échelon et statut HCR préremplis (modifiables).
  const [cls, setCls] = useState({
    position: initial?.position ?? "",
    level: initial?.level ?? "",
    step: initial?.step ?? "",
    category: initial?.category ?? "employe",
  });
  const locked = hcrPosition(cls.position);
  const [proposed, setProposed] = useState("");
  const pickPosition = (v: string) => {
    const p = hcrPosition(v);
    setCls(p ? { position: v, level: p.level, step: p.step, category: p.category } : { ...cls, position: v });
    // Taux horaire prérempli au minimum (SMIC ou minimum HCR du niveau-échelon) s'il est vide ou encore celui proposé pour
    // le poste d'avant (C02-135) ; il reste modifiable.
    if (p && (!pay.hourlyRateGross.trim() || pay.hourlyRateGross === proposed)) {
      const start = (document.getElementById(`${prefix}k-startDate`) as HTMLInputElement | null)?.value ?? "";
      const m = minimumHourlyOn(p.level, p.step, /^\d{4}-\d{2}-\d{2}$/.test(start) ? start : today());
      if (m) {
        onPay("hourlyRateGross", fr(m.hourlyGross));
        setProposed(fr(m.hourlyGross));
      }
    }
  };
  // Salaire mensuel brut ⇄ taux horaire brut (FIN-PAYROLL-012) : remplir l'un calcule l'autre selon la durée hebdomadaire.
  const [pay, setPay] = useState({
    weeklyHours: dec(initial?.weeklyHours),
    hourlyRateGross: dec(initial?.hourlyRateGross),
    monthlyGross: dec(initial?.monthlyGross),
  });
  const raw = typedNumber;
  // Taux : zéros finaux retirés (12,0000 → 12 ; 11,8800 → 11,88) ; salaire : deux décimales.
  const fr = (v: string | null) =>
    v ? (v.split(".")[1]?.length === 4 ? v.replace(/0+$/, "").replace(/\.$/, "") : v).replace(".", ",") : "";
  const onPay = (k: "weeklyHours" | "hourlyRateGross" | "monthlyGross", v: string) => {
    const next = { ...pay, [k]: v };
    // Taux ou salaire saisi avant la durée : 35 h par défaut (affiché et modifiable), pour que le calcul se fasse aussitôt.
    if (k !== "weeklyHours" && v.trim() && !next.weeklyHours.trim()) next.weeklyHours = "35";
    const w = heuresSaisies(next.weeklyHours);
    if (k === "monthlyGross")
      next.hourlyRateGross = v.trim() ? fr(hourlyFromMonthly(raw(v), w)) || next.hourlyRateGross : "";
    else if (k === "hourlyRateGross")
      next.monthlyGross = v.trim() ? fr(monthlyFromHourly(raw(v), w)) || next.monthlyGross : "";
    else if (next.hourlyRateGross)
      next.monthlyGross = fr(monthlyFromHourly(raw(next.hourlyRateGross), w)) || next.monthlyGross;
    setPay(next);
  };
  const payField = (k: "weeklyHours" | "hourlyRateGross" | "monthlyGross", label: string, placeholder?: string) => (
    <div>
      <Label htmlFor={`${prefix}k-${k}`}>{label}</Label>
      <Input
        id={`${prefix}k-${k}`}
        name={prefix + k}
        value={pay[k]}
        onChange={(e) => onPay(k, e.target.value)}
        inputMode="decimal"
        placeholder={placeholder}
        aria-invalid={!!err(k)}
      />
      {err(k) && <p className="mt-1 text-xs text-danger">{err(k)}</p>}
    </div>
  );
  const err = (k: string) => errors[prefix + k] ?? errors[k];
  // Bouton « SMIC » : taux horaire minimum (SMIC ou minimum HCR du niveau et de l'échelon, le plus élevé) à la date de début.
  const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const applyMinimum = () => {
    const val = (k: string) =>
      (document.getElementById(`${prefix}k-${k}`) as HTMLInputElement | HTMLSelectElement | null)?.value ?? "";
    const start = /^\d{4}-\d{2}-\d{2}$/.test(val("startDate")) ? val("startDate") : today();
    const m = minimumHourlyOn(val("level"), val("step"), start);
    if (!m) return;
    onPay("hourlyRateGross", fr(m.hourlyGross));
    setProposed(fr(m.hourlyGross));
  };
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
        <Select
          id={`${prefix}k-kind`}
          name={prefix + "kind"}
          value={kind}
          onChange={(e) => {
            const next = e.target.value;
            // Dirigeant ⇄ salarié : le poste de l'autre liste ne convient plus.
            if ((next === "dirigeant") !== (kind === "dirigeant"))
              setCls({ ...cls, position: "", level: "", step: "" });
            setKind(next);
          }}
        >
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
      {f("startDate", "Date de début", { type: "date" }, true)}
      {f("hireTime", "Heure d'embauche (DPAE)", { type: "time" })}
      {fixed ? f("endDate", "Date de fin", { type: "date" }, true) : <div className="hidden" />}
      {f("trialEndDate", "Fin de la période d'essai", { type: "date" })}
      {locked ? (
        <>
          {/* v0.264 : poste de la liste → classification HCR imposée (zéro faute), envoyée en champs cachés. */}
          <input type="hidden" id={`${prefix}k-level`} name={prefix + "level"} value={cls.level} />
          <input type="hidden" id={`${prefix}k-step`} name={prefix + "step"} value={cls.step} />
          <input type="hidden" name={prefix + "category"} value={cls.category} />
          <div
            className="sm:col-span-2 grid gap-3 rounded-xl border border-border bg-surface-2/60 p-3 sm:grid-cols-4"
            data-position-locked
          >
            {[
              ["Pôle", locked.pole],
              ["Statut", CATEGORIES.find((c) => c.code === locked.category)?.label ?? ""],
              ["Niveau-échelon", `${locked.level}-${locked.step}`],
              ["Convention", "HCR (IDCC 1979)"],
            ].map(([l, v]) => (
              <div key={l}>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">{l}</p>
                <p className="text-sm font-semibold">{v}</p>
              </div>
            ))}
            <p className="text-xs text-muted sm:col-span-4">
              Rempli automatiquement d&apos;après le poste, non modifiable.
            </p>
          </div>
        </>
      ) : (
        <>
          <div>
            <Label
              htmlFor={`${prefix}k-level`}
              aide="La place du poste dans la grille des hôtels, cafés et restaurants, de 1 à 5. Avec l'échelon, elle fixe le salaire minimum."
            >
              Niveau HCR
            </Label>
            <Select
              id={`${prefix}k-level`}
              name={prefix + "level"}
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
              htmlFor={`${prefix}k-step`}
              aide="L'expérience dans le niveau, de 1 à 3. Le bulletin de paie l'indique à côté du niveau."
            >
              Échelon
            </Label>
            <Select
              id={`${prefix}k-step`}
              name={prefix + "step"}
              value={cls.step}
              onChange={(e) => setCls({ ...cls, step: e.target.value })}
            >
              <option value="">—</option>
              {HCR_STEPS.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor={`${prefix}k-category`}>Statut</Label>
            <Select
              id={`${prefix}k-category`}
              name={prefix + "category"}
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
      <div className="sm:col-span-2">
        <Label htmlFor={`${prefix}k-weeklyHours`} required>
          Heures du contrat par semaine
        </Label>
        <div className="flex flex-wrap items-center gap-2">
          {["35", "39", "42"].map((h) => (
            <button
              key={h}
              type="button"
              onClick={() => onPay("weeklyHours", h)}
              data-hours={h}
              className={`h-11 rounded-btn border px-4 text-sm font-semibold touch-manipulation ${heuresSaisies(pay.weeklyHours) === h ? "border-accent bg-accent text-white" : "border-border bg-surface text-fg hover:bg-surface-2"}`}
            >
              {h} h
            </button>
          ))}
          <Input
            id={`${prefix}k-weeklyHours`}
            name={prefix + "weeklyHours"}
            value={pay.weeklyHours}
            onChange={(e) => onPay("weeklyHours", e.target.value)}
            inputMode="decimal"
            placeholder="Autre"
            aria-label="Autre durée (heures par semaine)"
            aria-invalid={!!err("weeklyHours")}
            className="w-28"
          />
        </div>
        {err("weeklyHours") && <p className="mt-1 text-xs text-danger">{err("weeklyHours")}</p>}
      </div>
      <div>
        <div className="flex items-end justify-between gap-2">
          <Label htmlFor={`${prefix}k-hourlyRateGross`}>Taux horaire brut (€)</Label>
          <button
            type="button"
            onClick={applyMinimum}
            data-smic-button
            className="mb-1.5 rounded-full border border-accent/40 bg-accent-soft/50 px-2.5 py-0.5 text-xs font-semibold text-accent hover:bg-accent-soft touch-manipulation"
          >
            SMIC
          </button>
        </div>
        <Input
          id={`${prefix}k-hourlyRateGross`}
          name={prefix + "hourlyRateGross"}
          value={pay.hourlyRateGross}
          onChange={(e) => onPay("hourlyRateGross", e.target.value)}
          inputMode="decimal"
          aria-invalid={!!err("hourlyRateGross")}
        />
        {err("hourlyRateGross") && <p className="mt-1 text-xs text-danger">{err("hourlyRateGross")}</p>}
      </div>
      {payField("monthlyGross", "Salaire mensuel brut (€)")}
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

"use client";
/** Liste des postes et classification HCR d'un contrat. */
import { Label, Select } from "@/components/ui/primitives";
import {
  CATEGORIES,
  HCR_LEVELS,
  HCR_POLES,
  HCR_POSITIONS,
  DIRIGEANT_ROLES,
  HCR_STEPS,
  hcrPosition,
} from "@/lib/team/hr";
import type { Contrat } from "./contract-etat";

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

export function Classification({ c }: { c: Contrat }) {
  const { prefix, cls, setCls, locked } = c;
  return locked ? (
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
  );
}

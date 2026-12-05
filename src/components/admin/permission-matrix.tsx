import { Fragment } from "react";
import { MATRIX_ACTIONS, PERMISSION_MATRIX, isSensitivePermission, permissionLabel } from "@/lib/auth/permission-catalog";
import { DEFAULT_TEAMS } from "@/lib/team/hr";

/**
 * Matrice des accès (V2 §9) : une ligne par module, une colonne par action (voir, créer et modifier, valider,
 * supprimer, exporter, finances). Chaque case coche un droit vérifié côté serveur ; « — » = sans objet pour ce module.
 * `base` (droits du rôle) sert à signaler ce qui diffère du rôle.
 */
export function PermissionMatrix({ checked, base }: { checked: ReadonlySet<string>; base?: ReadonlySet<string> }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-border bg-surface shadow-xs">
      <table className="w-full min-w-[760px] border-collapse text-sm" data-permission-matrix>
        <thead>
          <tr className="border-b border-border bg-surface-2/60 text-left text-xs text-muted">
            <th scope="col" className="px-3 py-2 font-semibold">Module</th>
            {MATRIX_ACTIONS.map((a) => <th key={a.key} scope="col" className="px-2 py-2 text-center font-semibold">{a.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {PERMISSION_MATRIX.map((sec) => (
            <Fragment key={sec.section}>
              <tr><th colSpan={MATRIX_ACTIONS.length + 1} scope="colgroup" className="bg-bg px-3 pb-1 pt-3 text-left text-[11px] font-semibold uppercase tracking-wider text-muted">{sec.section}</th></tr>
              {sec.rows.map((r) => (
                <tr key={r.module} className="border-t border-border/70">
                  <th scope="row" className="px-3 py-2 text-left font-medium">{r.module}</th>
                  {MATRIX_ACTIONS.map((a) => {
                    const codes = r.cells[a.key] ?? [];
                    return (
                      <td key={a.key} className="px-2 py-1.5 text-center align-middle">
                        {!codes.length ? <span className="text-muted" aria-label="Sans objet">—</span> : (
                          <div className="flex flex-col items-center gap-1">
                            {codes.map((code) => {
                              const on = checked.has(code), differs = base ? on !== base.has(code) : false;
                              return (
                                <label key={code} title={permissionLabel(code)} data-permission={code}
                                  className={`inline-flex items-center gap-1 rounded-md px-1 ${differs ? "bg-accent-soft" : ""}`}>
                                  <input type="checkbox" name="permissions" value={code} defaultChecked={on} className="h-4 w-4 accent-[var(--accent)]" aria-label={`${r.module} : ${permissionLabel(code)}`} />
                                  {codes.length > 1 && <span className="max-w-24 truncate text-[10px] text-muted">{permissionLabel(code)}</span>}
                                  {isSensitivePermission(code) && <span className="text-[10px] text-warning" aria-hidden>●</span>}
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>
      <p className="border-t border-border px-3 py-2 text-[11px] text-muted"><span className="text-warning">●</span> droit sensible (consultation tracée). {base ? "Fond coloré : différent du rôle. " : ""}Survolez une case pour le détail du droit.</p>
    </div>
  );
}

/** Choix des services (équipes) couverts : aucune case = tous les services. */
export function TeamChecks({ value, known = [] }: { value: readonly string[]; known?: readonly string[] }) {
  const lower = new Set(value.map((v) => v.toLocaleLowerCase("fr")));
  const options = [...new Map([...DEFAULT_TEAMS, ...known].map((t) => [t.toLocaleLowerCase("fr"), t])).values()];
  const others = value.filter((v) => !options.some((o) => o.toLocaleLowerCase("fr") === v.toLocaleLowerCase("fr")));
  return (
    <fieldset>
      <legend className="text-[13px] font-medium">Services couverts <span className="font-normal text-muted">(aucune case = tous les services)</span></legend>
      <div className="mt-1.5 flex flex-wrap gap-3">
        {options.map((t) => (
          <label key={t} className="inline-flex items-center gap-1.5 text-sm" data-team={t}>
            <input type="checkbox" name="teams" value={t} defaultChecked={lower.has(t.toLocaleLowerCase("fr"))} className="accent-[var(--accent)]" />{t}
          </label>
        ))}
        <label className="inline-flex items-center gap-1.5 text-sm">Autre
          <input name="otherTeam" defaultValue={others.join(", ")} maxLength={80} placeholder="Pâtisserie, Room service" className="h-8 w-48 rounded-lg border border-border bg-field px-2 text-sm" />
        </label>
      </div>
    </fieldset>
  );
}

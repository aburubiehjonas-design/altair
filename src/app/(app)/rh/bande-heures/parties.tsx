/** Parties de la page Bande d'heures des RH (découpée au tour 127 de l'audit 360°, chantier 12). */
import { deNom } from "@/lib/format/lieu";
import { PhoneTable } from "@/components/ui/phone-table";
import Link from "next/link";
import { asBankDays, type HourBankEmployee } from "@/lib/services/team/hour-bank";
import { fmtHours } from "@/lib/team/planning";
import { frDate, frShort } from "@/lib/team/rh";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, tableClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { correctBankAction, deleteBankAdjustmentAction, reportBankAction } from "../actions";

export const signed = (m: number) => (m === 0 ? "0 h" : `${m > 0 ? "+" : "−"}${fmtHours(Math.abs(m))}`);
const tone = (m: number) => (Math.abs(m) < 30 ? "text-fg" : m > 0 ? "text-ok" : "text-ko");
const inDays = (m: number) => {
  const d = asBankDays(m);
  return d.days ? `${d.days} j${d.minutes ? ` ${fmtHours(d.minutes)}` : ""}` : "";
};
/** Heures saisissables (« 17 », « -6 », « 1h30 ») à partir de minutes. */
const asInput = (m: number) =>
  `${m < 0 ? "-" : ""}${Math.floor(Math.abs(m) / 60)}${Math.abs(m) % 60 ? `h${String(Math.abs(m) % 60).padStart(2, "0")}` : ""}`;
const btn = "inline-flex h-8 whitespace-nowrap items-center rounded-full px-3 text-xs font-semibold";

/** L'année affichée, gardée dans chaque lien quand ce n'est pas l'année en cours. */
const anneeDansLien = (past: boolean, year: number) => (past ? `&annee=${year}` : "");

/** Solde de chacun aujourd'hui et en fin d'année, avec les gestes possibles. */
export function Tableau({
  est,
  list,
  year,
  asOf,
  past,
  canManage,
  cherche,
}: {
  est: string;
  list: HourBankEmployee[];
  year: number;
  asOf: string;
  past: boolean;
  canManage: boolean;
  /** Nom cherché, gardé quand on ouvre une ligne. */
  cherche: string;
}) {
  const yq = anneeDansLien(past, year);
  const link = (id: string, action: string) =>
    `/rh/bande-heures?e=${est}&salarie=${id}&action=${action}${yq}${cherche ? `&q=${encodeURIComponent(cherche)}` : ""}#panneau`;
  return (
    <div className="overflow-x-auto">
      <PhoneTable className={tableClass} data-rh-bank>
        <thead>
          <tr>
            <th>Salarié</th>
            <th className="!text-right">Contrat</th>
            <th className="!text-right">Solde au {frShort(asOf)}</th>
            <th className="!text-right">{past ? `Fin ${year}, après report` : "Avec le planning de l'année"}</th>
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((e) => {
            const yearEnd = e.projected - (e.reportedOut ?? 0);
            return (
              <tr key={e.id} data-bank-row={e.name}>
                <td>
                  <Link
                    href={`/planning/bande-heures?e=${est}&salarie=${e.id}${yq}`}
                    className="font-medium hover:underline"
                  >
                    {e.name}
                  </Link>
                  {e.opening !== 0 && (
                    <span className="block text-xs text-muted">
                      dont {signed(e.opening)} reporté de {year - 1}
                    </span>
                  )}
                  {e.reportedOut !== null && (
                    <span className="block text-xs text-navy-2" data-reported>
                      {signed(e.reportedOut)} reporté sur {year + 1}
                    </span>
                  )}
                </td>
                <td className="num text-right">{e.contractMinutes ? fmtHours(e.contractMinutes) : "—"}</td>
                <td className={cn("num text-right font-semibold", tone(e.balance))} data-balance>
                  {signed(e.balance)}
                  {inDays(e.balance) && <span className="font-normal text-muted"> ({inDays(e.balance)})</span>}
                </td>
                <td className={cn("num text-right font-semibold", tone(yearEnd))} data-year-end>
                  {Math.abs(yearEnd) < 30 ? "0 h ✓" : signed(yearEnd)}
                </td>
                <td className="col-span-full whitespace-nowrap text-right">
                  {canManage && (
                    <span className="inline-flex gap-2">
                      <Link
                        href={link(e.id, "corriger")}
                        className={`${btn} border border-border bg-surface hover:bg-surface-2`}
                      >
                        Corriger
                      </Link>
                      {Math.abs(yearEnd) >= 30 && e.reportedOut === null && (
                        <Link href={link(e.id, "reporter")} className={`${btn} bg-accent text-white`}>
                          Reporter sur {year + 1}
                        </Link>
                      )}
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </PhoneTable>
    </div>
  );
}

/** Corriger le compteur d'un salarié ou reporter son solde. */
export function Panneau({
  est,
  sel,
  mode,
  year,
  past,
  today,
}: {
  est: string;
  sel: HourBankEmployee;
  mode: "reporter" | "corriger";
  year: number;
  past: boolean;
  today: string;
}) {
  const yq = anneeDansLien(past, year);
  const yearEnd = sel.projected - (sel.reportedOut ?? 0);
  return (
    <div id="panneau" className="mt-4 rounded-tile border border-border bg-surface-2/40 p-4" data-bank-panel={mode}>
      {mode === "reporter" ? (
        <>
          <p className="mb-2 font-semibold">Reporter le solde {deNom(sel.name)}</p>
          <div className="mb-3 flex flex-wrap gap-2 text-sm">
            <span className="rounded-btn border-2 border-accent px-3 py-1.5 font-semibold">
              Reporter {signed(yearEnd)} sur {year + 1}
            </span>
            <Link
              href={`/rh/bande-heures?e=${est}${yq}`}
              className="rounded-btn border border-border px-3 py-1.5 hover:bg-surface-2"
            >
              Garder pour {year} (à poser en RB)
            </Link>
          </div>
          <ActionForm
            action={reportBankAction}
            hidden={{ establishmentId: est, employeeId: sel.id, year: String(year) }}
            submit="Enregistrer"
            className="flex flex-wrap items-end gap-3"
          >
            <div>
              <Label htmlFor="r-h" required>
                Heures reportées
              </Label>
              <Input id="r-h" name="hours" defaultValue={asInput(yearEnd)} className="w-28" />
            </div>
            <div className="min-w-[min(16rem,100%)] flex-1">
              <Label htmlFor="r-m" required>
                Motif
              </Label>
              <Input id="r-m" name="reason" maxLength={300} placeholder="Ex. rush des fêtes" />
            </div>
          </ActionForm>
        </>
      ) : (
        <>
          <p className="mb-2 font-semibold">Corriger le compteur {deNom(sel.name)}</p>
          <ActionForm
            action={correctBankAction}
            hidden={{ establishmentId: est, employeeId: sel.id }}
            submit="Enregistrer"
            reset
            className="flex flex-wrap items-end gap-3"
          >
            <div>
              <Label htmlFor="c-h" required>
                Heures (+ ajoute, − retire)
              </Label>
              <Input id="c-h" name="hours" placeholder="+3 ou -1h30" className="w-36" />
            </div>
            <div>
              <Label htmlFor="c-d">Date</Label>
              <Input id="c-d" name="date" type="date" defaultValue={past ? `${year}-12-31` : today} />
            </div>
            <div className="min-w-[min(16rem,100%)] flex-1">
              <Label htmlFor="c-m" required>
                Motif
              </Label>
              <Input id="c-m" name="reason" maxLength={300} placeholder="Ex. heures du bulletin de novembre" />
            </div>
          </ActionForm>
        </>
      )}
      {sel.adjustments.length > 0 && (
        <ul className="mt-4 divide-y divide-border text-sm" data-bank-adjustments>
          {sel.adjustments.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                {a.kind === "report" ? `Report sur ${year + 1}` : `Correction du ${frDate(a.effectiveDate)}`} ·{" "}
                <b>{signed(a.minutes)}</b> · {a.reason}
              </span>
              <ActionForm
                action={deleteBankAdjustmentAction}
                hidden={{ id: a.id }}
                submit="Annuler"
                confirm="Annuler cette ligne ? Ses heures sont retirées du compteur du salarié. Pour la remettre, il faudra la saisir à nouveau."
                buttonClass={`${btn} text-ko`}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

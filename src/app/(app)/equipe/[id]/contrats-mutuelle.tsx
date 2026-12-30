/** Mutuelle et indemnités de transport du salarié. */
import { PhoneTable } from "@/components/ui/phone-table";
import Link from "next/link";
import { Bus, Plus, ShieldPlus } from "lucide-react";
import { contractKindLabel } from "@/lib/team/hr";
import { DISPENSE_REASONS, employerShareLow } from "@/lib/team/coverage";
import { periodOf, transportLabel } from "@/lib/services/team/employee-file";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Input, Label } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { deleteCoverageAction, deleteTransportAction, endCoverageAction, endTransportAction } from "../fiche-actions";
import { EmptyRows, Section, pillButton, softTable } from "./fiche-parts";
import { type DonneesContrats, day, eur, iconBtn } from "./contrats-donnees";
/** « Arrêter » une mutuelle ou une indemnité à un dernier jour choisi, sans effacer les mois passés (C02-070). */
function EndForm({
  id,
  action,
  startDate,
  endDate,
  today,
}: {
  id: string;
  action: typeof endTransportAction;
  startDate: string;
  endDate: string | null;
  today: string;
}) {
  return (
    <details className="text-xs">
      <summary className={cn(iconBtn, "w-fit cursor-pointer")}>Arrêter</summary>
      <ActionForm
        action={action}
        hidden={{ id }}
        submit="Confirmer"
        className="mt-2 flex flex-wrap items-end justify-end gap-2"
        buttonClass={iconBtn}
      >
        <div className="text-left">
          <Label htmlFor={`fin-${id}`}>Dernier jour</Label>
          <Input
            id={`fin-${id}`}
            name="lastDay"
            type="date"
            required
            min={startDate}
            max={endDate ?? undefined}
            defaultValue={today < startDate ? startDate : today}
          />
        </div>
      </ActionForm>
    </details>
  );
}

/** Mutuelles et dispenses, par période. */
export function Mutuelle({ v }: { v: DonneesContrats }) {
  const { current, canManage, canSeePay, today, base, rootOf, editable, period, covShown, contractLabel } = v;
  return (
    <Section
      id="mutuelle"
      icon={<ShieldPlus />}
      title="Mutuelle"
      action={
        editable ? (
          <Link href={`${base}&fenetre=mutuelle`} scroll={false} className={pillButton}>
            Ajouter une mutuelle ou une dispense
          </Link>
        ) : undefined
      }
    >
      <nav aria-label="Période de la mutuelle" className="mb-4 inline-flex rounded-full bg-surface-2 p-1">
        {(
          [
            ["en_cours", "Contrat en cours"],
            ["futur", "Contrat futur"],
            ["passe", "Contrat passé"],
          ] as const
        ).map(([k, l]) => (
          <Link
            key={k}
            href={`${base}&mutuelle=${k}#mutuelle`}
            scroll={false}
            aria-current={period === k ? "page" : undefined}
            className={cn(
              "rounded-full px-4 py-2 text-sm",
              period === k ? "bg-surface font-semibold text-fg shadow-xs" : "font-medium text-muted hover:text-fg",
            )}
          >
            {l}
          </Link>
        ))}
      </nav>
      <div className="overflow-x-auto">
        <PhoneTable className={softTable}>
          <thead>
            <tr>
              <th>Contrat de travail</th>
              <th>Mutuelle</th>
              <th>Cotisation mensuelle</th>
              <th>Période de couverture</th>
              {editable && (
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {covShown.map((c) => (
              <tr key={c.id}>
                <td className="font-medium">{contractLabel(c.contractId)}</td>
                <td>
                  {c.kind === "dispense" ? (
                    <>
                      <Badge tone="warning">Dispense</Badge>
                      <span className="mt-1 block text-xs text-muted">
                        {DISPENSE_REASONS.find((r) => r.code === c.dispenseReason)?.label}
                      </span>
                    </>
                  ) : (
                    c.insurer
                  )}
                </td>
                <td className="num text-xs">
                  {c.kind === "dispense" ? (
                    "-"
                  ) : c.employerShare || c.employeeShare ? (
                    <>
                      Employeur : {eur(c.employerShare) ?? "Non renseigné"}
                      <br />
                      Salarié : {eur(c.employeeShare) ?? "Non renseigné"}
                      {employerShareLow(c) && (
                        <span className="mt-1 block text-warning">
                          Part employeur sous la moitié : à vérifier avec votre comptable.
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-muted">{canManage || canSeePay ? "Non renseigné" : "Réservé à la paie"}</span>
                  )}
                </td>
                <td className="text-xs">
                  du {day(c.startDate)}
                  {c.endDate ? ` au ${day(c.endDate)}` : ""}
                </td>
                {editable && (
                  <td className="text-right">
                    <div className="flex flex-wrap items-start gap-1.5 md:justify-end">
                      {periodOf(c, today) === "en_cours" && c.endDate !== today && (
                        <EndForm
                          id={c.id}
                          action={endCoverageAction}
                          startDate={c.startDate}
                          endDate={c.endDate}
                          today={today}
                        />
                      )}
                      <ActionForm
                        action={deleteCoverageAction}
                        hidden={{ id: c.id }}
                        submit="Supprimer"
                        confirm="Supprimer cette ligne de mutuelle, y compris pour les mois passés ? Pour un changement de mutuelle, utilisez « Arrêter »."
                        className="space-y-0"
                        buttonClass={iconBtn}
                      />
                    </div>
                  </td>
                )}
              </tr>
            ))}
            {!covShown.length && period === "en_cours" && current && (
              <tr>
                <td className="font-medium">
                  {contractKindLabel(current.kind)}
                  <span className="block text-xs text-muted">du {day(rootOf(current).startDate)}</span>
                </td>
                <td className="text-muted">Non renseigné</td>
                <td className="text-muted">Non renseigné</td>
                <td className="text-muted">Non renseigné</td>
                {editable && <td />}
              </tr>
            )}
          </tbody>
        </PhoneTable>
        {!covShown.length && !(period === "en_cours" && current) && (
          <EmptyRows
            title={
              period === "futur"
                ? "Aucune couverture à venir"
                : period === "passe"
                  ? "Aucune couverture passée"
                  : "Aucun contrat en cours"
            }
          />
        )}
      </div>
    </Section>
  );
}

/** Indemnités de transport mensuelles. */
export function Transport({ v }: { v: DonneesContrats }) {
  const { today, transports, base, editable } = v;
  return (
    <Section
      id="transport"
      icon={<Bus />}
      title="Indemnités de transport mensuelles"
      action={
        editable ? (
          <Link href={`${base}&fenetre=transport`} scroll={false} className={pillButton}>
            <Plus className="h-4 w-4" aria-hidden /> Ajouter
          </Link>
        ) : undefined
      }
    >
      <div className="overflow-x-auto">
        <PhoneTable className={softTable}>
          <thead>
            <tr>
              <th>Nom du dispositif</th>
              <th>Montant mensuel pris en charge par l&apos;employeur</th>
              <th>Période d&apos;application</th>
              <th>État du dispositif</th>
              {editable && (
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {transports.map((t) => {
              const p = periodOf(t, today);
              return (
                <tr key={t.id}>
                  <td className="font-medium">
                    {t.label || transportLabel(t.kind)}
                    {t.label && <span className="block text-xs text-muted">{transportLabel(t.kind)}</span>}
                  </td>
                  <td className={t.monthlyAmount ? "num" : "text-xs text-muted"}>
                    {eur(t.monthlyAmount) ?? "Réservé à la paie"}
                  </td>
                  <td className="text-xs">
                    du {day(t.startDate)}
                    {t.endDate ? ` au ${day(t.endDate)}` : ""}
                  </td>
                  <td>
                    <Badge tone={p === "en_cours" ? "success" : p === "futur" ? "info" : "neutral"}>
                      {p === "en_cours" ? "En cours" : p === "futur" ? "À venir" : "Terminé"}
                    </Badge>
                  </td>
                  {editable && (
                    <td className="text-right">
                      <div className="flex flex-wrap items-start gap-1.5 md:justify-end">
                        {periodOf(t, today) === "en_cours" && t.endDate !== today && (
                          <EndForm
                            id={t.id}
                            action={endTransportAction}
                            startDate={t.startDate}
                            endDate={t.endDate}
                            today={today}
                          />
                        )}
                        <ActionForm
                          action={deleteTransportAction}
                          hidden={{ id: t.id }}
                          submit="Supprimer"
                          confirm="Supprimer cette indemnité, y compris des mois passés ? Pour l'arrêter sans toucher au passé, utilisez « Arrêter »."
                          className="space-y-0"
                          buttonClass={iconBtn}
                        />
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </PhoneTable>
        {!transports.length && <EmptyRows title="Aucune indemnité de transport" />}
      </div>
    </Section>
  );
}

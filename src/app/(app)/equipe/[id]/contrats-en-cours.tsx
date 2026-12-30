/** Le contrat en cours, à venir ou terminé, avec ses actions. */

import Link from "next/link";
import { Eye, FileText, MinusCircle, MoreHorizontal, Pencil } from "lucide-react";
import { mondayOf } from "@/lib/team/planning";
import { pluriel } from "@/lib/format/pluriel";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, buttonClass } from "@/components/ui/primitives";
import { clearPlanningAfterExitAction } from "../actions";
import { AddContractForm } from "../contract-forms";
import { KeyValues, Menu, Section, pillButton } from "./fiche-parts";
import { type Contract, type DonneesContrats, day, shortDay, contractRows } from "./contrats-donnees";
/** Ce qu'on peut faire sur ce contrat, selon ses droits. */
function ActionsContrat({ v, shown }: { v: DonneesContrats; shown: Contract }) {
  const { current, canManage, base, editable, real, isLast } = v;
  return (
    <Menu
      label="Actions"
      icon={<MoreHorizontal className="h-4 w-4" aria-hidden />}
      testId="contrat-actions"
      items={[
        { href: `${base}&fenetre=detail&contrat=${shown.id}`, label: "Afficher le détail", icon: <Eye /> },
        ...(editable && current
          ? [
              { href: `${base}&fenetre=changement`, label: "Déclarer un changement", icon: <Pencil /> },
              {
                href: `${base}&fenetre=terminer`,
                label: "Terminer le contrat",
                icon: <MinusCircle />,
                danger: true,
              },
            ]
          : []),
        // v0.289 : erreur de saisie (date, poste, salaire…) corrigée sans avenant, tant que le contrat n'est pas signé.
        ...(canManage
          ? [
              {
                href: `${base}&fenetre=corriger&contrat=${shown.id}`,
                label: "Corriger la saisie",
                icon: <Pencil />,
              },
            ]
          : []),
        ...(canManage && isLast(shown)
          ? [
              {
                href: `${base}&fenetre=supprimer&contrat=${shown.id}`,
                label: "Supprimer (saisi par erreur)",
                icon: <MinusCircle />,
                danger: true,
              },
            ]
          : []),
        // v0.283 : contrat déjà terminé à une date à venir → le suivant se saisit dès maintenant.
        ...(canManage && current && real?.endDate
          ? [{ href: `${base}&fenetre=nouveau`, label: "Nouveau contrat après celui-ci", icon: <Pencil /> }]
          : []),
      ]}
    />
  );
}

/** Shifts et absences restés au planning après le dernier jour, réglés d'un geste (tour 186). */
function PlanningApresDepart({ v }: { v: DonneesContrats }) {
  if (!v.left) return null;
  const { lastDay, shifts, absences } = v.left;
  const what = [
    shifts && pluriel(shifts.count, "shift"),
    absences && pluriel(absences.count, "jour d'absence", "jours d'absence"),
  ].filter(Boolean);
  const first = [shifts?.first, absences?.first].filter((d) => !!d).sort()[0]!;
  return (
    <div className="mb-4 max-w-3xl space-y-2" data-planning-apres-depart>
      <Alert tone="warning" title={`Encore ${what.join(" et ")} au planning après le ${day(lastDay)}`}>
        Un clic rend les shifts à venir « à pourvoir », pour les confier à quelqu&apos;un d&apos;autre, et retire les
        absences.{" "}
        <Link href={`/planning?semaine=${mondayOf(first)}`} className="font-semibold underline">
          Ouvrir la première semaine
        </Link>
      </Alert>
      <ActionForm
        action={clearPlanningAfterExitAction}
        hidden={{ employeeId: v.e.id }}
        submit="Libérer ces jours au planning"
        buttonClass={buttonClass("secondary", "md")}
      />
    </div>
  );
}

/** Salarié sorti des effectifs : shifts restés au planning, documents de sortie et réembauche. */
function ApresDepart({ v }: { v: DonneesContrats }) {
  const { e, gear } = v;
  return (
    <div className="max-w-3xl space-y-4" data-after-exit>
      <p className="text-sm text-muted">
        Le dernier contrat est terminé et le salarié est sorti des effectifs. Les shifts et absences restés au planning
        après cette date ne comptent ni dans la paie ni dans les congés, sauf un shift pointé ou validé.
      </p>
      <PlanningApresDepart v={v} />
      {gear && (
        <Alert tone="warning" title="Équipements à récupérer">
          <span data-gear-to-return>{gear.titles.join(", ")}.</span>{" "}
          <Link
            href={`/administratif/securite?e=${gear.establishmentId}#equipements`}
            className="font-semibold underline"
          >
            Noter le retour
          </Link>
        </Alert>
      )}
      <Link href={`/equipe/${e.id}?onglet=documents&fenetre=generer`} className={pillButton}>
        <FileText className="h-4 w-4" aria-hidden /> Préparer les documents de sortie
      </Link>
      <details data-new-contract>
        <summary className="cursor-pointer text-sm font-medium text-accent hover:underline">
          Réembaucher avec un nouveau contrat
        </summary>
        <div className="mt-4">
          <AddContractForm employeeId={e.id} rouvrir={!!e.userId} />
        </div>
      </details>
    </div>
  );
}

/** Le contrat en cours, celui à venir, ou le formulaire du premier contrat. */
export function ContratEnCours({ v }: { v: DonneesContrats }) {
  const { e, contracts, current, canManage, canSeePay, rootOf, upcoming, shown, real } = v;
  return (
    <Section
      icon={<FileText />}
      title={
        current
          ? "Contrat en cours"
          : upcoming
            ? `Contrat à venir · à partir du ${day(rootOf(upcoming).startDate)}`
            : "Aucun contrat en cours"
      }
      action={shown ? <ActionsContrat v={v} shown={shown} /> : undefined}
    >
      {shown && <PlanningApresDepart v={v} />}
      {shown ? (
        <KeyValues
          rows={[
            ...contractRows(
              { ...shown, endDate: real!.endDate, endReason: real!.endReason },
              rootOf(shown).startDate,
              canSeePay,
            ),
            ...(real!.next
              ? [["Avenant à venir", `À partir du ${shortDay(real!.next.startDate)}`] as [string, React.ReactNode]]
              : []),
          ]}
        />
      ) : canManage && contracts.length > 0 && e.archivedAt ? (
        <ApresDepart v={v} />
      ) : canManage ? (
        <div className="max-w-3xl" data-new-contract>
          <p className="mb-4 text-sm text-muted">
            {contracts.length
              ? "Le dernier contrat est terminé. Saisissez un nouveau contrat pour une réembauche."
              : "Saisissez le premier contrat : il sert au planning, à la paie, à la DPAE et aux documents."}
          </p>
          <AddContractForm employeeId={e.id} />
        </div>
      ) : (
        <p className="text-sm text-muted">Aucun contrat en cours.</p>
      )}
    </Section>
  );
}

/** Compteurs de congés : le tableau, une ligne par salarié. */
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import Link from "next/link";
import { LEAVE_RULES_NOTE, LEAVE_UNITS, fmtRestHours } from "@/lib/team/leave";
import { Card, buttonClass, tableClass } from "@/components/ui/primitives";
import { PHONE_CARDS_TROIS, vide } from "@/components/ui/phone-cards";
import { cn } from "@/components/ui/cn";
import { Days, noPrev, type Compteurs } from "./conges-commun";

export function TableauConges({ rows }: { rows: Compteurs }) {
  // Un seul restaurant affiché : son nom est déjà dans le filtre, la colonne ne dirait que lui (C02-204).
  const several = new Set(rows.map((r) => r.employee.establishment)).size > 1;
  const anyRc = rows.some((r) => r.rc.shown);
  const unitLabel = (u: string) => LEAVE_UNITS.find((x) => x.code === u)?.label.toLowerCase() ?? u;
  return (
    <Card>
      <div className="overflow-x-auto">
        <table
          className={cn(tableClass, PHONE_CARDS_TROIS, "md:max-xl:[&_td]:px-1.5 md:max-xl:[&_th]:px-1.5")}
          data-leave-table
        >
          <thead>
            <tr>
              <th>Collaborateur</th>
              {several && <th className="md:max-xl:hidden">Établissement</th>}
              <th className="md:max-xl:hidden">Équipe</th>
              <th className="border-l border-border">Acquis N-1</th>
              <th>Pris N-1</th>
              <th>Solde N-1</th>
              <th className="border-l border-border">Acquis N</th>
              <th>Pris N</th>
              <th>Solde N</th>
              <th className="border-l border-border">Solde total</th>
              <th>Posés à venir</th>
              {anyRc && <th className="border-l border-border">Repos comp.</th>}
              <th>
                <span className="sr-only">Détail</span>
              </th>
            </tr>
          </thead>
          <tbody>{rows.map((r) => ligneCompteur(r, several, anyRc))}</tbody>
        </table>
      </div>
      <MotsDuTableau
        mots={{
          "Acquis N-1": "Les jours gagnés pendant l'année de congés précédente.",
          "Solde N-1": "Ce qu'il en reste. Ces jours sont utilisés en premier.",
          "Acquis N": "Les jours gagnés depuis le début de l'année de congés en cours.",
          "Solde N": "Ce qu'il reste des jours de l'année en cours.",
          "Posés à venir": "Les congés déjà inscrits au planning après aujourd'hui.",
        }}
      />
      <p className="mt-3 text-xs text-muted">
        Unité : {[...new Set(rows.map((r) => unitLabel(r.settings.cpUnit)))].join(", ")}. Les CP pris s&apos;imputent
        d&apos;abord sur N-1, puis sur N. « Posés à venir » : CP au planning après aujourd&apos;hui, avec le solde
        prévisionnel. {LEAVE_RULES_NOTE}
      </p>
    </Card>
  );
}

/** Une ligne du tableau. Une fonction, pas un composant : le tableau en fiches du téléphone lit ses cellules. */
function ligneCompteur(r: Compteurs[number], several: boolean, anyRc: boolean) {
  return (
    <tr key={r.employee.id} data-leave-row={r.employee.id}>
      <td className="case-titre">
        <Link href={`/equipe/${r.employee.id}`} className="text-accent underline-offset-2 hover:underline">
          {r.employee.name}
        </Link>
        {/* Tablette : ces deux colonnes passent sous le nom, le tableau tient dans l'écran (C02-194). */}
        <span className="hidden text-xs text-muted md:max-xl:block">
          {[several && r.employee.establishment, r.employee.team].filter(Boolean).join(" · ")}
        </span>
      </td>
      {several && (
        <td data-label="Établissement" className="md:max-xl:hidden">
          {r.employee.establishment}
        </td>
      )}
      <td data-label="Équipe" className="case-large md:max-xl:hidden">
        {r.employee.team}
      </td>
      {!r.cp.eligible ? (
        <td colSpan={8} className="border-l border-border text-xs text-muted case-pleine">
          Non concerné (
          {r.contractKind === "extra"
            ? "extra : indemnité de 10 % versée avec chaque contrat"
            : r.contractKind
              ? "stage ou dirigeant"
              : "aucun contrat enregistré"}
          )
        </td>
      ) : (
        <>
          <td className={cn("border-l border-border", vide(noPrev(r.cp)))} data-label="Acquis N-1">
            <Days v={r.cp.acquiredPrev} />
          </td>
          <td className={vide(noPrev(r.cp))} data-label="Pris N-1">
            <Days v={r.cp.takenPrev} />
          </td>
          <td className={vide(noPrev(r.cp))} data-label="Solde N-1">
            <Days v={r.cp.balancePrev} />
            {r.cp.toConfirm && <span className="block text-xs text-warning">à confirmer</span>}
          </td>
          <td className="border-l border-border" data-label="Acquis N">
            <Days v={r.cp.acquiredCur} />
          </td>
          <td data-label="Pris N">
            <Days v={r.cp.takenCur} />
          </td>
          <td data-label="Solde N">
            <Days v={r.cp.balanceCur} />
          </td>
          <td className="border-l border-border" data-label="Solde total">
            <Days v={r.cp.total} strong />
          </td>
          <td data-label="Posés à venir" className={cn("case-large", vide(r.cp.upcoming === "0.00"))}>
            {r.cp.upcoming !== "0.00" ? (
              <span className="text-muted">
                <Days v={r.cp.upcoming} /> → <Days v={r.cp.projected} />
              </span>
            ) : (
              "—"
            )}
          </td>
        </>
      )}
      {anyRc && (
        <td className="border-l border-border tabular-nums" data-label="Repos comp.">
          {r.rc.shown ? (
            <span className={cn(r.rc.balanceMin < 0 && "font-semibold text-danger")}>
              {fmtRestHours(r.rc.balanceMin)}
            </span>
          ) : (
            "—"
          )}
        </td>
      )}
      <td className="case-pleine">
        <Link
          href={`/equipe/conges/${r.employee.id}`}
          className={buttonClass("secondary", "sm") + " whitespace-nowrap"}
          aria-label={`Voir le détail : ${r.employee.name}`}
        >
          Voir le détail
        </Link>
      </td>
    </tr>
  );
}

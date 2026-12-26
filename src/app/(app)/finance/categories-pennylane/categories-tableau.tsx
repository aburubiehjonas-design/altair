/** Page Catégories Pennylane : le poste ALTAIR de chaque catégorie. */
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { PhoneTable } from "@/components/ui/phone-table";
import { Money, formatEUR } from "@/lib/finance";
import { CATEGORY_TARGETS, SPREAD_MONTHS, spreadLabel } from "@/lib/pennylane/categories";
import { Badge, Card, CardTitle, Select, tableClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { setCategorySpreadAction, setCategoryTargetAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";
import { frDate, targetLabel, type Apercu } from "./categories-commun";

type Ligne = Apercu["rows"][number];

export function CorrespondanceCategories({
  rows,
  since,
  canClassify,
}: {
  rows: Ligne[];
  since: string;
  canClassify: boolean;
}) {
  return (
    <Card data-section="pennylane-categories">
      <CardTitle
        hint={`Montants HT des factures fournisseurs et montants des opérations bancaires depuis le ${frDate(since)}. « Automatique » : rangée d'après le nom de la catégorie.`}
      >
        Correspondance des catégories
      </CardTitle>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">Aucune catégorie lue pour l&apos;instant.</p>
      ) : (
        <div className="overflow-x-auto">
          <PhoneTable className={tableClass}>
            <thead>
              <tr>
                <th>Catégorie Pennylane</th>
                <th className="text-right">Factures (HT)</th>
                <th className="text-right">Opérations bancaires</th>
                <th>Poste ALTAIR</th>
                <th>Étalement</th>
                {canClassify && (
                  <th>
                    <span className="sr-only">Modifier</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>{rows.map((r) => ligneCategorie(r, canClassify))}</tbody>
          </PhoneTable>
          <MotsDuTableau
            mots={{
              "Poste ALTAIR": "La ligne du bénéfice où ALTAIR range ces factures : marchandises, loyer, énergie…",
              Étalement:
                "Sur combien de mois répartir la facture. Exemple : une assurance payée une fois par an se répartit sur 12 mois.",
            }}
          />
        </div>
      )}
    </Card>
  );
}

/** Une ligne du tableau. Une fonction, pas un composant : `PhoneTable` lit directement ses lignes et ses cellules. */
function ligneCategorie(r: Ligne, canClassify: boolean) {
  return (
    <tr key={r.key} data-category={r.key}>
      <td>{r.label}</td>
      <td className="num text-right">
        {r.invoices ? (
          <>
            {formatEUR(Money.of(r.invoicesHt))}
            <span className="block text-xs text-muted">{pluriel(r.invoices, "facture")}</span>
          </>
        ) : (
          "—"
        )}
      </td>
      <td className="num text-right">
        {r.transactions ? (
          <>
            {formatEUR(Money.of(r.transactionsAmount))}
            <span className="block text-xs text-muted">{pluriel(r.transactions, "opération")}</span>
          </>
        ) : (
          "—"
        )}
      </td>
      <td>
        {r.uncategorized ? (
          <Badge tone="warning">Non catégorisé : à catégoriser dans Pennylane</Badge>
        ) : r.target === null ? (
          <Badge tone="warning">À ranger</Badge>
        ) : (
          <>
            {targetLabel(r.target)}{" "}
            <Badge tone={r.origin === "manual" ? "info" : "neutral"}>
              {r.origin === "manual" ? "choisi" : "automatique"}
            </Badge>
          </>
        )}
      </td>
      <td>
        <EtalementCategorie r={r} canClassify={canClassify} />
      </td>
      {canClassify && <td>{!r.uncategorized && <ChoixPoste r={r} />}</td>}
    </tr>
  );
}

function EtalementCategorie({ r, canClassify }: { r: Ligne; canClassify: boolean }) {
  return canClassify &&
    !r.uncategorized &&
    r.target !== null &&
    r.target !== "food" &&
    r.target !== "beverage" &&
    r.target !== "payroll" &&
    r.target !== "ignore" ? (
    <ActionForm
      action={setCategorySpreadAction}
      hidden={{ label: r.label }}
      submit="OK"
      className="flex items-center gap-2 space-y-0"
      buttonClass="h-8 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-2.5 text-xs"
    >
      <Select
        name="months"
        aria-label={`Étalement des factures ${r.label}`}
        defaultValue={String(r.spread)}
        className="h-8 text-xs"
      >
        {SPREAD_MONTHS.map((m) => (
          <option key={m} value={m}>
            {spreadLabel(m)}
          </option>
        ))}
      </Select>
    </ActionForm>
  ) : (
    <span className="text-xs text-muted">{r.spread > 1 ? spreadLabel(r.spread) : "—"}</span>
  );
}

function ChoixPoste({ r }: { r: Ligne }) {
  return (
    <ActionForm
      action={setCategoryTargetAction}
      hidden={{ label: r.label }}
      submit="OK"
      className="flex items-center gap-2 space-y-0"
      buttonClass="h-8 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-2.5 text-xs"
    >
      <Select
        name="target"
        aria-label={`Poste ALTAIR pour ${r.label}`}
        defaultValue={r.origin === "manual" ? (r.target ?? "none") : "auto"}
        className="h-8 text-xs"
      >
        <option value="auto">
          Automatique
          {r.suggested ? ` (${targetLabel(r.suggested)})` : " (aucun poste trouvé)"}
        </option>
        {CATEGORY_TARGETS.map((t) => (
          <option key={t.code} value={t.code}>
            {t.label}
          </option>
        ))}
        <option value="none">À ranger plus tard</option>
      </Select>
    </ActionForm>
  );
}

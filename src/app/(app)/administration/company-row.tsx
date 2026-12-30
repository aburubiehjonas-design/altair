import { deNom } from "@/lib/format/lieu";
import Link from "next/link";
import { listCompanies } from "@/lib/services/account/structure";
import { Badge } from "@/components/ui/primitives";
import { SettingsDisclosure } from "@/components/ui/settings-list";
import { CompanyEditForm, CompanyFiscalForm, DeleteHoldingButton } from "./forms";

type Structure = Awaited<ReturnType<typeof listCompanies>>;

/** Ligne d'une société : ses participations, et ses formulaires pour qui peut la modifier. */
export function companyRow({
  c,
  owns,
  name,
  editable,
  fiscal,
  mayDelete,
  mayDeleteHolding,
}: {
  c: Structure["companies"][number];
  /** Participations que cette société détient. */
  owns: Structure["holdings"];
  /** Nom de chaque société du compte. */
  name: ReadonlyMap<string, string>;
  editable: boolean;
  /** Exercice et impôt modifiables. */
  fiscal: boolean;
  mayDelete: boolean;
  mayDeleteHolding: boolean;
}) {
  const search = `${c.legalName} ${c.siren ?? ""}`;
  const label = (
    <span className="flex items-center gap-2">
      {c.legalName}
      {c.isHolding && <Badge tone="accent">Holding</Badge>}
    </span>
  );
  const hint = [c.legalForm, c.siren ? `SIREN ${c.siren}` : "SIREN non renseigné"].filter(Boolean).join(" · ");
  const parts = owns.map((h) => {
    const pct = h.ownershipPct.replace(/\.?0+$/, "").replace(".", ",");
    return (
      <div key={h.id} className="text-meta text-muted">
        détient <span className="num">{pct} %</span> {deNom(name.get(h.childCompanyId) ?? "—")}
        {mayDeleteHolding && (
          <DeleteHoldingButton
            id={h.id}
            label={`${c.legalName} détient ${pct} % ${deNom(name.get(h.childCompanyId) ?? "—")}`}
          />
        )}
      </div>
    );
  });
  const fiscalForm = fiscal && <CompanyFiscalForm companyId={c.id} settings={c.calendarSettings} />;
  if (!editable && fiscalForm)
    return {
      id: c.id,
      search,
      node: (
        <SettingsDisclosure label={label} hint={hint}>
          {parts.length > 0 && <div className="mb-4 space-y-1">{parts}</div>}
          {fiscalForm}
        </SettingsDisclosure>
      ),
    };
  if (!editable)
    return {
      id: c.id,
      search,
      node: (
        <div className="px-4 py-2.5">
          <span className="block text-body font-medium text-fg">{label}</span>
          <span className="block text-meta text-muted">{hint}</span>
          {parts}
        </div>
      ),
    };
  return {
    id: c.id,
    search,
    node: (
      <SettingsDisclosure label={label} hint={hint} data-company-edit-toggle={c.legalName}>
        {parts.length > 0 && <div className="mb-4 space-y-1">{parts}</div>}
        <CompanyEditForm
          company={{
            id: c.id,
            legalName: c.legalName,
            legalForm: c.legalForm,
            siren: c.siren,
            vatNumber: c.vatNumber,
            representativeName: c.hrSettings?.representativeName ?? null,
            representativeTitle: c.hrSettings?.representativeTitle ?? null,
            registeredAddress: c.hrSettings?.registeredAddress ?? null,
            isHolding: c.isHolding,
          }}
        />
        {fiscalForm && <div className="mt-4 border-t border-border pt-4">{fiscalForm}</div>}
        {/* RG-10 : suppression à part, en bas de la fiche de la société. */}
        {mayDelete && (
          <div className="mt-4 border-t border-border pt-3" data-danger-zone>
            <p className="mb-1 text-meta text-muted">
              Supprimer la société efface aussi ses établissements et toutes leurs données.
            </p>
            <Link
              href={`/administration/societes/${c.id}/supprimer`}
              aria-label={`Supprimer cette société… : ${c.legalName}`}
              className="inline-flex items-center text-meta font-semibold text-danger hover:underline pointer-coarse:min-h-11"
              data-delete-company={c.legalName}
            >
              Supprimer cette société…
            </Link>
          </div>
        )}
      </SettingsDisclosure>
    ),
  };
}

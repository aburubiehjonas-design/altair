import type { Metadata } from "next";
import { Printer } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { contactDirectory, retiredContacts } from "@/lib/services/administratif/administratif-annuaire";
import { EmptyState } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { loadScope } from "../../scope-data";
import { pickEstablishment } from "../../rh/rh-shell";
import { AdminShell, linkButton } from "../admin-shell";
import { RetiredList } from "../retired-list";
import { restoreContactAction } from "./actions";
import { DirectoryList } from "./directory-list";

export const metadata: Metadata = { title: "Administratif · Annuaire" };

/** Administratif › Annuaire (v0.801) : prestataires et numéros utiles, fournisseurs lus dans Achats, dératisation dans HACCP. */
export default async function AnnuairePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("compliance.view");
  const sp = await searchParams;
  const search = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const manage = hasPermission(s.ctx, "compliance.manage");
  const [d, retired] = await Promise.all([
    contactDirectory(s.ctx, est.id),
    manage ? retiredContacts(s.ctx, est.id) : [],
  ]);
  const suppliers = d.linked.filter((x) => x.source === "Achats").length;
  const own = d.contacts.length + d.linked.length - suppliers;
  return (
    <AdminShell
      path="/administratif/annuaire"
      title="Annuaire"
      description={`${pluriel(own, "prestataire", "prestataires")}${suppliers ? `, plus vos ${pluriel(suppliers, "fournisseur repris", "fournisseurs repris")} des Achats` : ""}.`}
      est={est}
      ests={scope.establishments}
      actions={
        <a
          href={`/administratif/annuaire/urgences?e=${est.id}`}
          target="_blank"
          rel="noopener"
          className={linkButton()}
        >
          <Printer className="h-4 w-4" aria-hidden />
          Imprimer la fiche urgences
        </a>
      }
    >
      <DirectoryList
        key={`${est.id}|${search}`}
        search={search}
        contacts={d.contacts}
        linked={d.linked}
        leads={d.leads}
        establishmentId={est.id}
        manage={manage}
      />
      <RetiredList
        label="Contacts retirés"
        rows={retired.map((r) => ({ ...r, detail: r.phone ?? r.email, archivedAt: r.archivedAt! }))}
        establishmentId={est.id}
        action={restoreContactAction}
      />
    </AdminShell>
  );
}

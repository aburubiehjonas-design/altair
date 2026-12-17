import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getRegulatoryProfile } from "@/lib/services/compliance/compliance";
import { todayParis } from "@/lib/web/scope";
import { FigureCard } from "@/components/finance/figure";
import { Card, CardTitle, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { ProfileForm } from "./profile-form";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Profil réglementaire" };
const KIND: Record<string, string> = {
  restaurant: "Restaurant",
  brasserie: "Brasserie",
  cafe: "Café",
  bar: "Bar",
  autre: "Autre",
};

export default async function ProfilPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("compliance.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const id = scope.selection === "all" ? null : scope.selection;
  const data = id ? await getRegulatoryProfile(s.ctx, id, todayParis()) : null;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Conformité"
        title="Profil réglementaire"
        description="Ce que vous savez de votre établissement : il sert seulement à proposer quelles obligations semblent le concerner (à confirmer). Tout est facultatif."
        actions={
          scope.establishments.length > 1 ? (
            <form method="get" className="flex items-end gap-2">
              <div>
                <label htmlFor="p-e" className="mb-1.5 block text-meta font-medium text-fg">
                  Établissement
                </label>
                <Select id="p-e" name="e" defaultValue={id ?? ""} className="h-9 min-w-48 text-meta">
                  {scope.establishments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </Select>
              </div>
              <SubmitOnChange />
              <button className={buttonClass("secondary", "sm") + " h-9"}>Afficher</button>
            </form>
          ) : undefined
        }
      />
      {!data ? (
        <p className="text-sm text-muted">Aucun établissement.</p>
      ) : (
        <div className="grid gap-6 xl:grid-cols-[2fr_1fr]">
          <Card>
            <CardTitle
              hint={
                data.updatedAt
                  ? `Mis à jour le ${data.updatedAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}`
                  : "Pas encore renseigné"
              }
            >
              {data.establishment.name}
            </CardTitle>
            <ProfileForm
              establishmentId={data.establishment.id}
              profile={data.profile}
              disabled={!hasPermission(s.ctx, "compliance.manage")}
            />
          </Card>
          <div className="space-y-4">
            <Card>
              <CardTitle hint="Fiche de l'établissement">Rappel</CardTitle>
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">Type</dt>
                  <dd className="text-right">{KIND[data.establishment.kind] ?? data.establishment.kind}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">Code APE</dt>
                  <dd className="text-right">{data.establishment.apeCode ?? "Donnée manquante"}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">Convention collective (IDCC)</dt>
                  <dd className="text-right">{data.establishment.idcc ?? "Donnée manquante"}</dd>
                </div>
              </dl>
              <p className="mt-2 text-xs text-muted">
                IDCC à confirmer avec l&apos;expert-comptable.{" "}
                <Link href="/administration" className="text-accent hover:underline">
                  Modifier dans Administration
                </Link>
              </p>
            </Card>
            <FigureCard figure={data.activeContracts} />
            <p className="text-xs text-muted">Comptage ALTAIR, pas l&apos;effectif légal.</p>
          </div>
        </div>
      )}
    </>
  );
}

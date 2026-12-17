import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { INSPECTORS, SOS_GOOD_PRACTICES } from "@/lib/compliance/inspections";
import { Alert, Card, CardTitle, EmptyState, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "S.O.S. contrôle" };

/** Mode S.O.S. contrôle (§15.2) : choix de l'établissement et de l'organisme. */
export default async function SosPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("compliance.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? null;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Conformité"
        title="Un contrôleur est dans mon établissement"
        description="Choisissez l'organisme : ALTAIR rassemble les pièces liées et prépare un dossier avec sommaire. Rien ici n'est un avis juridique."
        actions={
          scope.establishments.length > 1 ? (
            <form method="get" className="flex items-end gap-2">
              <div>
                <label htmlFor="sos-e" className="mb-1.5 block text-meta font-medium text-fg">
                  Établissement
                </label>
                <Select id="sos-e" name="e" defaultValue={scope.selection} className="h-9 min-w-48 text-meta">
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
      {!est ? (
        <EmptyState title="Aucun établissement">Créez d&apos;abord un établissement dans Administration.</EmptyState>
      ) : (
        <>
          <div className="mb-5">
            <Alert tone="warning" title="Gardez votre calme : préparez seulement ce qui est demandé.">
              Les fiches des organismes sont indicatives et à valider par un professionnel. ALTAIR n&apos;affiche aucun
              délai, droit ou sanction tant qu&apos;un professionnel ne les a pas documentés.
            </Alert>
          </div>
          <Card className="mb-5">
            <CardTitle hint={est.name}>Quel organisme ?</CardTitle>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="sos-inspectors">
              {INSPECTORS.map((i) => (
                <li key={i.code}>
                  <Link
                    href={`/conformite/sos/${i.code}?e=${est.id}`}
                    className="block h-full rounded-xl border border-border bg-surface-2/60 px-4 py-3 text-sm hover:border-border-strong hover:bg-surface-2"
                  >
                    <span className="font-semibold">{i.label}</span>
                    <span className="mt-0.5 block text-xs text-muted">{i.role}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            <CardTitle hint="Organisation, pas conseil juridique">Bonnes pratiques proposées par ALTAIR</CardTitle>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {SOS_GOOD_PRACTICES.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </>
  );
}

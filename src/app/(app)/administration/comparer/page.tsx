import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { viewOf } from "@/lib/modules/packs";
import { pluriel } from "@/lib/format/pluriel";
import { comparerReglages, type LigneComparee } from "@/lib/services/account/comparer-reglages";
import { Button, Card, CardTitle, EmptyState, Label, PageHeader, Select } from "@/components/ui/primitives";
import { SettingsPage } from "@/components/ui/settings-list";
import { param } from "@/lib/web/params";
import { loadScope } from "../../scope-data";

export const metadata: Metadata = { title: "Comparer deux restaurants" };

/** Réglages de deux restaurants côte à côte, différences d'abord (C07-290). Lecture seule : chaque valeur ouvre sa page. */
export default async function ComparerPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("structure.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const ests = scope.establishments;
  const head = (
    <PageHeader
      eyebrow="Réglages"
      title="Comparer deux restaurants"
      description="Ce qui est réglé autrement, d'abord. Touchez une valeur pour la changer."
    />
  );
  if (ests.length < 2)
    return (
      <SettingsPage>
        {head}
        <EmptyState title="Il faut au moins deux restaurants">Votre accès n&apos;en ouvre qu&apos;un.</EmptyState>
      </SettingsPage>
    );
  const choix = (v: string) => ests.find((e) => e.id === v);
  const a = choix(param(sp.a)) ?? choix(scope.selection ?? "") ?? ests[0]!;
  const b = choix(param(sp.b)) ?? ests.find((e) => e.id !== a.id)!;
  const memes = a.id === b.id;
  const lignes = memes ? [] : await comparerReglages(s.ctx, { a: a.id, b: b.id }, viewOf(s.org).packs);
  const autres = lignes.filter((l) => !l.pareil),
    pareils = lignes.filter((l) => l.pareil);
  const valeur = (nom: string, v: LigneComparee["a"], reglage: string) => (
    <div className="min-w-0">
      <dt className="text-xs text-muted wrap-anywhere">{nom}</dt>
      <dd className="text-sm wrap-anywhere">
        {v.href ? (
          <Link
            href={v.href}
            aria-label={`${v.texte}, ${reglage}, ${nom}`}
            className="inline-block min-h-6 underline decoration-muted/60 underline-offset-2 hover:text-accent pointer-coarse:min-h-11"
          >
            {v.texte}
          </Link>
        ) : (
          v.texte
        )}
      </dd>
    </div>
  );
  const ligne = (l: LigneComparee) => (
    <li key={l.code} className="border-t border-border py-3 first:border-0" data-reglage-compare={l.code}>
      <p className="mb-1 text-sm font-semibold">{l.label}</p>
      <dl className="grid grid-cols-2 gap-4">
        {valeur(a.name, l.a, l.label)}
        {valeur(b.name, l.b, l.label)}
      </dl>
      {l.ecarts.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs text-muted">
          {l.ecarts.map((e) => (
            <li key={e} className="wrap-anywhere">
              {e}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
  return (
    <SettingsPage>
      {head}
      <Card className="mb-4">
        <form method="get" className="grid gap-3 sm:grid-cols-2">
          {(
            [
              ["a", "Premier restaurant", a.id],
              ["b", "Deuxième restaurant", b.id],
            ] as const
          ).map(([nom, dit, id]) => (
            <div key={`${nom}-${id}`} className="min-w-0">
              <Label htmlFor={`cmp-${nom}`}>{dit}</Label>
              <Select id={`cmp-${nom}`} name={nom} defaultValue={id}>
                {ests.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </div>
          ))}
          <Button type="submit" className="max-sm:w-full sm:w-fit">
            Comparer
          </Button>
        </form>
      </Card>
      {memes ? (
        <EmptyState title="Deux fois le même restaurant">Choisissez-en un autre dans l&apos;une des listes.</EmptyState>
      ) : !lignes.length ? (
        <EmptyState title="Aucun réglage à comparer">Votre accès n&apos;ouvre pas ces réglages.</EmptyState>
      ) : (
        <Card>
          <CardTitle
            hint={pareils.length ? pluriel(pareils.length, "réglage identique", "réglages identiques") : undefined}
          >
            {autres.length ? pluriel(autres.length, "différence") : "Aucune différence"}
          </CardTitle>
          {autres.length > 0 && <ul>{autres.map(ligne)}</ul>}
          {pareils.length > 0 && (
            <details className="border-t border-border">
              <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">
                Voir ce qui est identique
              </summary>
              <ul>{pareils.map(ligne)}</ul>
            </details>
          )}
        </Card>
      )}
    </SettingsPage>
  );
}

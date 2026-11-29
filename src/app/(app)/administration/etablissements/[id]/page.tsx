import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/scope";
import { establishmentIdentityMissing, idccLabel, isValidSiret } from "@/lib/structure/identifiers";
import { Alert, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { EstablishmentEditForm } from "../../forms";

export const metadata: Metadata = { title: "Fiche de l'établissement" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function EstablishmentPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("structure.manage");
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  let e: Awaited<ReturnType<typeof requireEstablishment>>;
  try { e = await requireEstablishment(s.ctx, id); } catch (err) { if (err instanceof PermissionDeniedError) notFound(); throw err; }
  const missing = establishmentIdentityMissing(e);
  return (
    <>
      <PageHeader eyebrow="Administration" title={`Fiche de « ${e.name} »`}
        description="Identité reprise sur les contrats, devis et documents d'employeur. ALTAIR contrôle la forme des numéros, sans consulter le répertoire Sirene." />
      <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardTitle>Coordonnées et identité</CardTitle>
          <EstablishmentEditForm establishment={{ id: e.id, name: e.name, kind: e.kind, addressLine: e.addressLine, postalCode: e.postalCode, city: e.city, siret: e.siret, apeCode: e.apeCode, idcc: e.idcc }} />
        </Card>
        <Card>
          <CardTitle>État de la fiche</CardTitle>
          {missing.length ? <Alert tone="warning" title={`À compléter : ${missing.join(", ")}.`} /> : <Alert tone="success" title="Fiche complète." />}
          <dl className="mt-3 grid grid-cols-[130px_1fr] gap-x-3 gap-y-1.5 text-sm">
            <dt className="text-muted">SIRET</dt><dd className="num">{e.siret ? `${e.siret}${isValidSiret(e.siret) ? "" : " (clé de contrôle invalide)"}` : "Donnée manquante"}</dd>
            <dt className="text-muted">Code APE</dt><dd className="num">{e.apeCode ?? "Donnée manquante"}</dd>
            <dt className="text-muted">Convention</dt><dd>{idccLabel(e.idcc) ?? "Donnée manquante"}{e.idcc && <span className="block text-[11px] text-muted">À confirmer avec votre expert-comptable.</span>}</dd>
          </dl>
          <p className="mt-4 text-xs text-muted">Représentant légal et organismes sociaux : <Link href="/equipe/employeur" className="underline">Mentions employeur</Link>.</p>
          <p className="mt-2 text-xs"><Link href="/administration" className="underline">Retour à l&apos;administration</Link></p>
        </Card>
      </div>
    </>
  );
}

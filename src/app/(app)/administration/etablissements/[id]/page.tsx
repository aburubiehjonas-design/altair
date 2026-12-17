import { Check } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { employerSignatureInfo, getEmployer } from "@/lib/services/team/hr-documents";
import { contractMentionsMissing } from "@/lib/team/documents";
import { EmployerForm } from "@/app/(app)/equipe/employeur/employer-form";
import { EmployerSignatory } from "@/components/team/employer-signatory";
import { requireEstablishment } from "@/lib/services/core/scope";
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
  try {
    e = await requireEstablishment(s.ctx, id);
  } catch (err) {
    if (err instanceof PermissionDeniedError) notFound();
    throw err;
  }
  const missing = establishmentIdentityMissing(e);
  // v0.286 : signataire des documents (président ou gérant), signature, paraphe et tampon de la société.
  // Mentions employeur (avant : page cachée Équipe › Employeur) : l'employeur, c'est la société de l'établissement.
  const canTeam = hasPermission(s.ctx, "team.manage");
  const [signatory, employer] = canTeam
    ? await Promise.all([
        employerSignatureInfo(s.ctx, e.id).catch(() => null),
        getEmployer(s.ctx, e.id)
          .then((x) => x.employer)
          .catch(() => null),
      ])
    : [null, null];
  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title={`Fiche de « ${e.name} »`}
        description="Identité reprise sur les contrats, devis et documents d'employeur. Tapez le SIRET : la fiche se remplit depuis l'annuaire public des entreprises."
      />
      <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardTitle>Coordonnées et identité</CardTitle>
          <EstablishmentEditForm
            establishment={{
              id: e.id,
              name: e.name,
              kind: e.kind,
              addressLine: e.addressLine,
              postalCode: e.postalCode,
              city: e.city,
              siret: e.siret,
              apeCode: e.apeCode,
              idcc: e.idcc,
              contactEmail: e.contactEmail,
              contactPhone: e.contactPhone,
            }}
          />
        </Card>
        <Card>
          <CardTitle>État de la fiche</CardTitle>
          {missing.length ? (
            <Alert tone="warning" title={`À compléter : ${missing.join(", ")}.`} />
          ) : (
            <Alert tone="success" title="Fiche complète." />
          )}
          <dl className="mt-3 grid grid-cols-[130px_1fr] gap-x-3 gap-y-1.5 text-sm">
            <dt className="text-muted">SIRET</dt>
            <dd className="num">
              {e.siret ? `${e.siret}${isValidSiret(e.siret) ? "" : " (clé de contrôle invalide)"}` : "Donnée manquante"}
            </dd>
            <dt className="text-muted">Code APE</dt>
            <dd className="num">{e.apeCode ?? "Donnée manquante"}</dd>
            <dt className="text-muted">Convention</dt>
            <dd>
              {idccLabel(e.idcc) ?? "Donnée manquante"}
              {e.idcc && <span className="block text-xs text-muted">À confirmer avec votre expert-comptable.</span>}
            </dd>
          </dl>
          {employer &&
            (() => {
              // v0.298 : ce que les contrats réclament, à saisir ici (plus bas, « Mentions employeur »).
              const need = contractMentionsMissing(employer);
              return need.length ? (
                <div className="mt-3" data-contract-missing>
                  <Alert tone="warning" title={`Pour remplir les contrats, il manque : ${need.join(", ")}.`} />
                  <a
                    href="#mentions-employeur"
                    className="mt-2 inline-flex h-9 items-center rounded-full bg-accent px-4 text-sm font-semibold text-white"
                  >
                    Compléter les mentions employeur
                  </a>
                </div>
              ) : (
                <p className="mt-3 text-sm text-ok" data-contract-ready>
                  <Check aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> Tout ce qu&apos;il faut pour remplir
                  les contrats est renseigné.
                </p>
              );
            })()}
          {employer && (
            <p className="mt-4 text-xs text-muted">
              Représentant légal, organismes sociaux, signature et tampon :{" "}
              <a href="#mentions-employeur" className="underline">
                plus bas sur cette page
              </a>
              .
            </p>
          )}
          <p className="mt-2 text-xs">
            <Link href="/administration" className="underline">
              Retour à l&apos;administration
            </Link>
          </p>
        </Card>
      </div>
      {employer && (
        <Card className="mt-6 max-w-3xl" id="mentions-employeur">
          <CardTitle
            hint={`Société ${employer.companyName} : reprises dans les contrats, avenants, attestations et certificats`}
          >
            Mentions employeur
          </CardTitle>
          <EmployerForm key={e.id} establishmentId={e.id} compact values={employer} />
        </Card>
      )}
      {signatory && (
        <Card className="mt-6 max-w-3xl" id="signataire">
          <CardTitle hint="Sert à contresigner tous les documents RH de l'établissement">Signataire</CardTitle>
          <EmployerSignatory establishmentId={e.id} info={signatory} />
        </Card>
      )}
    </>
  );
}

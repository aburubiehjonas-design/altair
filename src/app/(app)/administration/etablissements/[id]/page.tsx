import { Check } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { adresseEnLigne } from "@/lib/format/adresse";
import { notFound, redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { employerSignatureInfo, getEmployer } from "@/lib/services/team/hr-documents";
import { contractsOffered, viewOf } from "@/lib/modules/packs";
import { contractMentionsMissing } from "@/lib/team/documents";
import { splitMentions } from "@/lib/team/contract-mentions";
import { EmployerForm } from "@/app/(app)/equipe/employeur/employer-form";
import { EmployerSignatory } from "@/components/team/employer-signatory";
import { DpaeLoginCard } from "@/components/team/dpae-login-card";
import { ContractTramesCard } from "@/components/team/contract-trames-card";
import { getDpaeLogin, getDpaeMandate } from "@/lib/services/team/dpae-login";
import { coversCompany, requireEstablishment } from "@/lib/services/core/scope";
import { establishmentIdentityMissing, idccLabel, isValidSiret } from "@/lib/structure/identifiers";
import { horsHeureDeParis } from "@/lib/structure/company-facts";
import { isOutdatedApe } from "@/lib/structure/naf";
import { Badge, Card, CardTitle, PageHeader, buttonClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { CURRENT_ESTABLISHMENT } from "@/lib/shell/settings-index";
import { loadScope } from "../../../scope-data";
import { EstablishmentEditForm } from "../../forms";
import { Reprise } from "./reprise";
import { Societe } from "./societe";
import { changementSociete } from "@/lib/services/account/changement-societe";
import { sourcesReprise } from "@/lib/services/account/reprise-reglages";
import { listEstablishments, siretOtherCompany } from "@/lib/services/account/structure";
import { canDeleteStructure } from "@/lib/services/account/structure-deletion-rights";
import { logged } from "@/lib/fallback";
import type { Employer } from "@/lib/team/documents";
import type { DpaeLoginView, DpaeMandateView } from "@/lib/services/team/dpae-login";

export const metadata: Metadata = { title: "Fiche de l'établissement" };

const DESCRIPTION: Record<string, string> = {
  identite: "Reprise sur vos contrats et devis. Tapez le SIRET : la fiche se remplit seule.",
  employeur: "Ce que vos contrats et vos DPAE reprennent sur l'employeur.",
  signature: "Signature, paraphe et tampon de l'employeur.",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ce que la fiche contient, et ce qui manque pour les documents. */
function EtatDeLaFiche({
  missing,
  e,
  otherCompany,
  employer,
  needEmployer,
  href,
  need,
}: {
  missing: string[];
  e: Awaited<ReturnType<typeof requireEstablishment>>;
  otherCompany: { legalName: string; siren: string } | null;
  employer: Employer | null;
  needEmployer: string[];
  href: (code: string) => string;
  need: string[];
}) {
  return (
    <Card>
      <CardTitle>État de la fiche</CardTitle>
      {/* Une seule phrase d'état ; le détail est ligne par ligne dessous (avant : deux encadrés et la même liste). */}
      {missing.length ? (
        <Badge tone="warning" className="max-sm:whitespace-normal">
          {pluriel(missing.length, "information")} à compléter
        </Badge>
      ) : (
        <Badge tone="success">Fiche complète</Badge>
      )}
      <dl className="mt-3 grid grid-cols-[130px_1fr] gap-x-3 gap-y-1.5 text-sm">
        <dt className="text-muted">Adresse</dt>
        <dd className={e.addressLine ? undefined : "text-wait-deep"}>
          {e.addressLine ? adresseEnLigne(e) : "Donnée manquante"}
        </dd>
        {horsHeureDeParis(e.postalCode) && (
          <>
            <dt className="text-muted">Heures</dt>
            <dd className="text-wait-deep">
              Heure de Paris partout : pointages, relevés et rappels ne suivent pas l&apos;heure locale.
            </dd>
          </>
        )}
        <dt className="text-muted">SIRET</dt>
        <dd className={e.siret ? "num" : "text-wait-deep"}>
          {e.siret ? `${e.siret}${isValidSiret(e.siret) ? "" : " (clé de contrôle invalide)"}` : "Donnée manquante"}
          {otherCompany && (
            <span className="block text-xs text-wait-deep" data-siret-autre-societe>
              Ce n&apos;est pas celui de « {otherCompany.legalName} » (SIREN {otherCompany.siren}). Corrigez le SIRET
              ici, ou le SIREN dans la fiche de la société.
            </span>
          )}
        </dd>
        <dt className="text-muted">Code APE</dt>
        <dd>
          <span className={e.apeCode ? "num" : "text-wait-deep"}>{e.apeCode ?? "Donnée manquante"}</span>
          {isOutdatedApe(e.apeCode) && (
            <span className="block text-xs text-muted">
              Code d'avant 2027. ALTAIR reprend le nouveau chaque jour dans l'annuaire public, dès qu'il y paraît.
            </span>
          )}
        </dd>
        <dt className="text-muted">Convention</dt>
        <dd className={idccLabel(e.idcc) ? undefined : "text-wait-deep"}>
          {idccLabel(e.idcc) ?? "Donnée manquante"}
          {e.idcc && <span className="block text-xs text-muted">À confirmer avec votre expert-comptable.</span>}
        </dd>
      </dl>
      {employer &&
        (needEmployer.length ? (
          <div className="mt-4 border-t border-border pt-3 text-sm" data-contract-missing>
            <p>
              Pour remplir les contrats, il manque : <span className="text-wait-deep">{needEmployer.join(", ")}.</span>
            </p>
            <Link href={href("employeur")} className={`${buttonClass("secondary", "sm")} mt-3`}>
              Compléter les mentions employeur
            </Link>
          </div>
        ) : (
          need.length === 0 && (
            <p className="mt-3 text-sm text-ok" data-contract-ready>
              <Check aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> Tout ce qu&apos;il faut pour remplir les
              contrats est renseigné.
            </p>
          )
        ))}
    </Card>
  );
}

/** Mentions de l'employeur reprises sur les contrats. */
function MentionsEmployeur({
  employer,
  forAll,
  needIdentity,
  href,
  e,
  locked,
  showDpae,
  dpaeLogin,
  dpaeMandate,
}: {
  employer: Employer;
  forAll: string;
  needIdentity: string[];
  href: (code: string) => string;
  e: Awaited<ReturnType<typeof requireEstablishment>>;
  locked: boolean;
  showDpae: boolean;
  dpaeLogin: DpaeLoginView | null;
  dpaeMandate: DpaeMandateView | null;
}) {
  return (
    <div className="grid items-start gap-6 max-xl:max-w-3xl xl:grid-cols-2" data-employeur-cartes>
      <Card id="mentions-employeur">
        <CardTitle
          hint={`Société ${employer.companyName}${forAll} : reprises dans les contrats, avenants, attestations et certificats`}
        >
          Mentions employeur
        </CardTitle>
        {needIdentity.length > 0 && (
          <p className="mb-4 text-sm text-muted" data-contract-identity>
            Il manque aussi : {needIdentity.join(", ")}.{" "}
            <Link href={href("identite")} className="text-accent hover:underline">
              Compléter dans Identité
            </Link>
          </p>
        )}
        <EmployerForm key={e.id} establishmentId={e.id} compact locked={locked} values={employer} />
      </Card>
      {showDpae && dpaeLogin && dpaeMandate && (
        <Card id="dpae-urssaf">
          <CardTitle hint="Pour « Envoyer la DPAE » depuis la fiche d'un salarié">
            Envoi des DPAE à l&apos;URSSAF
          </CardTitle>
          <DpaeLoginCard
            establishmentId={e.id}
            login={dpaeLogin}
            mandate={dpaeMandate}
            defaultSiret={e.siret}
            {...splitName(employer.representativeName)}
          />
        </Card>
      )}
    </div>
  );
}

/** Ce que ce restaurant peut reprendre d'un autre, sur l'onglet Identité seulement (C07-227). */
async function reprisesDe(s: Awaited<ReturnType<typeof requirePage>>, id: string, tab: string) {
  if (tab !== "identite") return [];
  return sourcesReprise(s.ctx, id, viewOf(s.org).packs).catch(logged("etablissements/[id] reprise", []));
}

/** « Changer de société » (C07-298) : rien quand le compte n'en a qu'une. */
async function CarteSociete({ ctx, e }: { ctx: AccessContext; e: { id: string; name: string } }) {
  const choix = await changementSociete(ctx, e.id).catch(logged("etablissements/[id] société", null));
  if (!choix) return null;
  const actuelle = (await listEstablishments(ctx)).find((x) => x.e.id === e.id)?.companyName ?? "sa société";
  return <Societe establishmentId={e.id} name={e.name} actuelle={actuelle} choix={choix} />;
}

/** Adresse de la fiche du restaurant retenu, ou du premier. */
async function ficheCourante(ctx: Parameters<typeof loadScope>[0], asked: string | string[] | undefined) {
  const { establishments, selection } = await loadScope(ctx, {}, { allowAll: false });
  const current = selection === "all" ? establishments[0]?.id : selection;
  if (!current) return "/administration";
  const tab = asked === "employeur" || asked === "signature" ? `?onglet=${asked}` : "";
  return `/administration/etablissements/${current}${tab}`;
}

/** Les onglets de la fiche ; `null` : partie que ce compte ne voit pas. Vrai : il y reste quelque chose à compléter. */
function parties(todo: { identite: boolean; employeur: boolean | null; signature: boolean | null }) {
  return [
    { code: "identite", label: "Identité", todo: todo.identite },
    ...(todo.employeur === null ? [] : [{ code: "employeur", label: "Employeur", todo: todo.employeur }]),
    ...(todo.signature === null ? [] : [{ code: "signature", label: "Signature", todo: todo.signature }]),
  ];
}

/** Les parties de la fiche, avec un point orange sur celles à compléter. */
function Onglets({
  tabs,
  tab,
  href,
}: {
  tabs: { code: string; label: string; todo: boolean }[];
  tab: string;
  href: (code: string) => string;
}) {
  return (
    <nav
      aria-label="Parties de la fiche"
      className="mb-5 flex gap-1 overflow-x-auto border-b border-border"
      data-fiche-tabs
    >
      {tabs.map((t) => (
        <Link
          key={t.code}
          href={href(t.code)}
          aria-current={t.code === tab ? "page" : undefined}
          data-tab={t.code}
          className={`-mb-px inline-flex min-h-11 items-center gap-2 whitespace-nowrap border-b-2 px-4 text-sm font-semibold no-underline ${t.code === tab ? "border-accent text-accent" : "border-transparent text-muted hover:text-fg"}`}
        >
          {t.label}
          {t.todo && <span aria-label="à compléter" className="h-2 w-2 rounded-full bg-warning" />}
        </Link>
      ))}
    </nav>
  );
}

/** Au téléphone : liens vers les deux dernières parties de l'onglet Employeur. */
function AccesDirect({ dpae }: { dpae: boolean }) {
  return (
    <nav aria-label="Dans cet onglet" className="mb-4 flex flex-wrap gap-2 sm:hidden">
      {dpae && (
        <a href="#dpae-urssaf" className={buttonClass("secondary", "sm")}>
          Envoi des DPAE
        </a>
      )}
      <a href="#trames-contrat" className={buttonClass("secondary", "sm")}>
        Trames de contrat
      </a>
    </nav>
  );
}

export default async function EstablishmentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("structure.manage");
  const { id } = await params;
  const asked = (await searchParams).onglet;
  // Adresse de la recherche (audit 360° C07-001) : la fiche du restaurant retenu, ou du premier, au bon onglet.
  if (id === CURRENT_ESTABLISHMENT) {
    redirect(await ficheCourante(s.ctx, asked));
  }
  if (!UUID.test(id)) notFound();
  let e: Awaited<ReturnType<typeof requireEstablishment>>;
  try {
    e = await requireEstablishment(s.ctx, id);
  } catch (err) {
    if (err instanceof PermissionDeniedError) notFound();
    throw err;
  }
  const missing = establishmentIdentityMissing(e);
  const otherCompany = await siretOtherCompany(s.ctx, e).catch(logged("etablissements/[id]", null));
  // v0.286 : signataire des documents (président ou gérant), signature, paraphe et tampon de la société.
  // Mentions employeur (avant : page cachée Équipe › Employeur) : l'employeur, c'est la société de l'établissement.
  const canTeam = hasPermission(s.ctx, "team.manage");
  const locked = !(await coversCompany(s.ctx, e.companyId));
  const [signatory, employer, dpaeLogin, dpaeMandate] = canTeam
    ? await Promise.all([
        employerSignatureInfo(s.ctx, e.id).catch(logged("etablissements/[id]", null)),
        getEmployer(s.ctx, e.id)
          .then((x) => x.employer)
          .catch(logged("etablissements/[id]", null)),
        getDpaeLogin(s.ctx, e.id).catch(logged("etablissements/[id]", null)),
        getDpaeMandate(s.ctx, e.id).catch(logged("etablissements/[id]", null)),
      ])
    : [null, null, null];
  const mayDelete = await canDeleteStructure(s.ctx);
  // C07-199 : la signature, le tampon et le signataire sont ceux de la société, pas de ce seul restaurant.
  const shared = employer ? (await listEstablishments(s.ctx)).filter((x) => x.e.companyId === e.companyId).length : 1;
  const forAll = shared > 1 ? `, pour ses ${shared} restaurants` : "";
  // Fiche en 3 onglets (audit Réglages RG-13, lot 2, 17/12/2026) : Identité, Employeur, Signature ; un bouton par onglet,
  // un point orange sur l'onglet à compléter (avant : 5 boutons Enregistrer sur une seule page de 2 873 px).
  // C07-180 : sans RH & Planning, ni contrat ni DPAE : rien à réclamer, et leurs deux cartes ne s'affichent pas. Un identifiant
  // URSSAF déjà enregistré reste visible, pour pouvoir l'effacer.
  const contracts = contractsOffered(viewOf(s.org));
  const showDpae = contracts || !!dpaeLogin?.configured;
  const need = employer && contracts ? contractMentionsMissing(employer) : [];
  // C07-100 : chaque onglet ne réclame que ce qui s'y saisit.
  const { identite: needIdentity, employeur: needEmployer } = splitMentions(need);
  // C07-111 : SIRET corrigé après l'autorisation DPAE, plus aucune DPAE ne part.
  const dpaeOutdated = contracts && !!dpaeMandate?.outdated && dpaeMandate.available && !dpaeLogin?.configured;
  const tabs = parties({
    identite: missing.length > 0,
    employeur: employer ? needEmployer.length > 0 || dpaeOutdated : null,
    signature: signatory ? contracts && !signatory.dataUrl : null,
  });
  const tab = tabs.find((t) => t.code === asked)?.code ?? "identite";
  const employeur = tab === "employeur" ? employer : null;
  const reprises = await reprisesDe(s, e.id, tab);
  const href = (code: string) =>
    `/administration/etablissements/${e.id}${code === "identite" ? "" : `?onglet=${code}`}`;
  return (
    <>
      <PageHeader eyebrow="Mes restaurants" title={`Fiche de « ${e.name} »`} description={DESCRIPTION[tab]} />
      {tabs.length > 1 && <Onglets tabs={tabs} tab={tab} href={href} />}
      {tab === "identite" && (
        <div className="grid items-start gap-6 xl:grid-cols-[1.4fr_1fr]">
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
          <div className="grid gap-6">
            <EtatDeLaFiche
              missing={missing}
              e={e}
              otherCompany={otherCompany}
              employer={employer}
              needEmployer={needEmployer}
              href={href}
              need={need}
            />
            <Reprise key={e.id} establishmentId={e.id} sources={reprises} />
            <CarteSociete ctx={s.ctx} e={e} />
          </div>
        </div>
      )}
      {/* Au téléphone, l'onglet fait cinq écrans : accès direct aux deux dernières parties. */}
      {employeur && canTeam && contracts && <AccesDirect dpae={!!dpaeLogin && !!dpaeMandate} />}
      {/* Sur grand écran, les deux formulaires côte à côte et les trames sur toute la largeur (C02-207). */}
      {employeur && (
        <MentionsEmployeur
          employer={employeur}
          forAll={forAll}
          needIdentity={needIdentity}
          href={href}
          e={e}
          locked={locked}
          showDpae={showDpae}
          dpaeLogin={dpaeLogin}
          dpaeMandate={dpaeMandate ?? null}
        />
      )}
      {employeur && canTeam && contracts && (
        <ContractTramesCard ctx={s.ctx} establishmentId={e.id} className="mt-6 max-xl:max-w-3xl" wide />
      )}
      {tab === "signature" && signatory && (
        <Card className="max-xl:max-w-3xl" id="signataire">
          <CardTitle
            hint={
              employer
                ? `Sert à contresigner tous les documents RH de la société ${employer.companyName}${forAll}`
                : "Sert à contresigner tous les documents RH de la société"
            }
          >
            Signataire
          </CardTitle>
          <EmployerSignatory
            establishmentId={e.id}
            info={signatory}
            locked={locked}
            mentionsHref={href("employeur")}
            wide
          />
        </Card>
      )}
      {/* RG-10 : suppression à part, tout en bas de la fiche (avant : bouton rouge dans la liste, à côté de « Modifier »). */}
      {mayDelete && tab === "identite" && (
        <div
          className="mt-8 rounded-[var(--radius-card)] border border-danger/25 bg-surface p-4 sm:p-5"
          data-danger-zone
        >
          <p className="text-body font-semibold text-fg">Supprimer cet établissement</p>
          <p className="mb-3 text-meta text-muted">
            Efface l&apos;établissement et toutes ses données. Un écran de confirmation vous montre tout ce qui partira.
          </p>
          <Link
            href={`/administration/etablissements/${e.id}/supprimer`}
            className="inline-flex h-10 items-center rounded-btn border border-danger/25 px-3 text-meta font-semibold text-danger hover:bg-danger/8"
            data-delete-establishment={e.name}
          >
            Supprimer cet établissement…
          </Link>
        </div>
      )}
    </>
  );
}

/** Prénom puis nom du représentant légal, pour préremplir l'abonné urssaf.fr. */
function splitName(full: string | null) {
  const [defaultPrenom = "", ...rest] = (full ?? "").trim().split(/\s+/);
  return { defaultPrenom: defaultPrenom || null, defaultNom: rest.join(" ") || null };
}

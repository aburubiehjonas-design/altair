import { LienIci, RestaurantFiche } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { contractDuration, contractKindLabel } from "@/lib/team/hr";
import { workRegime } from "@/lib/team/heures-legales";
import { Alert } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { ArrowLeft, Pencil } from "lucide-react";
import { Modal } from "./fiche-parts";
import { ContratsTab } from "./tab-contrats";
import { TempsTab } from "./tab-temps";
import { CongesTab } from "./tab-conges";
import { DocumentsTab } from "./tab-documents";
import { SMIC_REFERENCE, hcrReferenceOn } from "@/lib/team/minimum-wage";
import { legalRatesCheck } from "@/lib/services/steering/public-data";
import { loadEmployeeView } from "./view-data";
import { FicheHeader } from "./fiche-header";
import { FicheNotices } from "./fiche-notices";
import { InformationsSection } from "./informations-section";
import { AccesSection } from "./acces-section";
import { TABS } from "./fiche-format";

export const metadata: Metadata = { title: "Fiche salarié" };

export default async function EmployeePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const v = await loadEmployeeView(s, params, searchParams);
  const { sp, tab, data, smic, contractAlerts, canManage, chains, today, hierarchy, e, contracts, current } = v;
  // v0.764 : montant du SMIC recoupé avec la série de l'INSEE (lue chaque jour par le planificateur).
  const smicCheck = tab === "contrats" && smic ? await legalRatesCheck() : null;
  return (
    <>
      <RestaurantFiche id={e.establishmentId} />
      {/* Au téléphone, « ‹ Équipe » du fil d'Ariane suffit (audit 360°, C02-008). */}
      <LienIci
        href="/equipe"
        className="mb-6 hidden items-center gap-2 text-body font-semibold text-fg hover:text-accent sm:inline-flex"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> Retour à la liste des collaborateurs
      </LienIci>
      <FicheHeader v={v} />
      <FicheNotices v={v} />
      <nav
        className="focus-within:relative focus-within:z-20 mb-5 grid grid-cols-3 gap-1 sm:mb-8 rounded-card sm:rounded-full border border-border bg-surface p-1.5 sm:grid-cols-6 xl:flex"
        aria-label="Sections de la fiche"
      >
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={`/equipe/${e.id}?onglet=${t.key}`}
            aria-current={tab === t.key ? "page" : undefined}
            className={cn(
              "whitespace-nowrap rounded-full px-1 py-2.5 text-center text-body xl:px-4",
              tab === t.key ? "bg-surface-2 font-semibold text-fg" : "font-medium text-muted hover:text-fg",
            )}
          >
            <span className="xl:hidden">{t.short}</span>
            <span className="hidden xl:inline">{t.label}</span>
          </Link>
        ))}
      </nav>
      {tab !== "documents" && tab !== "contrats" && (
        <h2 className="mb-6 text-2xl font-bold tracking-[-0.02em] text-fg">{TABS.find((t) => t.key === tab)?.label}</h2>
      )}

      <InformationsSection v={v} />
      {tab === "informations" && sp.modifier !== "1" && canManage && (
        <div className="pointer-events-none sticky couche:static bottom-20 z-10 mt-8 flex justify-end sm:justify-center lg:bottom-6">
          <Link
            href={`/equipe/${e.id}?modifier=1`}
            aria-label="Modifier les informations personnelles"
            className="pointer-events-auto inline-flex h-12 items-center gap-2 rounded-full border border-border bg-surface px-5 text-body font-semibold text-fg shadow-float hover:border-border-strong sm:px-6"
          >
            <Pencil className="h-4 w-4" aria-hidden /> Modifier
            <span className="hidden sm:inline"> les informations personnelles</span>
          </Link>
        </div>
      )}

      {tab === "temps" && (
        <TempsTab
          ctx={s.ctx}
          employeeId={e.id}
          canManage={canManage}
          archived={!!e.archivedAt}
          sp={sp}
          inDays={!!current && workRegime(current) === "jours"}
          contractLine={
            current
              ? `${contractKindLabel(current.kind)}${contractDuration(current) ? ` · ${contractDuration(current)}` : ""} · ${current.position}`
              : null
          }
        />
      )}
      {tab === "conges" && <CongesTab ctx={s.ctx} employeeId={e.id} />}

      <AccesSection v={v} />
      {sp.fenetre === "supervises" && (
        <Modal title={`Personnes supervisées par ${e.firstName}`} closeHref={`/equipe/${e.id}?onglet=${tab}`}>
          <ul className="divide-y divide-border">
            {hierarchy.supervised.map((p) => (
              <li key={p.id} className="flex items-center justify-between py-2.5 text-sm">
                <Link href={`/equipe/${p.id}`} className="font-medium hover:text-accent">
                  {p.firstName} {p.lastName}
                </Link>
                <span className="text-xs text-muted">{p.team}</span>
              </li>
            ))}
          </ul>
        </Modal>
      )}
      {tab === "documents" && <DocumentsTab ctx={s.ctx} employee={e} canManage={canManage} sp={sp} today={today} />}
      {tab === "contrats" && smic && (
        <div className="mb-4" data-smic-warning>
          <Alert
            tone="warning"
            title={`Taux horaire brut du contrat en cours : ${smic.rate.replace(".", ",")}\u00a0€, sous le ${smic.source === "smic" ? "SMIC horaire brut" : smic.source === "hcr" ? `minimum HCR du niveau ${smic.level}` : smic.source === "apprenti" ? `minimum HCR d'un apprenti de ${smic.level}` : `minimum d'un contrat de professionnalisation, ${smic.level}`} (${smic.minimum.replace(".", ",")}\u00a0€).`}
          >
            Vérifiez la rémunération avec votre expert-comptable. Montant du SMIC vérifié le{" "}
            {SMIC_REFERENCE.verifiedOn.split("-").reverse().join("/")} sur {SMIC_REFERENCE.source}
            {smicCheck?.smic.ok && smicCheck.checkedAt
              ? `, recoupé automatiquement avec l'INSEE le ${smicCheck.checkedAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}`
              : ""}
            {smic.source === "hcr" ? `. Minimum HCR : ${hcrReferenceOn(today)}, en vigueur à ce jour` : ""}
            {smic.source === "apprenti"
              ? ". Grille des apprentis HCR en vigueur depuis le 1er août 2025, lue le 27/12/2026 ; un apprenti entré en cours de formation peut relever d'une année plus avancée, donc d'un minimum plus élevé"
              : smic.source === "pro"
                ? ". Règle du contrat de professionnalisation lue le 27/12/2026 sur Service-Public ; avec un bac professionnel ou équivalent, le minimum monte de 10 points avant 26 ans"
                : ""}
            .
          </Alert>
        </div>
      )}
      {tab === "contrats" && contractAlerts.length > 0 && (
        <div className="mb-4" data-contract-warnings>
          <Alert tone="warning" title="À vérifier sur les contrats">
            <ul className="list-disc space-y-1 pl-5">
              {contractAlerts.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
            <p className="mt-2">Rien n&apos;est bloqué : faites valider par votre expert-comptable ou votre avocat.</p>
          </Alert>
        </div>
      )}
      {tab === "contrats" && (
        <ContratsTab
          ctx={s.ctx}
          employee={e}
          contracts={contracts}
          current={current}
          chains={chains}
          canManage={canManage}
          canSeePay={data.canSeePay}
          sp={sp}
          today={today}
        />
      )}
    </>
  );
}

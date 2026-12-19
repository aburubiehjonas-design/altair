import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, ChevronRight } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { CREDIT_WAIT_ALERT_DAYS, listAlerts, type AlertKind } from "@/lib/services/core/alerts";
import { RECEPTION_ALERT_DAYS } from "@/lib/services/purchasing/orders";
import { purchaseControlForUnchecked } from "@/lib/services/purchasing/purchase-settings";
import { fmtThreshold } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../scope-data";
import { pluriel } from "@/lib/format/pluriel";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Alertes" };

const sections = (priceHint: string): { kind: AlertKind; title: string; hint: string }[] => [
  {
    kind: "tresorerie",
    title: "Trésorerie",
    hint: "Prévision sur 30 jours depuis Pennylane : passage sous le seuil, factures fournisseurs ou clients en retard, TVA estimée à payer sous 10 jours, Pennylane non relu depuis 3 jours",
  },
  {
    kind: "masse_salariale",
    title: "Masse salariale",
    hint: "Masse salariale estimée (planning, pointages, contrats, coefficient à valider par l'expert-comptable) au-dessus du seuil en % du CA HT du mois en cours",
  },
  {
    kind: "equipe",
    title: "Équipe",
    hint: "Contrat en cours payé sous le SMIC horaire brut (salariés majeurs ; apprentis et stagiaires non contrôlés)",
  },
  {
    kind: "conformite_rh",
    title: "Conformité RH",
    hint: "Dates saisies dans les fiches salariés : fin de validité du titre de travail, prochaine visite médicale, DPAE enregistrée ou non (rappel ALTAIR, pas un délai légal)",
  },
  {
    kind: "haccp",
    title: "HACCP",
    hint: "Non-conformités des 7 derniers jours, relevés, listes de contrôle et nettoyage du jour",
  },
  { kind: "tache", title: "Tâches", hint: "Tâches du jour dont l'heure limite est passée" },
  { kind: "maintenance", title: "Maintenance", hint: "Pannes en cours et entretiens en retard" },
  {
    kind: "registre",
    title: "Registres de conformité",
    hint: "Exercice d'évacuation à refaire, contrôle réglementaire échu, attestation de vigilance manquante pour un fournisseur au-dessus de 5 000 € HT sur 12 mois (périodicités à valider)",
  },
  {
    kind: "echeance",
    title: "Échéances fiscales et sociales",
    hint: "TVA, DSN et URSSAF, impôt sur les sociétés, CFE dans les 7 prochains jours (calendrier calculé depuis vos réglages, règles à valider par l'expert-comptable)",
  },
  {
    kind: "document",
    title: "Documents et échéances",
    hint: "Assurances, contrôles, bail, licences : échéance dépassée ou proche",
  },
  {
    kind: "document_preavis",
    title: "Préavis à envoyer",
    hint: "Date de préavis saisie dans un document (ALTAIR ne calcule aucun délai) : vérifiez les clauses du contrat",
  },
  { kind: "prix", title: "Hausses de prix", hint: priceHint },
  { kind: "stock", title: "Ruptures et stocks bas", hint: "Selon les seuils de chaque produit" },
  {
    kind: "ecart_fournisseur",
    title: "Écarts fournisseur",
    hint: "Bon de livraison lu sur photo ou facture Pennylane qui ne correspond pas à la commande : produit manquant, quantité ou prix différent (au centime), produit non commandé",
  },
  {
    kind: "peremption",
    title: "Dates limites",
    hint: "Lots à DLC ou DDM dépassée ou dans le préavis de l'établissement, dont il resterait du stock (estimation premier entré, premier sorti : vérifiez l'étiquette)",
  },
  {
    kind: "surstock",
    title: "Surstock",
    hint: "Jours de couverture au rythme des ventes × fiches au-delà du seuil réglé (Stocks › Rotation)",
  },
  { kind: "commande", title: "Commandes en retard", hint: "Envoyées ou confirmées, date de livraison dépassée" },
  {
    kind: "reception",
    title: "Écarts de réception",
    hint: `Commandes reçues depuis ${RECEPTION_ALERT_DAYS} jours au plus : commandé, reçu et facturé hors tolérance, sans demande d'avoir`,
  },
  {
    kind: "avoir",
    title: "Demandes d'avoir sans réponse",
    hint: `Envoyées depuis ${CREDIT_WAIT_ALERT_DAYS} jours ou plus`,
  },
  {
    kind: "marge",
    title: "Marges sous l'objectif",
    hint: "Marge brute de la fiche technique inférieure à son objectif",
  },
  { kind: "fiche", title: "Fiches au coût incomplet", hint: "Un ingrédient sans prix d'achat connu" },
  { kind: "avis", title: "Avis clients", hint: "Avis de 1 ou 2 étoiles sans réponse depuis plus de 2 jours" },
  { kind: "idee", title: "Boîte à idées", hint: "Retours de l'équipe qui attendent une première réponse" },
];

export default async function AlertsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("dashboard.view");
  const scope = await loadScope(s.ctx, await searchParams);
  const alerts = await listAlerts(s.ctx, scope.establishmentIds, todayParis());
  // Seuil de hausse (FIN-PURCH-004) : affiché tel que réglé ; « réglé par établissement » s'ils diffèrent.
  const controls = await purchaseControlForUnchecked(s.ctx, scope.establishmentIds);
  const distinct = new Set([...controls.values()].map((c) => `${c.riseThresholdPct}|${c.riseWindowDays}`));
  const c0 = [...controls.values()][0] ?? controls.org;
  const priceHint =
    distinct.size > 1
      ? "Hausse au-delà du seuil réglé par établissement (factures, réceptions et mercuriales)"
      : `Plus de ${fmtThreshold(c0.riseThresholdPct)} % sur ${c0.riseWindowDays} jours (factures, réceptions et mercuriales)`;
  const SECTIONS = sections(priceHint);
  const danger = alerts.filter((a) => a.severity === "danger").length;
  return (
    <>
      <PageHeader
        eyebrow="Pilotage"
        title="Alertes"
        description="Ce qui demande votre attention aujourd'hui, calculé à partir de vos factures, mercuriales, stocks, commandes et fiches techniques."
        actions={
          scope.establishments.length > 1 ? (
            <form method="get" className="flex items-end gap-2">
              <div>
                <label htmlFor="a-e" className="mb-1 block text-xs text-muted">
                  Établissement
                </label>
                <Select id="a-e" name="e" defaultValue={scope.selection} className="h-9 min-w-48 text-meta">
                  <option value="all">Tous les établissements</option>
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
      {!alerts.length ? (
        <EmptyState title="Aucune alerte">
          Rien à signaler : pas de hausse de prix marquée, pas de rupture, pas de commande en retard.
        </EmptyState>
      ) : (
        <div className="space-y-6">
          {danger > 0 && <Alert tone="danger" title={`${pluriel(danger, "alerte importante")} sur ${alerts.length}`} />}
          {SECTIONS.map((sec) => {
            const list = alerts.filter((a) => a.kind === sec.kind);
            if (!list.length) return null;
            return (
              <Card key={sec.kind}>
                <CardTitle
                  hint={sec.hint}
                  action={
                    <Badge tone={list.some((a) => a.severity === "danger") ? "danger" : "warning"}>{list.length}</Badge>
                  }
                >
                  {sec.title}
                </CardTitle>
                <ul className="divide-y divide-border/60">
                  {list.map((a, i) => (
                    <li key={`${a.href}-${i}`}>
                      <Link href={a.href} className="flex items-center gap-3 py-2.5 hover:text-accent">
                        <AlertTriangle
                          className={cn("h-4 w-4 shrink-0", a.severity === "danger" ? "text-danger" : "text-warning")}
                          aria-hidden
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium">{a.title}</span>
                          <span className="block text-xs text-muted">{a.detail}</span>
                        </span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                      </Link>
                    </li>
                  ))}
                </ul>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}

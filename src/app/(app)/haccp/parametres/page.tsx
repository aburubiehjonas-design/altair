import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Card, PageHeader } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Paramètres HACCP" };

/** Onglet « Paramètres » de la tablette HACCP (v0.160) : la tablette, le salarié identifié, les listes de référence. */
export default async function HaccpSettingsPage() {
  const s = await requirePage("haccp.view");
  const t = s.tablet;
  // Tablette (H-18, audit v0.429) : l'onglet « Plus » donne tous les registres de terrain ; l'appareil en bas.
  const links = t
    ? [
        { href: "/haccp/receptions", label: "Livraisons", hint: "Contrôles déjà faits" },
        { href: "/haccp/checklists", label: "Contrôles", hint: "Listes d'ouverture, de fermeture" },
        { href: "/haccp/huiles", label: "Huiles", hint: "Contrôle et changement d'huile" },
        { href: "/haccp/tracabilite", label: "Traçabilité", hint: "Étiquettes photographiées" },
        { href: "/haccp/temperatures", label: "Températures (historique)", hint: "Hors plage en premier" },
        { href: "/haccp/equipements", label: "Équipements", hint: "Plages de température" },
        { href: "/haccp/rappels", label: "Rappels produits", hint: "Veille RappelConso" },
      ]
    : [
        {
          href: "/haccp/equipements",
          label: "Équipements et températures attendues",
          hint: "Frigos, chambres froides, congélateurs suivis",
        },
        // Réglages › Modules annonçait ces réglages, la page n'y menait pas (C07-208).
        ...(hasPermission(s.ctx, "haccp.manage")
          ? [
              {
                href: "/haccp/nettoyage/plan",
                label: "Plan de nettoyage",
                hint: "Zones, postes, fréquences et produits",
              },
            ]
          : []),
        {
          href: "/haccp/checklists",
          label: "Listes d'ouverture et de fermeture",
          hint: "Points à cocher, jours et heure limite",
        },
        {
          href: "/haccp/etiquettes/conservation",
          label: "Durées de conservation",
          hint: "Dates calculées sur les étiquettes",
        },
        { href: "/haccp/temperatures-produit", label: "T° plats", hint: "Remise en température, contrôle à cœur" },
        ...(hasPermission(s.ctx, "haccp.manage")
          ? [
              {
                href: "/haccp/refroidissement/methodes",
                label: "Méthodes de refroidissement",
                hint: "Cellule, bain glacé, paliers, volumes et rappel de mesure",
              },
            ]
          : []),
        { href: "/haccp/receptions", label: "Livraisons", hint: "Livraisons contrôlées" },
        ...(hasPermission(s.ctx, "haccp.manage")
          ? [
              {
                href: "/haccp/appareils",
                label: "Tablettes et téléphones HACCP",
                hint: "Code de l'établissement, ajouter ou retirer un appareil",
              },
            ]
          : []),
      ];
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title={t ? "Plus" : "Paramètres"}
        description={t ? undefined : "Ce que l'équipe contrôle et nettoie, et les repères à respecter."}
      />
      <div className="max-w-2xl space-y-4">
        <Card className="p-0">
          <ul className="divide-y divide-border">
            {links.map((l) => (
              <li key={l.href}>
                <Link
                  href={l.href}
                  className="flex min-h-14 items-center gap-3 px-4 py-3 hover:bg-surface-2 touch-manipulation"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{l.label}</span>
                    <span className="block text-xs text-muted">{l.hint}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
        {t && (
          <Card data-tablet-settings>
            <dl className="grid grid-cols-[140px_1fr] gap-y-2 text-sm">
              <dt className="text-muted">Tablette</dt>
              <dd>{t.device.name}</dd>
              <dt className="text-muted">Établissement</dt>
              <dd>{t.device.establishmentName}</dd>
              <dt className="text-muted">Ouverture</dt>
              <dd>Directe, sans code&nbsp;; réglages depuis le compte du responsable</dd>
            </dl>
          </Card>
        )}
      </div>
    </>
  );
}

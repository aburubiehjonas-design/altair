import { EmptyState } from "@/components/ui/primitives";

/** Compte sans fiche salarié : même explication, sous le titre de la page demandée (un lecteur d'écran annonce ce titre). */
export function NotLinked({ title }: { title: string }) {
  return (
    <>
      <h1 className="mb-4 text-h3 font-bold tracking-[-0.02em] text-fg">{title}</h1>
      <EmptyState title="Votre compte n'est relié à aucune fiche salarié">
        Demandez à votre responsable d&apos;ouvrir votre accès depuis votre fiche (Équipe › fiche › Accès).
      </EmptyState>
    </>
  );
}

import Link from "next/link";
import { Alert } from "@/components/ui/primitives";

/**
 * Recherche d'un lot faite dans un seul restaurant (adresse avec « ?e= ») : la page l'écrit, trouvé ou non. Sans cela,
 * « Rien trouvé » ou « 1 site concerné » se lisait comme la réponse pour tous les restaurants (C08-192).
 */
export function LotPlace({ name, query }: { name: string; query: string }) {
  return (
    <div className="mb-6" data-testid="lot-restaurant">
      <Alert tone="warning" title={`Recherche faite seulement dans ${name}`}>
        <p>Le lot peut aussi être dans un autre de vos restaurants.</p>
        <Link
          href={`/haccp/tracabilite/lot?${new URLSearchParams({ e: "all", q: query })}`}
          className="mt-3 inline-flex h-11 items-center justify-center rounded-btn border border-border-strong bg-surface px-4 text-sm font-semibold text-fg hover:bg-surface-2"
        >
          Chercher dans tous
        </Link>
      </Alert>
    </div>
  );
}

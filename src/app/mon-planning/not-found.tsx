import { EmptyState } from "@/components/ui/primitives";
import { BackLink } from "@/components/team/my-space/back-link";

/** Dans le cadre de Mon espace : le menu reste à l'écran, le salarié continue sans repasser par l'accueil du site. */
export default function MySpaceNotFound() {
  return (
    <div data-mon-espace-introuvable>
      <BackLink href="/mon-planning">Mon planning</BackLink>
      <h1 className="mb-4 text-h3 font-bold tracking-[-0.02em] text-fg">Page introuvable</h1>
      <EmptyState title="Cette page n'existe pas ou plus">
        Le lien est peut-être ancien. Vos horaires, vos absences et vos documents sont dans le menu.
      </EmptyState>
    </div>
  );
}

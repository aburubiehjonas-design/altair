import { PageHero } from "@/components/site/parts";
import { SiteLink as Link } from "@/components/site/link";

/**
 * Page introuvable du site : le menu et le pied de page listent déjà chaque module. Rester court : Next.js joint cette page
 * à toutes les autres pages du site (une liste de modules ici ajoutait 2 Ko à chacune).
 */
export default function SiteNotFound() {
  return (
    <PageHero
      eyebrow="Page introuvable"
      title={
        <>
          Cette page <span className="st-grad">n&apos;existe pas.</span>
        </>
      }
      lead="L'adresse a peut-être changé. Le menu et le bas de page mènent partout."
    >
      <Link href="/decouvrir" className="st-btn st-btn-red">
        Aller à l&apos;accueil
      </Link>
      <Link href="/decouvrir/demonstration" className="st-btn st-btn-white">
        Essayer la démonstration
      </Link>
      <Link href="/decouvrir/ecosysteme" className="st-btn st-btn-white">
        Voir les modules
      </Link>
    </PageHero>
  );
}

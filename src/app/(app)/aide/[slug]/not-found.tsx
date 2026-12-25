import Link from "next/link";
import { HelpSearch } from "@/components/help/search-box";
import { buttonClass } from "@/components/ui/primitives";

/** Un guide renommé ou retiré, ouvert depuis un vieux lien : on reste dans l'aide, prêt à chercher (tour 56). */
export default function GuideNotFound() {
  return (
    <div className="max-w-3xl" data-guide-not-found>
      <h1 className="text-h3 font-bold tracking-[-0.02em] text-fg">Ce guide n&apos;existe plus</h1>
      <p className="mb-6 mt-2 text-body text-muted">Il a peut-être changé de nom. Écrivez ce que vous voulez faire.</p>
      <HelpSearch q="" />
      <Link href="/aide" className={buttonClass("secondary")}>
        Voir toute l&apos;aide
      </Link>
    </div>
  );
}

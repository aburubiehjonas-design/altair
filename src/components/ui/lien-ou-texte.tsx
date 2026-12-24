import Link from "next/link";
import type { ReactNode } from "react";

/** Un lien, ou seulement son texte quand la page ne s'ouvrirait pas pour ce compte (`lienOuvrable` rend null). */
export function LienOuTexte({
  href,
  className,
  children,
}: {
  href: string | null;
  className?: string;
  children: ReactNode;
}) {
  return href ? (
    <Link href={href} className={className}>
      {children}
    </Link>
  ) : (
    <span>{children}</span>
  );
}

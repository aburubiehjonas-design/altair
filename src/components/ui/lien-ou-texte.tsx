import Link from "next/link";
import type { ComponentProps } from "react";

/** Un lien, ou seulement son texte quand la page ne s'ouvrirait pas pour ce compte (`lienOuvrable` rend null). */
export function LienOuTexte({
  href,
  children,
  ...rest
}: Omit<ComponentProps<typeof Link>, "href"> & { href: string | null }) {
  return href ? (
    <Link href={href} {...rest}>
      {children}
    </Link>
  ) : (
    <span>{children}</span>
  );
}

import Link from "next/link";
import { cn } from "@/components/ui/cn";

/**
 * Facture d'achat ALTAIR citée dans une page. La fiche est réservée à l'administration ALTAIR (`CLIENT_HIDDEN_PATHS`) :
 * un restaurant lit le même texte sans lien, au lieu d'être renvoyé vers « Page réservée » (C19-025).
 */
export function InvoiceLink({
  id,
  central,
  className,
  children,
}: {
  id: string;
  central: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  if (!central) return <span className={className}>{children}</span>;
  return (
    <Link href={`/achats/factures/${id}`} className={cn("text-accent hover:underline", className)}>
      {children}
    </Link>
  );
}

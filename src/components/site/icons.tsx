import {
  BriefcaseBusiness,
  Building2,
  CalendarRange,
  Database,
  EyeOff,
  FileSearch,
  HardDrive,
  History,
  KeyRound,
  Lock,
  Megaphone,
  PackageSearch,
  ScrollText,
  ShieldCheck,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

/** Pictogrammes nommés dans le contenu du site (src/lib/site/catalog.ts), pour garder ce contenu sans dépendance. */
export const SITE_ICONS: Record<string, LucideIcon> = {
  ShieldCheck,
  CalendarRange,
  PackageSearch,
  Megaphone,
  BriefcaseBusiness,
  Building2,
  Wallet,
  Lock,
  KeyRound,
  Users,
  ScrollText,
  Database,
  History,
  EyeOff,
  HardDrive,
  FileSearch,
};
export function SiteIcon({ name, className }: { name: string; className?: string }) {
  const Icon = SITE_ICONS[name] ?? ShieldCheck;
  return <Icon className={className} aria-hidden />;
}

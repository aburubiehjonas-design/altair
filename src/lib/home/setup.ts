/**
 * « Mise en place » de l'accueil (audit « nouveau membre autonome », 21/12/2026) : un restaurant qui vient de s'inscrire ne
 * voit plus « Rien à faire, tout est à jour » alors qu'aucun fournisseur, salarié ou frigo n'est enregistré. À la place, les
 * étapes de mise en place des modules cochés, dans l'ordre où les faire, chacune avec un lien direct. Chaque étape se coche
 * toute seule d'après ce qui est enregistré (rien à cocher à la main) et la carte disparaît quand l'essentiel est fait.
 * Ce n'est pas l'ancienne « Configuration guidée » (retirée le 05/12/2026) : pas de page à part, pas d'assistant pas à pas,
 * seulement une carte en tête de l'accueil qui s'efface d'elle-même. Fonctions pures, sans base de données.
 */
import type { PackCode } from "@/lib/modules/packs";
import { mentionsHref } from "@/lib/team/contract-mentions";

export type SetupModule = "haccp" | "rh" | "achats";

/** Ce qui est déjà enregistré, lu par module (null : module non coché ou pas le droit de le paramétrer). */
export type SetupFacts = {
  /** Jours de repos déjà réglés, même « ouvert tous les jours » ; null ou absent : pas le droit de les régler, étape non montrée. */
  joursRegles?: boolean | null;
  haccp: {
    equipment: number;
    cleaningTasks: number;
    trained: boolean;
    devices: number;
    readings: number;
  } | null;
  rh: {
    /** Mentions employeur qui manquent aux contrats (SIRET, URSSAF…) ; null : fiche illisible ou interdite, étape non montrée. */
    employerMissing: string[] | null;
    employees: number;
    shiftTemplates: number;
    shifts: number;
  } | null;
  achats: {
    suppliers: number;
    /** Prix fournisseurs enregistrés (références de la mercuriale). */
    prices: number;
    /** Commandes déjà parties chez un fournisseur (envoyées, confirmées, reçues). */
    ordersSent: number;
  } | null;
};

export type SetupStep = {
  key: string;
  module: SetupModule;
  label: string;
  /** Une phrase : ce que l'étape apporte, ou ce qui manque. */
  hint: string;
  href: string;
  /** Deuxième chemin, plus rapide quand on a déjà un fichier (import). */
  alt?: { href: string; label: string };
  done: boolean;
  /** Une étape facultative ne garde pas la carte ouverte (un restaurant peut se passer de tablette). */
  optional?: boolean;
  /** Étape conseillée ajoutée après coup : elle ne fait pas revenir la carte dans un restaurant déjà installé. */
  sansRetour?: boolean;
  /** L'étape attend une autre (ex. le premier relevé attend un frigo) : affichée sans lien. */
  waitsFor?: string;
  minutes: number;
};

export const SETUP_LABEL: Record<SetupModule, string> = {
  haccp: "HACCP",
  rh: "RH & Planning",
  achats: "Achats",
};

const ORDER: readonly SetupModule[] = ["haccp", "rh", "achats"];

/** Étapes de mise en place des modules cochés, module par module, dans l'ordre où les faire. */
export function setupSteps(packs: readonly PackCode[], f: SetupFacts, establishmentId: string): SetupStep[] {
  const q = `?e=${establishmentId}`;
  const out: SetupStep[] = [];
  // C07-307 : sans jour de repos, le planning, les livraisons, le budget et l'HACCP croient le restaurant ouvert tous les jours.
  const premier = ORDER.find((m) => packs.includes(m) && f[m]);
  if (premier && typeof f.joursRegles === "boolean")
    out.push({
      key: "jours-ouverture",
      module: premier,
      label: "Indiquer vos jours de fermeture",
      hint: "Planning, commandes et contrôles en tiennent compte. Ouvert 7 jours sur 7 ? Enregistrez simplement.",
      href: `${packs.includes("haccp") ? "/haccp/heures" : "/administration/jours"}${q}`,
      done: f.joursRegles,
      sansRetour: true,
      minutes: 1,
    });
  for (const m of ORDER) {
    if (!packs.includes(m)) continue;
    if (m === "haccp" && f.haccp) {
      const h = f.haccp;
      out.push(
        {
          key: "haccp-frigos",
          module: m,
          label: "Ajouter vos frigos et congélateurs",
          hint: "En un clic avec les équipements courants : ils forment la tournée des relevés.",
          href: `/haccp/equipements${q}`,
          done: h.equipment > 0,
          minutes: 2,
        },
        {
          key: "haccp-nettoyage",
          module: m,
          label: "Créer le plan de nettoyage",
          hint: "Un plan type de restaurant se crée en un clic, puis s'ajuste.",
          href: `/haccp/nettoyage/plan${q}`,
          done: h.cleaningTasks > 0,
          minutes: 2,
        },
        {
          key: "haccp-releve",
          module: m,
          label: "Faire le premier relevé de température",
          hint: "Sur ordinateur, téléphone ou tablette.",
          href: `/haccp/releves${q}`,
          done: h.readings > 0,
          waitsFor: h.equipment > 0 ? undefined : "Après les frigos",
          minutes: 2,
        },
        {
          key: "haccp-tablette",
          module: m,
          label: "Relier la tablette de la cuisine",
          hint: "Facultatif : l'équipe fait les relevés et le nettoyage sans compte ni mot de passe.",
          href: `/haccp/appareils${q}`,
          done: h.devices > 0,
          optional: true,
          minutes: 3,
        },
      );
    }
    if (m === "rh" && f.rh) {
      const r = f.rh;
      // Sans pouvoir lire la fiche employeur, l'étape n'est ni faite ni à faire : on ne la coche pas à tort.
      if (r.employerMissing)
        out.push({
          key: "rh-employeur",
          module: m,
          label: "Compléter la fiche employeur",
          hint: r.employerMissing.length
            ? `Pour des contrats complets, il manque : ${r.employerMissing.join(", ")}.`
            : "SIRET, URSSAF et représentant pour les contrats.",
          href: mentionsHref(establishmentId, r.employerMissing),
          done: r.employerMissing.length === 0,
          minutes: 3,
        });
      out.push(
        {
          key: "rh-salaries",
          module: m,
          label: "Ajouter vos salariés",
          hint: "8 champs par salarié, le reste il le complète lui-même. Ou un fichier pour toute l'équipe.",
          href: `/equipe/nouveau${q}`,
          alt: { href: "/equipe/importer", label: "Importer un fichier" },
          done: r.employees > 0,
          minutes: 5,
        },
        {
          key: "rh-horaires",
          module: m,
          label: "Choisir vos horaires types",
          hint: "Midi, soir, journée : en un clic, puis glissés sur le planning.",
          href: `/planning/modeles${q}`,
          done: r.shiftTemplates > 0,
          minutes: 1,
        },
        {
          key: "rh-planning",
          module: m,
          label: "Faire le premier planning",
          hint: "Glissez vos horaires types sur la semaine, puis publiez.",
          href: `/planning${q}`,
          done: r.shifts > 0,
          waitsFor: r.employees > 0 ? undefined : "Après les salariés",
          minutes: 10,
        },
      );
    }
    if (m === "achats" && f.achats) {
      const a = f.achats;
      out.push(
        {
          key: "achats-fournisseurs",
          module: m,
          label: "Ajouter vos fournisseurs",
          hint: "Tapez le nom : SIRET, adresse et logo se remplissent seuls. Ou importez l'export de votre ancien logiciel.",
          href: "/fournisseurs?nouveau=1#nouveau",
          alt: { href: "/fournisseurs/importer", label: "Importer" },
          done: a.suppliers > 0,
          minutes: 3,
        },
        {
          key: "achats-prix",
          module: m,
          label: "Ajouter leurs prix (mercuriale)",
          hint: "Photo, PDF ou Excel de la mercuriale : ALTAIR reconnaît les produits et les prix. Ou un produit tapé à la main.",
          href: "/achats/mercuriales",
          alt: { href: "/stocks/produits/nouveau", label: "Saisir un produit" },
          done: a.prices > 0,
          waitsFor: a.suppliers > 0 ? undefined : "Après les fournisseurs",
          minutes: 5,
        },
        {
          key: "achats-commande",
          module: m,
          label: "Passer la première commande",
          hint: "Le bon de commande part par e-mail chez le fournisseur.",
          href: "/achats/catalogue",
          done: a.ordersSent > 0,
          waitsFor: a.prices > 0 ? undefined : "Après les prix",
          minutes: 3,
        },
      );
    }
  }
  return out;
}

/** La carte reste affichée tant qu'une étape obligatoire n'est pas faite. */
export function setupNeeded(steps: readonly SetupStep[]): boolean {
  return steps.some((s) => !s.done && !s.optional && !s.sansRetour);
}

/** Avancement : étapes faites sur le total (facultatives comprises, pour ne pas fausser le compteur). */
export function setupProgress(steps: readonly SetupStep[]): { done: number; total: number; minutesLeft: number } {
  return {
    done: steps.filter((s) => s.done).length,
    total: steps.length,
    minutesLeft: steps.filter((s) => !s.done && !s.optional).reduce((n, s) => n + s.minutes, 0),
  };
}

/** Prochaine étape à faire : la première ouverte (ni faite, ni en attente), obligatoire d'abord. */
export function nextStep(steps: readonly SetupStep[]): SetupStep | null {
  return steps.find((s) => !s.done && !s.waitsFor && !s.optional) ?? steps.find((s) => !s.done && !s.waitsFor) ?? null;
}

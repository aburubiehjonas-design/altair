/**
 * Accueil « À faire », suite (audit 360°, chantier 08, tour 61) : ce qui était commencé ou attendu et que l'accueil taisait.
 * Refroidissement hors délai, prestataires et analyses HACCP, bulletins non distribués, écarts et avoirs des fournisseurs,
 * allergènes incomplets. Règles pures.
 */
import { Money, formatEUR } from "@/lib/finance";
import { RESULTAT_LABO_JOURS } from "@/lib/haccp/contrat-passages";
import { deMois } from "@/lib/home/dates";
import { plural, type TodoTask } from "@/lib/home/todo";
import { line, names, type Place, type Words } from "@/lib/home/todo-waiting";
import { addDays } from "@/lib/team/planning";
import { monthLabel } from "@/lib/team/month-close";

export interface RunningProduct {
  id: string;
  establishmentId: string;
  label: string;
  /** Refroidissement hors délai, réussi sans mesure de fin, oublié depuis plus d'un jour ; autre contrôle de produit oublié. */
  state: "hors_delai" | "fin" | "oublie" | "produit";
}

/** Un refroidissement hors délai est un danger pour le client : avant toute autre tâche. */
export function fromRunningProducts(rows: readonly RunningProduct[], place: Place): TodoTask[] {
  const task = (
    state: RunningProduct["state"],
    key: string,
    words: Words,
    rest: Pick<TodoTask, "level" | "action"> & { more: string; first?: boolean },
  ): TodoTask[] => {
    const list = rows.filter((r) => r.establishmentId === place.id && r.state === state);
    if (!list.length) return [];
    const { more, first, ...own } = rest;
    return [
      {
        ...line(key, list.length, words, place, {
          ...own,
          module: "haccp",
          minutes: 2 * list.length,
          detail: `${names(list.map((r) => r.label))} · ${more}`,
          href:
            state === "produit"
              ? `/haccp/temperatures-produit?e=${place.id}`
              : list.length === 1
                ? `/haccp/refroidissement?e=${place.id}#suivi-${list[0]!.id}`
                : `/haccp/refroidissement?e=${place.id}`,
        }),
        ...(first ? { first } : {}),
      },
    ];
  };
  return [
    ...task(
      "hors_delai",
      "haccp-refroidissement",
      { one: "Refroidissement", many: "Refroidissements", end: " hors délai" },
      { level: "urgent", first: true, more: "à mesurer avant de servir", action: "Mesurer" },
    ),
    ...task(
      "fin",
      "haccp-refroidissement-fin",
      { one: "Refroidissement", many: "Refroidissements", end: " à terminer" },
      { level: "semaine", more: "il manque la mesure de fin", action: "Terminer" },
    ),
    // Plus d'un jour : le produit est parti, il reste le registre à tenir. Même partage que la page.
    ...task(
      "oublie",
      "haccp-refroidissement-oublie",
      { one: "Refroidissement oublié", many: "Refroidissements oubliés", end: "" },
      { level: "semaine", more: "à terminer ou à annuler", action: "Terminer" },
    ),
    ...task(
      "produit",
      "haccp-produit",
      { one: "Contrôle de produit", many: "Contrôles de produits", end: " à terminer" },
      { level: "semaine", more: "il manque la mesure de fin", action: "Terminer" },
    ),
  ];
}

export interface ProviderFollowUp {
  establishmentId: string;
  kind: "nuisibles" | "laboratoire";
  provider: string | null;
  /** Prochain passage du contrat. */
  due: string | null;
  endsOn: string | null;
  /** Prélèvements sans résultat noté ; passages nuisibles au lien de signature expiré. Le plus ancien d'abord. */
  awaited: readonly { id: string; on: string }[];
}

/** Nuisibles : quinze jours après la date prévue, un écart est ouvert et a déjà sa tâche. */
const PEST_GAP_DAYS = 15;
const RENEW_DAYS = 30;
const frDay = (iso: string) => iso.split("-").reverse().join("/");

/** Prestataires HACCP : passage en retard, contrat qui se termine ou terminé, résultat d'analyse jamais noté. */
export function fromProviders(
  rows: readonly ProviderFollowUp[],
  today: string,
  place: (establishmentId: string) => string | null,
): TodoTask[] {
  return rows.flatMap((r) => {
    const pest = r.kind === "nuisibles";
    const name = place(r.establishmentId);
    const page = `/haccp/${r.kind}?e=${r.establishmentId}`;
    const task = (
      topic: string,
      t: Pick<TodoTask, "title" | "date" | "minutes" | "href" | "action"> & { detail: string },
    ): TodoTask => ({
      ...t,
      key: `haccp-${r.kind}-${topic}-${r.establishmentId}`,
      module: "haccp",
      level: "semaine",
      detail: [t.detail, r.provider, name].filter(Boolean).join(" · "),
      amount: null,
      ...(name ? { place: name } : {}),
    });
    const out: TodoTask[] = [];
    if (r.due && r.due < today && !(pest && addDays(r.due, PEST_GAP_DAYS) < today))
      out.push(
        task("passage", {
          title: pest ? "Passage nuisibles à demander" : "Passage du laboratoire à demander",
          detail: `prévu vers le ${frDay(r.due)}`,
          date: r.due,
          minutes: 5,
          href: `${page}#noter`,
          action: "Noter",
        }),
      );
    const ended = !!r.endsOn && r.endsOn < today;
    if (r.endsOn && r.endsOn <= addDays(today, RENEW_DAYS) && !(pest && ended))
      out.push(
        task("contrat", {
          title: `Contrat ${pest ? "nuisibles" : "du laboratoire"} ${ended ? "échu" : "à renouveler"}`,
          detail: `${ended ? "depuis le" : "avant le"} ${frDay(r.endsOn)}`,
          date: r.endsOn,
          minutes: 10,
          href: `${page}#contrat`,
          action: "Renouveler",
        }),
      );
    if (pest && r.awaited.length)
      out.push(
        task("signature", {
          title: r.awaited.length > 1 ? "Passages nuisibles jamais signés" : "Passage nuisibles jamais signé",
          detail: `${r.awaited.length > 1 ? `${r.awaited.length} passages, le premier` : "passage"} du ${frDay(r.awaited[0]!.on)}, activité non notée`,
          date: r.awaited[0]!.on,
          minutes: 3 * r.awaited.length,
          href: `${page}&passage=${r.awaited[0]!.id}#passage-${r.awaited[0]!.id}`,
          action: "Faire signer",
        }),
      );
    const old = (pest ? [] : r.awaited).filter((v) => addDays(v.on, RESULTAT_LABO_JOURS) < today);
    if (old.length)
      out.push(
        task("resultat", {
          title: old.length > 1 ? "Résultats d'analyse à noter" : "Résultat d'analyse à noter",
          detail:
            old.length > 1
              ? `${old.length} prélèvements, le premier du ${frDay(old[0]!.on)}`
              : `prélèvement du ${frDay(old[0]!.on)}`,
          date: old[0]!.on,
          minutes: 5 * old.length,
          // Le plus ancien s'ouvre, prêt à noter.
          href: `${page}&resultat=${old[0]!.id}#passage-${old[0]!.id}`,
          action: "Noter",
        }),
      );
    return out;
  });
}

/** PDF de bulletins déposé et pas distribué : tant que des pages restent à vérifier, aucun salarié n'a le sien. */
export function fromPayslips(
  rows: readonly { id: string; establishmentId: string; period: string }[],
  place: (establishmentId: string) => string | null,
): TodoTask[] {
  return rows.map((r) => {
    const name = place(r.establishmentId);
    return {
      key: `rh-bulletins-${r.id}`,
      module: "rh",
      level: "semaine",
      title: `Bulletins ${deMois(monthLabel(r.period))} à distribuer`,
      detail: ["déposés, l'équipe ne les a pas encore", name].filter(Boolean).join(" · "),
      date: null,
      amount: null,
      minutes: 10,
      href: `/rh/bulletins/${r.id}`,
      action: "Vérifier",
      ...(name ? { place: name } : {}),
    };
  });
}

/** Écarts du contrôle des commandes payés en trop et jamais réclamés, sur la même période que la page. */
export function fromOrderGaps(
  rows: readonly {
    orderNumber: string | null;
    supplierName: string;
    establishmentId: string;
    status: string;
    gapHt: Money | null;
  }[],
  place: (establishmentId: string) => string | null,
  /** Plus de commandes que le contrôle n'en compare : le montant ne vaut que pour les plus récentes (C08-219). */
  truncated = false,
): TodoTask[] {
  const list = rows.filter((r) => r.status === "ecart" && r.gapHt && !r.gapHt.isZero());
  if (!list.length) return [];
  const total = Money.sum(list.map((r) => r.gapHt!));
  const one = list.length === 1 ? list[0]! : null;
  const ests = [...new Set(list.map((r) => r.establishmentId))];
  return [
    {
      key: "achats-ecarts",
      module: "achats",
      level: "semaine",
      title: one ? `Écart à réclamer : ${one.supplierName}` : `${list.length} écarts à réclamer aux fournisseurs`,
      detail: [
        `${formatEUR(total)} HT payés en trop${truncated ? ` sur vos ${rows.length} dernières commandes` : ""}`,
        one ? one.orderNumber : names([...new Set(list.map((r) => r.supplierName))]),
        ests.length === 1 ? place(ests[0]!) : null,
      ]
        .filter(Boolean)
        .join(" · "),
      date: null,
      amount: total.amount.toString(),
      minutes: Math.min(3 * list.length, 30),
      href: `/achats/controle?e=${ests.length === 1 ? ests[0] : "all"}&statut=ecart`,
      action: "Réclamer",
    },
  ];
}

/** Plats à la carte dont les allergènes ne sont pas tous vérifiés : l'équipe ne peut pas répondre à un client. */
export function fromAllergens(dishes: readonly { name: string; undeclared: readonly string[] }[]): TodoTask[] {
  const list = dishes.filter((d) => d.undeclared.length > 0);
  if (!list.length) return [];
  return [
    {
      key: "achats-allergenes",
      module: "achats",
      level: "temps",
      title: `Allergènes à compléter : ${plural(list.length, "plat")}`,
      detail: names(list.map((d) => d.name)),
      date: null,
      amount: null,
      minutes: Math.min(3 * list.length, 30),
      href: "/menus/allergenes",
      action: "Compléter",
    },
  ];
}

/** Avoirs attendus. Une demande jamais partie ne se relance pas : elle s'envoie. Au-delà de trois, une seule ligne. */
export function fromCredits(
  list: readonly {
    id: string;
    supplierName: string;
    status: string;
    totalHt: Money;
    days: number;
    place: string | null;
  }[],
): TodoTask[] {
  const base = { module: "achats" as const, level: "semaine" as const, date: null, href: "/achats/controle" };
  if (list.length > 3) {
    const total = Money.sum(list.map((p) => p.totalHt));
    const unsent = list.filter((p) => p.status === "open").length;
    const all = unsent === list.length;
    return [
      {
        ...base,
        key: "achats-avoirs",
        title: all ? `${unsent} demandes d'avoir à envoyer` : `${list.length} avoirs à relancer`,
        detail: `${formatEUR(total)} HT en attente${unsent && !all ? ` · dont ${plural(unsent, "demande")} jamais envoyée${unsent > 1 ? "s" : ""}` : ""}`,
        amount: total.amount.toString(),
        minutes: list.length,
        action: all ? "Envoyer" : "Relancer",
      },
    ];
  }
  return list.map((p) => {
    const unsent = p.status === "open";
    return {
      ...base,
      key: `achats-avoir-${p.id}`,
      title: unsent ? "Demande d'avoir à envoyer" : "Avoir à relancer",
      detail: [
        p.supplierName,
        `${formatEUR(p.totalHt)} HT`,
        unsent ? `prête depuis ${p.days} j, jamais envoyée` : `attendu depuis ${p.days} j`,
        p.place,
      ]
        .filter(Boolean)
        .join(" · "),
      amount: p.totalHt.amount.toString(),
      minutes: 1,
      action: unsent ? "Envoyer" : "Relancer",
    };
  });
}

/**
 * Papiers de sortie à remettre le jour du départ (C08-223). Une personne : sa fiche s'ouvre sur les documents à préparer ;
 * plusieurs : la liste des anciens salariés.
 */
export function fromExitPapers(
  rows: readonly { id: string; establishmentId: string; name: string; leftOn: string }[],
  place: (establishmentId: string) => string | null,
): TodoTask[] {
  return [...new Set(rows.map((r) => r.establishmentId))].map((id) => {
    const mine = rows.filter((r) => r.establishmentId === id);
    const one = mine.length === 1 ? mine[0]! : null;
    return {
      ...line(
        "rh-sortie",
        mine.length,
        { one: "Départ", many: "Départs", end: " : papiers de sortie à remettre" },
        { id, name: place(id) },
        {
          module: "rh",
          level: "semaine",
          minutes: 10 * mine.length,
          detail: one
            ? `${one.name}, contrat terminé le ${one.leftOn.split("-").reverse().join("/")}`
            : names(mine.map((r) => r.name)),
          href: one ? `/equipe/${one.id}?onglet=documents&fenetre=generer` : `/equipe?statut=sortis&e=${id}`,
          action: "Préparer",
        },
      ),
      date: mine[0]!.leftOn,
    };
  });
}

/** Heures du mois passé à envoyer à la comptable, attendues le 10 ; après, le retard se dit (C08-222). */
export function fromMonthToSend(
  m: { establishmentId: string; month: string; late: boolean },
  today: string,
  place: string | null,
): TodoTask {
  return {
    key: `rh-mois-${m.establishmentId}`,
    module: "rh",
    level: "semaine",
    title: `Envoyer ${monthLabel(m.month)} à la comptable${m.late ? " : en retard" : ""}`,
    detail: [m.late ? "attendu avant le 10" : "avant le 10", place].filter(Boolean).join(" · "),
    date: `${today.slice(0, 7)}-10`,
    amount: null,
    minutes: 10,
    href: `/rh/fin-de-mois?e=${m.establishmentId}&mois=${m.month}`,
    action: "Préparer",
    ...(place ? { place } : {}),
  };
}

/** Ventes qui n'arrivent plus (C08-224) : « En bref » disait les chiffres incomplets, rien ne disait quoi faire. */
export function fromMissingSales(
  rows: readonly { id: string; until: string; missing: number; linked: boolean }[],
  place: (establishmentId: string) => string | null,
): TodoTask[] {
  return rows.map((r) => {
    const name = place(r.id);
    return {
      key: `finance-ventes-${r.id}`,
      module: "finance",
      level: "semaine",
      title: r.linked ? "La caisse n'envoie plus de ventes" : "Ventes à importer",
      detail: [
        `dernière vente reçue le ${r.until.split("-").reverse().join("/")}`,
        `${r.missing} jours d'ouverture sans vente`,
        name,
      ]
        .filter(Boolean)
        .join(" · "),
      date: r.until,
      amount: null,
      minutes: 5,
      href: `${r.linked ? "/ventes/caisse" : "/ventes"}?e=${r.id}`,
      action: r.linked ? "Vérifier" : "Importer",
      ...(name ? { place: name } : {}),
    };
  });
}

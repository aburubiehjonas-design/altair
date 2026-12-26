/** Les heures d'une personne, les allergènes, la banque et les moyens de paiement. La première règle reconnue répond. */
export function lecture5(texte: string): string | null {
  // « Combien Lou a travaillé la semaine dernière ? » : ses heures.
  const heuresDe =
    /^combien (?:de temps |d heures )?(?:est ce que )?(?!(?:je|on|nous|vous|ils?|elles?|ca|tu|equipe|qui|de|les|des|mes|mon|nos|notre|ma|chaque|jours?|heures?|tout|toute|sup\w*|creuses?|reelles?|perdues?)(?= ))([a-z]{3,}(?: [a-z]{2,}){0,2}) (?:a|ont) (?:travaille|bosse|fait d heures)(?: d heures)?( .+)?$/.exec(
      // « Combien d'heures Marie Martin a fait hier ? » : le même verbe, une fois les heures nommées.
      texte.replace(/^(combien d heures .* (?:a|ont)) (?:fait|faites?|effectue)(?= |$)/, "$1 travaille"),
    );
  if (heuresDe) return `combien d heures a fait ${heuresDe[1]}${heuresDe[2] ?? ""}`;

  // « Quel plat pour un intolérant au gluten ? », « client allergique aux arachides, quels plats éviter ? » : les fiches.
  const allergene =
    /(?<= )(gluten|lactose|lait|oeufs?|arachides?|cacahuetes?|crustaces?|crevettes?|soja|sesame|noix|noisettes?|amandes?|pistaches?|fruits a coque|celeri|moutarde|poissons?|mollusques?|sulfites?|lupin)(?= |$)/.exec(
      texte,
    )?.[1] ?? (/(?<= |^)c(?:o)?eliaques?(?= |$)/.test(texte) ? "gluten" : null);
  if (
    allergene &&
    /(?<= |^)(?:allergi\w*|intoleran\w*|coeliaques?|celiaques?|supporte\w* pas|digere\w* pas)(?= |$)/.test(texte) &&
    /(?<= |^)(?:plats?|desserts?|entrees?|menus?|carte|manger|mange|(?:proposer|servir|sers|propose|donner|conseiller) quoi|quoi (?:proposer|servir|donner|conseiller))(?= |$)/.test(
      texte,
    )
  )
    return /(?<= |^)(?:evit\w*|contien\w*|interdits?|pas (?:servir|proposer|donner))(?= |$)/.test(texte)
      ? `quels plats contiennent ${allergene}`
      : `quels plats sans ${allergene}`;

  // « Yanis a bossé combien de temps la semaine dernière ? » : la même question, le verbe devant.
  const tempsDe =
    /^(?!(?:je|on|nous|vous|ils?|elles?|ca|tu|les?|la|un|une|mon|mes|qui)(?= ))([a-z]{3,}(?: [a-z]{2,}){0,2}) (?:a|ont) (?:travaille|bosse) combien(?: de temps| d heures)?( .+)?$/.exec(
      texte,
    );
  if (tempsDe) return `combien d heures a fait ${tempsDe[1]}${tempsDe[2] ?? ""}`;

  // « Combien ai-je de contrats en CDD ? » : les personnes, et non les documents à vérifier.
  const contrats =
    /^combien (?:ai je |on a |j ai |y a t il |avons nous )?de contrats? (?:en |de )?(cdd|cdi|extras?|apprentis?|apprentissage)(?: (?:ai je|on a|j ai|avons nous))?$/.exec(
      texte,
    );
  if (contrats) return `combien de salaries en ${contrats[1]}`;

  // « Est-ce que Lou peut travailler dimanche ? » : ce qui est prévu pour Lou ce jour-là.
  const dispo =
    /^(?:est ce que )?(?!(?:je|on|nous|tu|il|elle|un|une|mineur|apprenti|stagiaire|salarie|quelqu|qui)(?= ))([a-z]{3,}) (?:peut|pourrait)(?: il| elle)? (?:venir )?travailler ((?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|demain|ce soir|aujourd hui)(?: (?:midi|soir|matin))?)$/.exec(
      texte,
    );
  if (dispo) return `planning de ${dispo[1]} ${dispo[2]}`;

  if (/^(?:combien (?:de |d ))?(?:jours? de )?repos (?:sont )?obligatoires? par semaine$/.test(texte))
    return "repos hebdomadaire obligatoire";
  if (/^combien de (?:temps|heures?|repos|pause) entre (?:deux|2) (?:services|shifts)$/.test(texte))
    return "coupure entre deux services";

  // « Après avoir tout payé » : le verbe, et non un avoir de fournisseur.
  if (/(?<= )apres avoir (?:tout )?(?:paye|regle)(?= |$)/.test(texte))
    return texte.replace(/apres avoir (?:tout )?(?:paye|regle)/, "une fois tout paye");

  // « Quel sera mon solde fin janvier ? » : la banque à cette date, et non les ventes prévues.
  const solde =
    /^(?:quel (?:sera|serait) |combien (?:il )?(?:y )?aura(?: t il)? (?:sur |en )?|j aurai combien (?:sur |en )?)(?:mon |le |notre )?(?:solde(?: (?:bancaire|en banque|de compte))?|compte(?: en banque| bancaire)?|banque|tresorerie)((?: .+)?)$/.exec(
      texte,
    );
  if (solde) return `combien il me restera en banque${solde[1]}`;

  // « Combien va sortir de mon compte la semaine prochaine ? » : les paiements à venir.
  const sortie =
    /^combien (?:va|vont|doit|devrait) (?:il )?sortir (?:de |du )(?:mon |ma |la |notre )?(?:compte(?: en banque| bancaire)?|banque|tresorerie)((?: .+)?)$/.exec(
      texte,
    );
  if (sortie) return `combien d argent va sortir${sortie[1]}`;

  // « Combien d'argent je dois encore recevoir ? » : ce que les clients doivent, et non vos factures à payer.
  if (
    /^(?:combien (?:d argent )?(?:est ce que )?(?:je |on |il )?(?:dois|doit|me reste|nous reste)(?: a)?|qu est ce que (?:je|on) (?:dois|doit)|quel argent (?:je |on )?(?:dois|doit)) (?:encore )?(?:a )?(?:recevoir|encaisser|toucher|recuperer)$|^qui (?:me|nous) doit (?:encore )?(?:de l argent|combien|des sous)$/.test(
      texte,
    )
  )
    return "factures de mes clients";

  // « À combien j'achète le saumon ? » : le prix de ce produit, et non le total des achats.
  const achete =
    /^(?:a )?(?:combien|quel prix) (?:est ce que )?(?:je |j |on |nous )(?:achetes?|achetons|paie|paye|paies) (?:le |la |les |l |mon |ma |mes )(?!equipe|personnel|loyer|salaires?|charges?|tva|impots?|facture|fournisseurs?|electricite|assurance)([a-z]{3,}(?: [a-z]+)?)$/.exec(
      texte,
    );
  if (achete && /^(?:a |quel prix)/.test(texte)) return `prix du ${achete[1]}`;

  // « Quelle est ma note d'hygiène ? » : les contrôles, et non les avis des clients.
  if (
    /^(?:quelle est |c est quoi |quel est )?(?:ma |mon |notre |la |le )?(?:note|score) (?:d |de l |en |de )hygiene$/.test(
      texte,
    )
  )
    return "score hygiene";

  // « Qu'est-ce qui me coûte trop cher ? » : toutes les charges, et non les seuls salaires.
  if (
    /^(?:qu est ce qui|quoi|qu est ce qu il y a qui) (?:me |nous )?coute(?: le)?(?: plus| trop)?(?: cher)?$/.test(texte)
  )
    return "mes plus grosses charges";

  // « Quand passe le dératiseur ? », « contrat nuisibles » : le registre des nuisibles.
  if (
    /(?<= |^)(?:nuisibles?|derat\w*|desinsect\w*|souris|rats?|cafards?|blattes?)(?= |$)/.test(texte) &&
    !/(?<= |^)(?:avis|achats?|factures?|ventes?|depens\w*|coute\w*)(?= |$)/.test(texte) &&
    // « Il y a une souris dans la réserve » : un fait qui demande un geste, et non la date du dernier passage.
    !/^(?:il y a|(?:j ai|on a|nous avons|j|on)(?: \w+)?) (?:une?|des|deux|plusieurs) /.test(texte)
  )
    return /(?<= |^)haccp nuisibles/.test(texte) ? texte : "controles haccp nuisibles";

  // « Prochaine révision de la hotte » : son document et son échéance.
  const revision =
    /^(?:(?:quand|a quelle date) (?:est|a lieu|faut il faire|se fait|aura lieu) )?(?:la |le )?(?:prochaine?|derniere?)? ?(?:revision|controle|entretien|verification|ramonage|maintenance) (?:de la |du |de l |des |de )(hotte|extincteurs?|chaudiere|gaz|electricite|ascenseur|alarme|climatisation|clim)$/.exec(
      texte,
    );
  if (revision && !texte.startsWith("prochain entretien")) return `prochain entretien de la ${revision[1]}`;

  // « Combien on a encaissé en liquide cette semaine » : un moyen de paiement, et non tout le chiffre.
  const moyen =
    /^(?:combien )?(?:est ce qu |est ce que )?(?:on |j |nous )?(?:a |ai |avons |a t on |ai je )?(?:combien )?(?:encaisse|recu|vendu|rentre|fait|pris)(?: combien)? (?:en |par )(liquide|especes|cash|cb|carte(?: bancaire)?|cheques?|tickets? resto|tickets? restaurants?|titres? restaurants?)((?: .*)?)$/.exec(
      texte,
    );
  if (moyen) return `combien en ${moyen[1]}${moyen[2]}`;

  // « Un groupe de 20 veut venir samedi », « j'ai un groupe de 40, que prévoir ? » : comment le recevoir.
  if (
    /(?<= |^)groupe de \d+(?= )/.test(texte) &&
    /(?<= |^)(?:veut|veulent|voudrait|vient|arrive|prevoir|je prevois|je fais quoi|comment)(?= |$)/.test(texte)
  )
    return `j ai une demande pour ${/groupe de (\d+)/.exec(texte)![1]} personnes`;
  // « Il y a des gros groupes ce week-end ? », « des groupes de plus de 10 samedi » : les grandes tables réservées (CA15-49).
  const groupe =
    /^(?:est ce qu )?(?:il y a |y a t il |j ai |on a )?(?:des |de |un |une |combien de |les )?(?:(?:tres )?(?:gros|grands?|grosses|grandes) )?(?:groupes?|tables?(?= de plus de))(?: reservee?s?)?(?: de (plus de \d{1,3})(?: personnes?| couverts?)?)?(?: (?:de )?(?:prevus?|reservee?s?|attendus?))?((?: .*)?)$/.exec(
      texte,
    );
  if (groupe && !/(?<= |^)(?:whatsapp|sites?|ventes?|ca|chiffre)(?= |$)/.test(texte))
    return `grandes tables reservees${groupe[1] ? ` de ${groupe[1]}` : ""}${groupe[2]}`;

  // « Qui est en retard dans mes fournisseurs », « un fournisseur n'a pas livré » : les livraisons (CA15-49).
  if (
    /(?<= |^)fournisseurs?(?= |$)/.test(texte) &&
    /(?<= |^)(?:en retard|pas (?:encore )?livre\w*|retards?)(?= |$)/.test(texte) &&
    !/(?<= |^)(?:factures?|pay\w*|regl\w*|dois|doit)(?= |$)/.test(texte)
  )
    return "livraisons en retard";

  return null;
}

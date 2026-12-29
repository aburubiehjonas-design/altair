"use server";
import { isQuestion } from "@/lib/search/phrase";
import { peutDemander } from "@/lib/ialtair/droits";
import { routeSession } from "@/lib/auth/session";
import { dansLeDelai } from "@/lib/delai";
import { hasPermission } from "@/lib/auth/permissions";
import { canSearch } from "@/lib/shell/navigation";
import { viewOf } from "@/lib/modules/packs";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import { openSearchGroups } from "@/lib/search/visible";
import { globalSearch, type SearchGroup } from "@/lib/services/core/search";
import { suggestionFor } from "@/lib/services/core/search-suggest";
import { logged } from "@/lib/fallback";
import { todayParis } from "@/lib/web/scope";
import { searchPages } from "@/lib/search/pages";
import { avecOutilsPdf } from "@/lib/search/outils-pdf";
import { helpGroup, missingAnswer } from "@/lib/help";
import { ruleTitle } from "@/lib/help/regle-connue";
import { enToutesLettres } from "@/lib/help/sms";
import { versLeFrancais } from "@/lib/search/autre-langue";
import { motFrancais } from "@/lib/search/autres-langues";
import { emergencyFor, type Emergency } from "@/lib/search/secours";
import { guidesOf } from "@/lib/help/access";
import { searchSettings, withSettings } from "@/lib/shell/settings-index";
import { menuCategories, settingEntries } from "../menu-categories";
import { asText } from "@/lib/web/action-args";

/**
 * Recherche rapide (Ctrl K, UX-05) : mêmes droits que la page /recherche (`canSearch`, organisation et
 * établissements de la personne). Rien pour une tablette ou un compte « Mon planning seulement » ; une session expirée est
 * dite (`expired`), jamais « Aucun résultat » (tour 32).
 */
export async function quickSearchAction(raw: string): Promise<{
  groups: SearchGroup[];
  incomplete: boolean;
  expired?: boolean;
  suggestion?: string | null;
  answer?: string | null;
  rule?: string | null;
  ask?: boolean;
  emergency?: Emergency | null;
}> {
  raw = asText(raw);
  const s = await routeSession();
  if (!s) return { groups: [], incomplete: false, expired: true };
  if (!s.ctx || !s.org || s.tablet || !canSearch(s.ctx)) return { groups: [], incomplete: false };
  const ctx = s.ctx;
  // Tour 2 (pages communes 100/100) : comme /recherche, les pages qui ne sont pas dans la colonne du menu (onglets RH,
  // écrans HACCP) et les mots courants (« fiche de paie », « frigo ») ; la fenêtre retire celles qu'elle montre déjà.
  const session = { ...s, ctx, org: s.org };
  // Ensemble : une base lente ne fait pas attendre deux fois.
  const [{ q, groups, incomplete }, menu, guides] = await Promise.all([
    globalSearch(ctx, typeof raw === "string" ? raw : "", todayParis()),
    menuCategories(session),
    guidesOf(session),
  ]);
  const french = versLeFrancais(q);
  const words = french ?? q;
  const pages = avecOutilsPdf(
    searchPages(menu, words, (permission) => hasPermission(ctx, permission as Parameters<typeof hasPermission>[1])),
    words,
    menu,
  );
  const help = helpGroup(words, guides);
  const open = openSearchGroups(
    [...withSettings(pages, searchSettings(settingEntries(session), words), groups, words), ...(help ? [help] : [])],
    viewOf(s.org),
    isCentralPurchasing(s.user),
  );
  // Rien d'autre que des guides d'aide : le mot connu le plus proche, comme sur la page Recherche.
  const suggestion =
    incomplete || french
      ? null
      : await dansLeDelai(
          suggestionFor(
            ctx,
            q,
            todayParis(),
            open.filter((g) => g.key !== help?.key),
          ),
        ).catch(logged("recherche-proposition", null));
  const answer = french ? motFrancais(french) : missingAnswer(q);
  const emergency = emergencyFor(q) ?? emergencyFor(enToutesLettres(words));
  return {
    groups: open,
    incomplete,
    suggestion,
    answer,
    rule: answer || emergency ? null : ruleTitle(enToutesLettres(words)),
    ask: isQuestion(q) && peutDemander(ctx),
    emergency,
  };
}

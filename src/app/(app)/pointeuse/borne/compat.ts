import "server-only";
import {
  kioskBoardAction,
  kioskOfflineAction,
  kioskPhotoNeededAction,
  kioskPunchAction,
  kioskQrAction,
} from "../actions";

/**
 * Bornes restées ouvertes depuis une version d'avant la v0.894 : elles appellent encore ces actions depuis /tablette et
 * /pointeuse/borne. Next ne sert une action que si la page la référence ; sans cette liste, passée à la borne, l'appel
 * était redirigé et la tablette affichait « Hors ligne ». À retirer quand toutes les bornes ont rechargé (février 2027).
 */
export const ANCIENNES_ACTIONS: readonly unknown[] = [
  kioskBoardAction,
  kioskOfflineAction,
  kioskPhotoNeededAction,
  kioskPunchAction,
  kioskQrAction,
];

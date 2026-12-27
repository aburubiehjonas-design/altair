"use client";
import dynamic from "next/dynamic";
import { auRetourDuReseau } from "@/lib/web/au-retour-du-reseau";
import { HELP_GROUP } from "./org-switcher-groups";
import { OrgSwitcherSelect, type OrgSwitcherProps } from "./org-switcher-select";

/** Recherche réservée à l'équipe ALTAIR : les restaurants ne la téléchargent pas. */
const OrgSwitcherAide = dynamic(() =>
  auRetourDuReseau(() => import("./org-switcher-aide").then((m) => m.OrgSwitcherAide)),
);

/** Sélecteur de restaurant sous le logo : le choix suffit, il s'applique aussitôt. */
export function OrgSwitcher(props: OrgSwitcherProps) {
  return props.groups.some((g) => g.label === HELP_GROUP) ? (
    <OrgSwitcherAide {...props} />
  ) : (
    <OrgSwitcherSelect {...props} title="Changer de restaurant ou de société" />
  );
}

"use client";
import { useEffect, useState } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { PasswordInput } from "@/components/ui/password-input";
import { Input, Label, buttonClass } from "@/components/ui/primitives";
import { Avatar } from "@/components/shell/avatar";
import { PhoneFileInput } from "@/components/team/phone-file-input";
import { shrinkInputPhoto } from "@/lib/web/shrink-photo";
import { disconnectDevicesAction } from "./appareils/actions";
import { deleteAccountAction, removePhotoAction, renameAccountAction, savePhotoAction } from "./compte-actions";

export function PhotoForm({ photo }: { photo: string | null }) {
  return (
    <div className="space-y-3">
      {photo && <Avatar initials="" photo={photo} className="h-20 w-20" />}
      <ActionForm action={savePhotoAction} submit={photo ? "Changer la photo" : "Enregistrer la photo"} reset>
        <PhoneFileInput
          id="cp-photo"
          name="photo"
          accept="image/*"
          title="Choisir une photo"
          hint="Le centre de l'image est gardé"
          prepare={(input) => void shrinkInputPhoto(input, { maxSide: 800 })}
        />
      </ActionForm>
      {photo && (
        <ActionForm
          action={removePhotoAction}
          submit="Retirer la photo"
          pending="Retrait…"
          buttonClass={buttonClass("secondary", "md")}
        />
      )}
    </div>
  );
}

export function NameForm({ name }: { name: string }) {
  return (
    <ActionForm action={renameAccountAction} submit="Enregistrer mon nom">
      <div>
        <Label htmlFor="cp-name" required>
          Nom affiché
        </Label>
        <Input id="cp-name" name="name" autoComplete="name" required maxLength={80} defaultValue={name} key={name} />
        <p className="mt-1 text-xs text-muted">Votre équipe le voit dans le menu, le journal et les relevés.</p>
      </div>
    </ActionForm>
  );
}

export function DisconnectOthersForm({ confirm }: { confirm: string }) {
  // Notifications de CE navigateur : leur adresse est envoyée pour ne pas les couper avec celles des autres appareils.
  const [endpoint, setEndpoint] = useState("");
  useEffect(() => {
    let alive = true;
    void navigator.serviceWorker
      ?.getRegistration()
      .then((r) => r?.pushManager?.getSubscription())
      .then((sub) => {
        if (alive && sub) setEndpoint(sub.endpoint);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return (
    <ActionForm
      className="mt-3"
      action={disconnectDevicesAction}
      hidden={{ tous: "1", endpoint }}
      submit="Déconnecter tous les autres appareils"
      pending="Déconnexion…"
      confirm={confirm}
      buttonClass="h-11 w-full rounded-btn border border-danger/30 bg-surface text-sm font-semibold text-danger"
    />
  );
}

export function DeleteAccountForm({ word }: { word: string }) {
  return (
    <ActionForm
      action={deleteAccountAction}
      submit="Supprimer mon compte"
      pending="Suppression…"
      buttonClass={buttonClass("danger", "md")}
    >
      <div>
        <Label htmlFor="cp-del-pw" required>
          Mot de passe actuel
        </Label>
        <PasswordInput id="cp-del-pw" name="password" autoComplete="current-password" required />
      </div>
      <div>
        <Label htmlFor="cp-del-word" required>
          Tapez {word} pour confirmer
        </Label>
        <Input
          id="cp-del-word"
          name="confirm"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          required
        />
      </div>
    </ActionForm>
  );
}

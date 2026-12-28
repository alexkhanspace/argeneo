import type { HouseholdInviteDto } from '@shared/api-types';
import { formatDateFr, NBSP } from '@/lib/format';

/**
 * Partage d'une invitation à créer son foyer : lien, textes (SMS, WhatsApp, e-mail) et copie.
 * Le lien est construit sur l'origine courante (même adresse que l'app utilisée par l'admin) ;
 * en production elle est identique à `HouseholdInviteDto.url` (KOURSES_PUBLIC_URL).
 */

export function invitationLink(code: string): string {
  return `${window.location.origin}/bienvenue?invitation=${encodeURIComponent(code)}`;
}

/** Prénom seul (« Marie Dupont » -> « Marie »). */
export function firstName(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] ?? '';
}

/** Phrase d'accroche sans le lien (navigator.share ajoute le lien lui-même). */
export function inviteIntro(invite: Pick<HouseholdInviteDto, 'inviteeName'>): string {
  const name = firstName(invite.inviteeName);
  const head = name ? `${name}, je` : 'Je';
  return `${head} t’invite sur Kourses pour planifier tes menus et tes courses${NBSP}:`;
}

/** Message complet (SMS, WhatsApp, copie) : « Marie, je t’invite sur Kourses … : https://… ». */
export function inviteMessage(invite: Pick<HouseholdInviteDto, 'inviteeName' | 'code'>): string {
  return `${inviteIntro(invite)} ${invitationLink(invite.code)}`;
}

export function smsHref(invite: Pick<HouseholdInviteDto, 'inviteeName' | 'code'>): string {
  return `sms:?&body=${encodeURIComponent(inviteMessage(invite))}`;
}

export function whatsappHref(invite: Pick<HouseholdInviteDto, 'inviteeName' | 'code'>): string {
  return `https://wa.me/?text=${encodeURIComponent(inviteMessage(invite))}`;
}

/** mailto: avec sujet et corps (retours à la ligne CRLF, RFC 6068). */
export function mailtoHref(invite: Pick<HouseholdInviteDto, 'inviteeName' | 'inviteeEmail' | 'code' | 'expiresAt'>, inviterName: string): string {
  const name = firstName(invite.inviteeName);
  const signature = firstName(inviterName);
  const lines = [
    name ? `Bonjour ${name},` : 'Bonjour,',
    '',
    'Je t’invite sur Kourses, l’application que j’utilise pour planifier les menus de la semaine et préparer la liste de courses, avec les prix Leclerc.',
    '',
    `Ton foyer sera rien qu’à toi${NBSP}: tes recettes, tes menus et ta liste de courses restent privés.`,
    '',
    `Pour créer ton foyer, ouvre ce lien (valable jusqu’au ${formatDateFr(invite.expiresAt, 'dayMonth')}, une seule fois)${NBSP}:`,
    invitationLink(invite.code),
    '',
    signature ? `À bientôt,\r\n${signature}` : 'À bientôt\u202f!',
  ];
  const subject = name ? `${name}, je t’invite à créer ton foyer sur Kourses` : 'Invitation à créer ton foyer sur Kourses';
  const to = invite.inviteeEmail ? encodeURIComponent(invite.inviteeEmail).replace(/%40/g, '@') : '';
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join('\r\n'))}`;
}

export function canNativeShare(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

/** Feuille de partage du téléphone. false = annulée ; lève une erreur si le partage échoue. */
export async function nativeShare(invite: Pick<HouseholdInviteDto, 'inviteeName' | 'code'>): Promise<boolean> {
  try {
    await navigator.share({ title: 'Invitation Kourses', text: inviteIntro(invite), url: invitationLink(invite.code) });
    return true;
  } catch (err) {
    if ((err as Error).name === 'AbortError') return false;
    throw err;
  }
}

/** Copie dans le presse-papiers, avec repli pour les contextes non sécurisés. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Repli ci-dessous (contexte non sécurisé, permission refusée).
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

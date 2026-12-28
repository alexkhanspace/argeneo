import crypto from 'node:crypto';
import { z } from 'zod';
import type { HouseholdInviteDto, HouseholdInviteStatus, InvitationCheckResponse, IsoDateTime, Uuid } from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { conflict, HttpError, notFound } from '../../lib/errors';

/**
 * Invitations à créer SON PROPRE foyer (module « invites »).
 *
 * L'inscription libre est fermée : passé le premier compte, un nouveau foyer ne peut être
 * créé qu'avec une invitation émise par l'administrateur de la plateforme
 * (users.is_admin). Chaque invitation ne sert qu'une fois (POST /auth/register avec
 * `householdInviteCode`, verrou FOR UPDATE).
 */

/** Alphabet lisible : sans 0/O/1/I (32 caractères, tirage uniforme sur un octet). */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const HOUSEHOLD_INVITE_CODE_LENGTH = 10;
const CODE_RE = /^[A-HJ-NP-Z2-9]{10}$/;

export const INVITE_DAYS_DEFAULT = 30;
export const INVITE_DAYS_MAX = 90;
export const INVITE_NAME_MAX = 60;
export const INVITE_EMAIL_MAX = 200;
export const INVITE_NOTE_MAX = 300;

/** Code d'invitation à créer un foyer (10 caractères lisibles). */
export function newHouseholdInviteCode(): string {
  const bytes = crypto.randomBytes(HOUSEHOLD_INVITE_CODE_LENGTH);
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

/** Code saisi ou collé -> forme canonique (« abcd-efgh 23 » -> « ABCDEFGH23 »). */
export function cleanHouseholdInviteCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function isHouseholdInviteCode(code: string): boolean {
  return CODE_RE.test(code);
}

// -----------------------------------------------------------------------------
// Validation
// -----------------------------------------------------------------------------

/** Texte facultatif : espaces de bord retirés, chaîne vide -> null. */
const optionalText = (max: number, label: string) =>
  z
    .string({ invalid_type_error: 'texte attendu' })
    .trim()
    .max(max, `${label} : ${max} caractères maximum`)
    .nullish()
    .transform((v) => (v ? v : null));

export const CreateInviteSchema = z
  .object({
    inviteeName: optionalText(INVITE_NAME_MAX, 'prénom'),
    inviteeEmail: z
      .string({ invalid_type_error: 'texte attendu' })
      .trim()
      .toLowerCase()
      .max(INVITE_EMAIL_MAX, `e-mail : ${INVITE_EMAIL_MAX} caractères maximum`)
      .nullish()
      .transform((v) => (v ? v : null))
      .refine((v) => v === null || z.string().email().safeParse(v).success, { message: 'adresse e-mail invalide' }),
    note: optionalText(INVITE_NOTE_MAX, 'note'),
    expiresInDays: z
      .number({ invalid_type_error: 'nombre de jours attendu' })
      .int('nombre entier de jours attendu')
      .min(1, `durée entre 1 et ${INVITE_DAYS_MAX} jours attendue`)
      .max(INVITE_DAYS_MAX, `durée entre 1 et ${INVITE_DAYS_MAX} jours attendue`)
      .optional(),
  })
  .strict();

export type CreateInviteInput = z.infer<typeof CreateInviteSchema>;

// -----------------------------------------------------------------------------
// Mapping
// -----------------------------------------------------------------------------

export interface InviteRow {
  id: Uuid;
  code: string;
  created_by: Uuid | null;
  invitee_name: string | null;
  invitee_email: string | null;
  note: string | null;
  created_at: IsoDateTime;
  expires_at: IsoDateTime;
  used_at: IsoDateTime | null;
  used_by: Uuid | null;
  household_id: Uuid | null;
  revoked_at: IsoDateTime | null;
  /** Jointure (listes) : nom du foyer créé. */
  household_name?: string | null;
}

/** Statut calculé : une invitation utilisée reste « used » même après son expiration. */
export function inviteStatus(row: Pick<InviteRow, 'used_at' | 'revoked_at' | 'expires_at'>, now: Date = new Date()): HouseholdInviteStatus {
  if (row.used_at) return 'used';
  if (row.revoked_at) return 'revoked';
  if (new Date(row.expires_at).getTime() <= now.getTime()) return 'expired';
  return 'pending';
}

/** Lien à partager (page /bienvenue du front). */
export function inviteUrl(publicUrl: string, code: string): string {
  return `${publicUrl.replace(/\/+$/, '')}/bienvenue?invitation=${encodeURIComponent(code)}`;
}

export function mapInvite(row: InviteRow, publicUrl: string, now: Date = new Date()): HouseholdInviteDto {
  return {
    id: row.id,
    code: row.code,
    url: inviteUrl(publicUrl, row.code),
    inviteeName: row.invitee_name,
    inviteeEmail: row.invitee_email,
    note: row.note,
    status: inviteStatus(row, now),
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    usedAt: row.used_at,
    revokedAt: row.revoked_at,
    householdName: row.used_at ? (row.household_name ?? null) : null,
  };
}

const SELECT_INVITE = `SELECT i.*, h.name AS household_name
                         FROM household_invites i
                         LEFT JOIN households h ON h.id = i.household_id`;

// -----------------------------------------------------------------------------
// Administration (POST/GET/DELETE /api/invites)
// -----------------------------------------------------------------------------

export async function getInvite(db: Queryable, id: Uuid, publicUrl: string): Promise<HouseholdInviteDto> {
  const row = await db.one<InviteRow>(`${SELECT_INVITE} WHERE i.id = $1`, [id], 'Invitation introuvable.');
  return mapInvite(row, publicUrl);
}

/** Toutes les invitations de la plateforme, plus récentes d'abord. */
export async function listInvites(db: Queryable, publicUrl: string, limit = 200): Promise<HouseholdInviteDto[]> {
  const rows = await db.many<InviteRow>(`${SELECT_INVITE} ORDER BY i.created_at DESC, i.id LIMIT $1`, [limit]);
  const now = new Date();
  return rows.map((r) => mapInvite(r, publicUrl, now));
}

export async function createInvite(db: Queryable, createdBy: Uuid, input: CreateInviteInput, publicUrl: string): Promise<HouseholdInviteDto> {
  const days = input.expiresInDays ?? INVITE_DAYS_DEFAULT;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const row = await db.one<InviteRow>(
        `INSERT INTO household_invites (code, created_by, invitee_name, invitee_email, note, expires_at)
         VALUES ($1, $2, $3, $4, $5, now() + make_interval(days => $6::int))
         RETURNING *`,
        [newHouseholdInviteCode(), createdBy, input.inviteeName, input.inviteeEmail, input.note, days],
      );
      return mapInvite(row, publicUrl);
    } catch (err) {
      // Collision de code (très improbable) : on retente.
      if ((err as { code?: string }).code !== '23505') throw err;
    }
  }
  throw new Error("Impossible de générer un code d'invitation unique.");
}

/** Révoque une invitation non utilisée (idempotent si déjà révoquée). */
export async function revokeInvite(db: Queryable, id: Uuid, publicUrl: string): Promise<HouseholdInviteDto> {
  const row = await db.maybeOne<InviteRow>('SELECT * FROM household_invites WHERE id = $1 FOR UPDATE', [id]);
  if (!row) throw notFound('Invitation introuvable.');
  if (row.used_at) throw conflict('Cette invitation a déjà servi à créer un foyer : elle ne peut plus être révoquée.');
  if (!row.revoked_at) await db.exec('UPDATE household_invites SET revoked_at = now() WHERE id = $1', [id]);
  return getInvite(db, id, publicUrl);
}

// -----------------------------------------------------------------------------
// Côté invité (GET /api/auth/invitation/:code, POST /api/auth/register)
// -----------------------------------------------------------------------------

interface InviteWithInviter extends InviteRow {
  inviter_name: string | null;
  inviter_household_id: Uuid | null;
}

async function findByCode(db: Queryable, code: string, lock: boolean): Promise<InviteWithInviter | null> {
  if (!isHouseholdInviteCode(code)) return null;
  if (lock) {
    // FOR UPDATE ne s'applique qu'à la table verrouillée (pas à la jointure facultative).
    const row = await db.maybeOne<InviteRow>('SELECT * FROM household_invites WHERE code = $1 FOR UPDATE', [code]);
    if (!row) return null;
    const inviter = row.created_by
      ? await db.maybeOne<{ display_name: string; household_id: Uuid }>('SELECT display_name, household_id FROM users WHERE id = $1', [row.created_by])
      : null;
    return { ...row, inviter_name: inviter?.display_name ?? null, inviter_household_id: inviter?.household_id ?? null };
  }
  return db.maybeOne<InviteWithInviter>(
    `SELECT i.*, u.display_name AS inviter_name, u.household_id AS inviter_household_id
       FROM household_invites i
       LEFT JOIN users u ON u.id = i.created_by
      WHERE i.code = $1`,
    [code],
  );
}

/** Prénom seul (« Alex Martin » -> « Alex ») : la page publique n'en montre pas plus. */
function firstName(name: string | null): string | null {
  const first = name?.trim().split(/\s+/)[0];
  return first ? first : null;
}

/** Vérification publique d'un code : valide ou raison du refus, prénoms seulement. */
export async function checkInvitation(db: Queryable, rawCode: string): Promise<InvitationCheckResponse> {
  const row = await findByCode(db, cleanHouseholdInviteCode(rawCode), false);
  if (!row) return { valid: false, inviterName: null, inviteeName: null, reason: 'unknown' };
  const status = inviteStatus(row);
  const base = { inviterName: firstName(row.inviter_name), inviteeName: row.invitee_name };
  return status === 'pending' ? { valid: true, ...base } : { valid: false, ...base, reason: status };
}

/** Messages d'erreur (inscription avec une invitation inutilisable). */
const INVITE_ERRORS: Record<Exclude<HouseholdInviteStatus, 'pending'> | 'unknown', [code: string, message: string]> = {
  unknown: ['invite_unknown', 'Invitation inconnue : vérifiez le lien reçu ou demandez une nouvelle invitation.'],
  expired: ['invite_expired', 'Cette invitation a expiré : demandez-en une nouvelle à la personne qui vous invite.'],
  used: ['invite_used', 'Cette invitation a déjà été utilisée pour créer un foyer. Connectez-vous ou demandez une nouvelle invitation.'],
  revoked: ['invite_revoked', 'Cette invitation a été annulée : demandez-en une nouvelle à la personne qui vous invite.'],
};

/** 403 avec un code machine stable (invite_unknown, invite_expired, invite_used, invite_revoked). */
export function inviteError(reason: keyof typeof INVITE_ERRORS): HttpError {
  const [code, message] = INVITE_ERRORS[reason];
  return new HttpError(403, code, message);
}

/**
 * À appeler DANS la transaction d'inscription : verrouille l'invitation (FOR UPDATE, une
 * inscription concurrente attend puis voit `used_at`) et lève une erreur si elle n'est plus
 * utilisable.
 */
export async function lockUsableInvite(tx: Queryable, rawCode: string): Promise<InviteWithInviter> {
  const row = await findByCode(tx, cleanHouseholdInviteCode(rawCode), true);
  if (!row) throw inviteError('unknown');
  const status = inviteStatus(row);
  if (status !== 'pending') throw inviteError(status);
  return row;
}

/** Marque l'invitation utilisée (même transaction que la création du foyer). */
export async function markInviteUsed(tx: Queryable, inviteId: Uuid, userId: Uuid, householdId: Uuid): Promise<void> {
  const n = await tx.exec(
    `UPDATE household_invites SET used_at = now(), used_by = $2, household_id = $3
      WHERE id = $1 AND used_at IS NULL AND revoked_at IS NULL`,
    [inviteId, userId, householdId],
  );
  if (n !== 1) throw inviteError('used');
}

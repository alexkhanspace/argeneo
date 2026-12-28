-- =============================================================================
-- Invitations à créer un foyer + administrateur de la plateforme.
--
-- L'inscription libre reste fermée : un nouveau foyer (totalement séparé, toutes
-- les données étant isolées par household_id) ne peut être créé qu'avec une
-- invitation émise par l'administrateur. L'administrateur gère aussi le catalogue
-- Leclerc, global et partagé par tous les foyers.
-- =============================================================================

-- Administrateur de la plateforme (indépendant du rôle owner/member dans son foyer).
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_admin boolean NOT NULL DEFAULT false;

-- Le propriétaire du foyer le plus ancien devient administrateur (compte déjà en
-- production). Sur une base vide, c'est le premier compte créé qui le sera (register).
UPDATE users SET is_admin = true
 WHERE id = (
   SELECT u.id
     FROM users u
     JOIN households h ON h.id = u.household_id
    WHERE u.role = 'owner'
    ORDER BY h.created_at, u.created_at, u.id
    LIMIT 1
 )
   AND NOT EXISTS (SELECT 1 FROM users WHERE is_admin);

-- Invitations à créer son propre foyer. Statut calculé (voir modules/invites/service.ts) :
-- revoked_at -> revoked, used_at -> used, expires_at dépassé -> expired, sinon pending.
CREATE TABLE IF NOT EXISTS household_invites (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- 10 caractères lisibles, sans 0/O/1/I.
  code           text NOT NULL UNIQUE CHECK (code ~ '^[A-HJ-NP-Z2-9]{10}$'),
  created_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  invitee_name   text,
  invitee_email  text,
  note           text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL DEFAULT now() + interval '30 days',
  used_at        timestamptz,
  used_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  -- Foyer créé avec l'invitation.
  household_id   uuid REFERENCES households(id) ON DELETE SET NULL,
  revoked_at     timestamptz,
  CHECK (expires_at > created_at)
);

-- Liste des invitations (plus récentes d'abord).
CREATE INDEX IF NOT EXISTS household_invites_created_idx ON household_invites (created_at DESC);

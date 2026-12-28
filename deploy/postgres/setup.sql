-- =============================================================================
-- Kourses — rôle et base PostgreSQL (idempotent, rejouable à chaque déploiement)
-- =============================================================================
-- Exécuté par provision.sh en tant que superutilisateur « postgres », dans le
-- PostgreSQL local déjà utilisé par Argeneo. Rien ici ne touche à Argeneo :
-- seuls le rôle « kourses » et la base « kourses » sont créés ou ajustés.
--
-- Variables psql (provision.sh les envoie par l'entrée standard, jamais sur la
-- ligne de commande, pour que le mot de passe n'apparaisse pas dans « ps ») :
--   kourses_pw  mot de passe du rôle = KOURSES_DB_PASSWORD de /etc/kourses/kourses.env
--   db_locale   locale de la base à sa création (ex. fr_FR.utf8), '' = locale du cluster
--
-- Exécution manuelle (équivalente) :
--   sudo -u postgres psql -X -v ON_ERROR_STOP=1 -v kourses_pw='…' -v db_locale='' \
--        -d postgres -f deploy/postgres/setup.sql
--
-- Le SCHÉMA est créé par les migrations du backend au démarrage (backend/migrations).
-- =============================================================================

\set ON_ERROR_STOP on

\if :{?kourses_pw}
\else
  \echo 'ERREUR : variable kourses_pw absente (mot de passe du rôle kourses).'
  DO $$ BEGIN RAISE EXCEPTION 'kourses_pw manquant'; END $$;
\endif

\if :{?db_locale}
\else
  \set db_locale ''
\endif

-- Le mot de passe ne doit jamais finir dans les journaux du serveur.
SET log_statement = 'none';
SET log_min_duration_statement = -1;
-- Vérificateur SCRAM (pg_hba exige scram-sha-256 sur 127.0.0.1), quel que soit
-- le réglage par défaut du serveur (md5 sur les versions anciennes).
SET password_encryption = 'scram-sha-256';

-- --- Rôle ---------------------------------------------------------------------
-- psql n'interpole pas :'var' dans un bloc DO : on génère la requête avec
-- format(%L) et on l'exécute avec \gexec.
SELECT format('CREATE ROLE kourses LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD %L',
              :'kourses_pw')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'kourses')
\gexec

-- Synchronise le mot de passe (et les attributs) avec le fichier d'environnement.
SELECT format('ALTER ROLE kourses WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD %L',
              :'kourses_pw')
\gexec

-- --- Base -----------------------------------------------------------------------
-- CREATE DATABASE est interdit dans une transaction ou un bloc DO : \gexec.
SELECT format('CREATE DATABASE kourses OWNER kourses ENCODING %L TEMPLATE template0%s',
              'UTF8',
              CASE WHEN :'db_locale' <> ''
                   THEN format(' LC_COLLATE %L LC_CTYPE %L', :'db_locale', :'db_locale')
                   ELSE '' END)
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'kourses')
\gexec

ALTER DATABASE kourses OWNER TO kourses;
-- Isolation : par défaut PUBLIC peut se connecter à toute nouvelle base.
-- Seul le rôle kourses (propriétaire) y accède ; Argeneo n'y a pas accès.
REVOKE ALL ON DATABASE kourses FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE kourses TO kourses;
-- Application familiale française : les calculs de dates côté SQL se font à l'heure de Paris.
ALTER DATABASE kourses SET timezone TO 'Europe/Paris';

-- --- Extensions (en superutilisateur, dans la base kourses) -----------------------
-- La migration 001 fait aussi CREATE EXTENSION IF NOT EXISTS : les créer ici
-- évite tout problème de droits pour le rôle kourses (non superutilisateur).
\connect kourses
SET log_statement = 'none';
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

\echo 'Kourses : rôle et base PostgreSQL prêts (le schéma est appliqué par les migrations au démarrage).'

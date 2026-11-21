-- ============================================================================
-- Tarbiyah Institute — nothing is reachable until it is granted
-- ============================================================================
-- The hosted project was created with Supabase's locked-down defaults: a new
-- table, function or sequence in `public` gives the API roles (anon,
-- authenticated, service_role) nothing they can read or write, and every
-- migration after this one grants exactly what it means to. Production has
-- run that way from the start.
--
-- A fresh local stack (`supabase start`) starts the other way round —
-- everything granted to everyone — so a rebuild from these files used to end
-- up far more open than production, and could hide a missing grant that would
-- break on the real site. This file makes every rebuild start where
-- production started.
--
-- Recorded in production's history on 21 Nov 2026 without being re-run:
-- production's defaults already read exactly this.
-- ============================================================================

alter default privileges for role postgres in schema public
  revoke select, insert, update, delete on tables from anon, authenticated, service_role;

alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated, service_role;

alter default privileges for role postgres in schema public
  revoke execute on functions from public, anon, authenticated, service_role;

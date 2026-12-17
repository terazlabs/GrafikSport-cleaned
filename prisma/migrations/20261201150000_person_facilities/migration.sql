-- The facilities a signed-in person has a role at, for the home page: a list
-- of links to them (fix found by the owner, 2026-12-01: after sign-in the home
-- page showed no way to reach a facility's groups and schedule).
--
-- Facility tables are protected by row-level security per facility, so with
-- no facility selected nothing can be read. This is a narrow security definer
-- function, like accept_team_invitations() (migration 20261130110000) and
-- facility_ids_for_jobs() (migration 20261130140000). It returns only the
-- facilities where the given login's person holds a role, with their names
-- and nothing else: not the roles, not other people, not other facilities.
--
-- The function is owned by a role made only for it (grafiksport_person_facilities):
-- NOLOGIN, not a superuser, unable to bypass row-level security, and let in by
-- its own policies to read these four columns, nothing else. So it doesn't
-- depend on whether the migration role bypasses row-level security, which
-- differs between Docker (a superuser) and Neon (an owner subject to FORCE).

-- The role that owns person_facilities(). NOLOGIN: nobody connects as it.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_roles WHERE rolname = 'grafiksport_person_facilities'
  ) THEN
    CREATE ROLE grafiksport_person_facilities
      NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
EXCEPTION
  -- Created meanwhile by a migration of another database on the same server.
  WHEN duplicate_object OR unique_violation THEN NULL;
END
$$;

GRANT USAGE ON SCHEMA "public" TO grafiksport_person_facilities;
-- The facility's name, and its id for the join.
GRANT SELECT ("id", "name") ON "facility" TO grafiksport_person_facilities;
CREATE POLICY facility_name_for_person_facilities ON "facility" FOR SELECT
  TO grafiksport_person_facilities USING (true);
-- The login's person, and the roles' facility and person.
GRANT SELECT ("id", "person_id") ON "auth_user" TO grafiksport_person_facilities;
GRANT SELECT ("facility_id", "person_id") ON "facility_role" TO grafiksport_person_facilities;
CREATE POLICY facility_role_for_person_facilities ON "facility_role" FOR SELECT
  TO grafiksport_person_facilities USING (true);

-- The facilities of one login's person, in name order. Runs with no facility
-- selected, as signing in does.
CREATE FUNCTION person_facilities(login_id uuid)
  RETURNS TABLE (facility_id uuid, facility_name text)
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
  AS $$
BEGIN
  IF current_facility_id() IS NOT NULL THEN
    RAISE EXCEPTION 'person_facilities() runs with no facility selected';
  END IF;
  RETURN QUERY
    SELECT DISTINCT f.id, f.name
      FROM public.auth_user AS u
      JOIN public.facility_role AS r ON r.person_id = u.person_id
      JOIN public.facility AS f ON f.id = r.facility_id
     WHERE u.id = login_id
     ORDER BY f.name, f.id;
END
$$;

-- Hand the function to its role (as for accept_team_invitations()).
DO $$
BEGIN
  IF NOT pg_has_role(current_user, 'grafiksport_person_facilities', 'SET') THEN
    EXECUTE format('GRANT grafiksport_person_facilities TO %I', current_user);
  END IF;
END
$$;
GRANT CREATE ON SCHEMA "public" TO grafiksport_person_facilities;
ALTER FUNCTION person_facilities(uuid) OWNER TO grafiksport_person_facilities;
REVOKE CREATE ON SCHEMA "public" FROM grafiksport_person_facilities;

REVOKE ALL ON FUNCTION person_facilities(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION person_facilities(uuid) TO grafiksport_app;

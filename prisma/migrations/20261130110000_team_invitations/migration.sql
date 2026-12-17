
-- CreateTable
CREATE TABLE "team_invitation" (
    "id" UUID NOT NULL,
    "facility_id" UUID NOT NULL DEFAULT current_facility_id(),
    "email" TEXT NOT NULL,
    "roles" "facility_role_kind"[],
    "invited_by_id" UUID,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "team_invitation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "team_invitation_email_idx" ON "team_invitation"("email");

-- CreateIndex
CREATE UNIQUE INDEX "team_invitation_facility_id_email_key" ON "team_invitation"("facility_id", "email");

-- AddForeignKey
ALTER TABLE "team_invitation" ADD CONSTRAINT "team_invitation_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_invitation" ADD CONSTRAINT "team_invitation_invited_by_id_fkey" FOREIGN KEY ("invited_by_id") REFERENCES "person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "team_invitation" ADD CONSTRAINT "team_invitation_roles_check" CHECK (
  "roles" IS NOT NULL
  AND "roles" <@ ARRAY['STAFF', 'COACH', 'COORDINATOR']::"facility_role_kind"[]
  AND "roles" && ARRAY['STAFF', 'COACH']::"facility_role_kind"[]
);
ALTER TABLE "team_invitation" ADD CONSTRAINT "team_invitation_email_check" CHECK (
  "email" = lower("email")
);

-- Row-level security ----------------------------------------------------------

-- team_invitation: facility-owned, like facility_role.
ALTER TABLE "team_invitation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "team_invitation" FORCE ROW LEVEL SECURITY;
CREATE POLICY team_invitation_current_facility ON "team_invitation"
  USING ("facility_id" = current_facility_id())
  WITH CHECK ("facility_id" = current_facility_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON "team_invitation" TO grafiksport_app;

-- Accepting invitations at sign-in --------------------------------------------

-- The role that owns accept_team_invitations(). NOLOGIN: nobody connects as
-- it; it acts only through the function. Roles belong to the whole server,
-- so it may exist already.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_roles WHERE rolname = 'grafiksport_invitation_matcher'
  ) THEN
    CREATE ROLE grafiksport_invitation_matcher
      NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
EXCEPTION
  -- Created meanwhile by a migration of another database on the same server.
  WHEN duplicate_object OR unique_violation THEN NULL;
END
$$;

-- What the function needs, and nothing more. Row-level security still
-- applies to the role: these policies are its only way in.
GRANT USAGE ON SCHEMA "public" TO grafiksport_invitation_matcher;
GRANT SELECT ON "auth_user" TO grafiksport_invitation_matcher;
GRANT SELECT, DELETE ON "team_invitation" TO grafiksport_invitation_matcher;
GRANT INSERT ON "facility_role" TO grafiksport_invitation_matcher;
CREATE POLICY team_invitation_accept_read ON "team_invitation" FOR SELECT
  TO grafiksport_invitation_matcher USING (true);
CREATE POLICY team_invitation_accept_delete ON "team_invitation" FOR DELETE
  TO grafiksport_invitation_matcher USING (true);
CREATE POLICY facility_role_accept_invitation ON "facility_role" FOR INSERT
  TO grafiksport_invitation_matcher WITH CHECK (true);
-- auth_user needs no policy of its own: its global policy lets anyone read it
-- while no facility is selected, which the function insists on.

-- Grants the roles of every unexpired invitation for this login's e-mail, at
-- every facility that sent one, then deletes those invitations. Returns how
-- many invitations it accepted.
--
-- Only a login whose e-mail is confirmed counts, so signing up with someone
-- else's address gets nothing. The caller learns only a count, never which
-- facilities invited the person. Runs with no facility selected (the plain
-- client), like everything about signing in.
CREATE FUNCTION accept_team_invitations(login_id uuid) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
  AS $$
DECLARE
  login_person uuid;
  login_email text;
  accepted integer;
BEGIN
  IF current_facility_id() IS NOT NULL THEN
    RAISE EXCEPTION 'accept_team_invitations() runs with no facility selected';
  END IF;

  SELECT u.person_id, lower(u.email) INTO login_person, login_email
    FROM public.auth_user AS u
   WHERE u.id = login_id AND u.email_verified;
  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  WITH taken AS (
    DELETE FROM public.team_invitation AS i
     WHERE i.email = login_email AND i.expires_at > now()
    RETURNING i.facility_id, i.roles
  ), granted AS (
    INSERT INTO public.facility_role (id, facility_id, person_id, kind)
    SELECT gen_random_uuid(), taken.facility_id, login_person, granted_role
      FROM taken CROSS JOIN LATERAL unnest(taken.roles) AS granted_role
    -- A role they already hold there stays as it is. No conflict target, as
    -- naming one needs SELECT on facility_role, which the role doesn't have.
    ON CONFLICT DO NOTHING
  )
  SELECT count(*)::integer INTO accepted FROM taken;

  RETURN accepted;
END
$$;

-- Hand the function to its role. Changing an owner needs the migration role
-- to be a member of the new owner, and the new owner to be allowed to create
-- in the schema, which it is only for this moment. (A superuser, as in
-- Docker, needs neither.)
DO $$
BEGIN
  IF NOT pg_has_role(current_user, 'grafiksport_invitation_matcher', 'SET') THEN
    EXECUTE format('GRANT grafiksport_invitation_matcher TO %I', current_user);
  END IF;
END
$$;
GRANT CREATE ON SCHEMA "public" TO grafiksport_invitation_matcher;
ALTER FUNCTION accept_team_invitations(uuid) OWNER TO grafiksport_invitation_matcher;
REVOKE CREATE ON SCHEMA "public" FROM grafiksport_invitation_matcher;

REVOKE ALL ON FUNCTION accept_team_invitations(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION accept_team_invitations(uuid) TO grafiksport_app;

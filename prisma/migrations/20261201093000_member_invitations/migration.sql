ALTER TABLE "team_invitation" DROP CONSTRAINT "team_invitation_roles_check";
ALTER TABLE "team_invitation" ADD CONSTRAINT "team_invitation_roles_check" CHECK (
  "roles" IS NOT NULL
  AND cardinality("roles") > 0
  AND "roles" <@ ARRAY['STAFF', 'COACH', 'COORDINATOR', 'MEMBER']::"facility_role_kind"[]
  AND (
    NOT ('COORDINATOR'::"facility_role_kind" = ANY ("roles"))
    OR "roles" && ARRAY['STAFF', 'COACH']::"facility_role_kind"[]
  )
);

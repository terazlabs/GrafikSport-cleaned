
ALTER TABLE "facility"
  ADD COLUMN "absence_notice_hours" INTEGER NOT NULL DEFAULT 24,
  ADD COLUMN "make_up_validity_days" INTEGER NOT NULL DEFAULT 30;

ALTER TABLE "facility"
  ADD CONSTRAINT "facility_absence_notice_hours_range" CHECK ("absence_notice_hours" BETWEEN 0 AND 168),
  ADD CONSTRAINT "facility_make_up_validity_days_range" CHECK ("make_up_validity_days" BETWEEN 1 AND 365);

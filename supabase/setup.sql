-- =====================================================================
-- NJV Student Accountability System - full database setup
-- =====================================================================
-- Rebuilds the database on a FRESH Supabase project (SQL Editor, run once).
-- Reflects the live project as of December 2026 (after RLS hardening).
--
-- BEFORE YOU RUN:
--   1. Create the project, then enable these extensions
--      (Dashboard > Database > Extensions): pg_cron, pg_net.
--   2. Section 9 (cron job) contains a placeholder key. Replace it in the
--      SQL Editor only. NEVER commit a real key to GitHub.
--
-- AFTER YOU RUN:
--   - Create staff accounts in Authentication > Users, then add a matching
--     staff_profiles row for each one (see Section 10).
--   - Deploy the Edge Function:  npx supabase functions deploy transit-alert-check
-- =====================================================================


-- 1. ENUMS ------------------------------------------------------------
CREATE TYPE user_role AS ENUM ('super_admin', 'warden', 'teacher');
CREATE TYPE student_type AS ENUM ('hostler', 'day_scholar');
CREATE TYPE gender_type AS ENUM ('male', 'female');
CREATE TYPE warden_status_type AS ENUM (
    'left_for_class',
    'sick_ill',
    'specific_reason',
    'no_uniform_laundry',
    'no_uniform_shoes',
    'no_uniform_other'
);
CREATE TYPE attendance_status_type AS ENUM ('present', 'absent');
CREATE TYPE alert_status_type AS ENUM ('open', 'resolved');


-- 2. TABLES -----------------------------------------------------------
CREATE TABLE staff_profiles (
    id UUID REFERENCES auth.users ON DELETE CASCADE PRIMARY KEY,
    name TEXT NOT NULL,
    role user_role NOT NULL,
    gender gender_type NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

CREATE TABLE students (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    full_name TEXT NOT NULL,
    type student_type NOT NULL,
    batch TEXT NOT NULL,
    gender gender_type NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

CREATE TABLE warden_assignments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    warden_id UUID REFERENCES staff_profiles(id) ON DELETE CASCADE,
    batch TEXT NOT NULL,
    UNIQUE(warden_id, batch)
);

CREATE TABLE departure_records (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    student_id BIGINT REFERENCES students(id) ON DELETE CASCADE,
    warden_id UUID REFERENCES staff_profiles(id),
    status warden_status_type NOT NULL,
    notes TEXT,
    timer_start TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

CREATE TABLE attendance_records (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    student_id BIGINT REFERENCES students(id) ON DELETE CASCADE,
    teacher_id UUID REFERENCES staff_profiles(id),
    program TEXT NOT NULL,
    status attendance_status_type NOT NULL,
    marked_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    date DATE NOT NULL DEFAULT CURRENT_DATE
);

CREATE TABLE transit_alerts (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    student_id BIGINT REFERENCES students(id) ON DELETE CASCADE,
    departure_record_id BIGINT REFERENCES departure_records(id),
    departure_time TIMESTAMP WITH TIME ZONE NOT NULL,
    alert_raised_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    status alert_status_type DEFAULT 'open'::alert_status_type NOT NULL,
    resolved_by UUID REFERENCES staff_profiles(id),
    resolution_notes TEXT
);

CREATE TABLE teacher_assignments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    teacher_id UUID REFERENCES staff_profiles(id) ON DELETE CASCADE,
    subject TEXT NOT NULL,
    batch TEXT NOT NULL,
    UNIQUE(teacher_id, subject, batch)
);

CREATE TABLE student_enrollments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    student_id BIGINT REFERENCES students(id) ON DELETE CASCADE,
    subject TEXT NOT NULL,
    batch TEXT NOT NULL,
    UNIQUE(student_id, subject)
);


-- 3. DUPLICATE PROTECTION ---------------------------------------------
-- One departure per student per school day (Karachi time)
CREATE UNIQUE INDEX one_departure_per_student_per_day
  ON departure_records (student_id, ((timer_start AT TIME ZONE 'Asia/Karachi')::date));

-- One attendance mark per student, per subject, per day
CREATE UNIQUE INDEX one_attendance_per_student_subject_day
  ON attendance_records (student_id, program, date);


-- 4. ROW LEVEL SECURITY: enable on every table -------------------------
ALTER TABLE staff_profiles      ENABLE ROW LEVEL SECURITY;
ALTER TABLE students            ENABLE ROW LEVEL SECURITY;
ALTER TABLE warden_assignments  ENABLE ROW LEVEL SECURITY;
ALTER TABLE departure_records   ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_records  ENABLE ROW LEVEL SECURITY;
ALTER TABLE transit_alerts      ENABLE ROW LEVEL SECURITY;
ALTER TABLE teacher_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_enrollments ENABLE ROW LEVEL SECURITY;

-- Note: the Edge Function uses the service role key, which bypasses RLS.
-- No "service" policies are needed (open "true" policies were removed on purpose).


-- 5. POLICIES: staff_profiles, students --------------------------------
CREATE POLICY "staff_read_own_profile" ON staff_profiles
  FOR SELECT
  USING (auth.uid() = id);

CREATE POLICY "authenticated_read_students" ON students
  FOR SELECT
  USING (auth.role() = 'authenticated');


-- 6. POLICIES: warden ---------------------------------------------------
CREATE POLICY "warden_read_own_assignments" ON warden_assignments
  FOR SELECT
  USING (auth.uid() = warden_id);

CREATE POLICY "warden_insert_departure_records" ON departure_records
  FOR INSERT
  WITH CHECK (auth.uid() = warden_id);

CREATE POLICY "warden_read_own_departures" ON departure_records
  FOR SELECT TO authenticated
  USING (auth.uid() = warden_id);


-- 7. POLICIES: teacher --------------------------------------------------
CREATE POLICY "teacher_read_own_assignments" ON teacher_assignments
  FOR SELECT
  USING (auth.uid() = teacher_id);

CREATE POLICY "teacher_read_student_enrollments" ON student_enrollments
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM teacher_assignments
      WHERE teacher_assignments.teacher_id = auth.uid()
        AND teacher_assignments.batch = student_enrollments.batch
        AND teacher_assignments.subject = student_enrollments.subject
    )
  );

CREATE POLICY "teacher_insert_attendance_records" ON attendance_records
  FOR INSERT
  WITH CHECK (auth.uid() = teacher_id);

CREATE POLICY "teacher_read_attendance_records" ON attendance_records
  FOR SELECT
  USING (auth.uid() = teacher_id);

-- Teacher sees warden status of students enrolled in their subjects
CREATE POLICY "teacher_read_departures" ON departure_records
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM student_enrollments se
      JOIN teacher_assignments ta
        ON ta.subject = se.subject AND ta.batch = se.batch
      WHERE se.student_id = departure_records.student_id
        AND ta.teacher_id = auth.uid()
    )
  );


-- 8. POLICIES: super admin ----------------------------------------------
CREATE POLICY "admin_read_departures" ON departure_records
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM staff_profiles
      WHERE staff_profiles.id = auth.uid()
        AND staff_profiles.role = 'super_admin'
    )
  );

CREATE POLICY "admin_read_transit_alerts" ON transit_alerts
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM staff_profiles
      WHERE staff_profiles.id = auth.uid()
        AND staff_profiles.role = 'super_admin'
    )
  );

CREATE POLICY "admin_update_transit_alerts" ON transit_alerts
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM staff_profiles
      WHERE staff_profiles.id = auth.uid()
        AND staff_profiles.role = 'super_admin'
    )
  );


-- 9. REALTIME + TIMER ---------------------------------------------------
-- Admin screen updates live when alerts are created or resolved
ALTER PUBLICATION supabase_realtime ADD TABLE transit_alerts;

-- Calls the transit-alert-check Edge Function every minute.
-- RECONSTRUCTED from the standard pg_cron + pg_net pattern: compare it with
-- the job in your live project (Dashboard > Integrations > Cron) before
-- relying on it. Replace PASTE_KEY_HERE in the SQL Editor only - never commit it.
SELECT cron.schedule(
  'transit-alert-check',
  '* * * * *',
  $$
  SELECT net.http_post(
    url := 'https://kjldplaomnkqcyzrzidk.supabase.co/functions/v1/transit-alert-check',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer PASTE_KEY_HERE'
    ),
    body := '{}'::jsonb
  );
  $$
);


-- 10. FIRST ADMIN (template - run manually after creating the auth user) --
-- 1. Authentication > Users > Add user (email + password), copy the new UUID.
-- 2. Then run, with your own values:
--
-- INSERT INTO staff_profiles (id, name, role, gender)
-- VALUES ('PASTE_AUTH_USER_UUID', 'Your Name', 'super_admin', 'male');

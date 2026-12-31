CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

DO $$ BEGIN
  CREATE TYPE cleaner_skill_level AS ENUM ('JUNIOR', 'MIDDLE', 'SENIOR', 'EXPERT');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE order_status AS ENUM ('PENDING', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS cleaners (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  daily_work_limit_hours NUMERIC(6,2) NOT NULL DEFAULT 8,
  monthly_assigned_area NUMERIC(10,2) NOT NULL DEFAULT 0,
  monthly_assigned_hours NUMERIC(10,2) NOT NULL DEFAULT 0,
  monthly_assigned_apartments INTEGER NOT NULL DEFAULT 0,
  skill_level cleaner_skill_level NOT NULL DEFAULT 'MIDDLE',
  preferred_zones TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS apartments (
  id UUID PRIMARY KEY,
  address TEXT NOT NULL,
  district TEXT NOT NULL,
  area NUMERIC(10,2) NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY,
  apartment_id UUID NOT NULL REFERENCES apartments(id),
  date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  area NUMERIC(10,2) NOT NULL,
  estimated_duration_hours NUMERIC(6,2) NOT NULL,
  district TEXT NOT NULL,
  status order_status NOT NULL DEFAULT 'PENDING',
  cleaner_id UUID NULL REFERENCES cleaners(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS assignments (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES orders(id) UNIQUE,
  cleaner_id UUID NOT NULL REFERENCES cleaners(id),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  fairness_score_snapshot JSONB NOT NULL,
  manual_override BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_date_status ON orders(date, status);
CREATE INDEX IF NOT EXISTS idx_orders_cleaner ON orders(cleaner_id, date);
CREATE INDEX IF NOT EXISTS idx_assignments_cleaner ON assignments(cleaner_id, assigned_at);
CREATE INDEX IF NOT EXISTS idx_apartments_district ON apartments(district);

CREATE TABLE IF NOT EXISTS package_plans (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  cleaning_count INTEGER NOT NULL,
  valid_from DATE NOT NULL,
  valid_to DATE NOT NULL,
  allow_same_day BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_packages (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL,
  package_id UUID NOT NULL REFERENCES package_plans(id),
  apartment_id UUID NOT NULL REFERENCES apartments(id),
  total_cleanings INTEGER NOT NULL,
  booked_cleanings INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cleaning_slots (
  id UUID PRIMARY KEY,
  date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  available_capacity INTEGER NOT NULL,
  district TEXT NOT NULL,
  is_closed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS scheduled_cleanings (
  id UUID PRIMARY KEY,
  user_package_id UUID NOT NULL REFERENCES user_packages(id),
  apartment_id UUID NOT NULL REFERENCES apartments(id),
  date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  status TEXT NOT NULL DEFAULT 'BOOKED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS closed_days (
  day DATE PRIMARY KEY,
  reason TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cleaning_slots_date ON cleaning_slots(date, district);
CREATE INDEX IF NOT EXISTS idx_scheduled_cleanings_package ON scheduled_cleanings(user_package_id, date);
CREATE INDEX IF NOT EXISTS idx_user_packages_user ON user_packages(user_id, status);

DO $$ BEGIN
  CREATE TYPE addon_pricing_type AS ENUM ('FIXED', 'PER_VISIT', 'PER_SQM');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS addons (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  pricing_type addon_pricing_type NOT NULL,
  price NUMERIC(10,2) NOT NULL,
  repeatable BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS custom_package_drafts (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL,
  apartment_id UUID NOT NULL REFERENCES apartments(id),
  area NUMERIC(10,2) NOT NULL,
  cleaning_count INTEGER NOT NULL,
  base_cleaning_type TEXT NOT NULL,
  recurring_addons UUID[] NOT NULL DEFAULT '{}',
  one_time_addons UUID[] NOT NULL DEFAULT '{}',
  preferred_days TEXT[] NOT NULL DEFAULT '{}',
  preferred_time_ranges TEXT[] NOT NULL DEFAULT '{}',
  estimated_monthly_price NUMERIC(10,2) NOT NULL DEFAULT 0,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS custom_packages (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL,
  apartment_id UUID NOT NULL REFERENCES apartments(id),
  config_json JSONB NOT NULL,
  monthly_price NUMERIC(10,2) NOT NULL,
  discount NUMERIC(10,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'DRAFT',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_custom_package_drafts_user ON custom_package_drafts(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_custom_packages_user ON custom_packages(user_id, status);

DO $$ BEGIN
  CREATE TYPE cleaner_status AS ENUM ('NEWBIE', 'SPECIALIST', 'PROFESSIONAL', 'SUPERWOMAN', 'EXPERT');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE cleaners
  ADD COLUMN IF NOT EXISTS status cleaner_status NOT NULL DEFAULT 'NEWBIE',
  ADD COLUMN IF NOT EXISTS current_rating NUMERIC(3,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS average_rating_30d NUMERIC(3,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS average_rating_90d NUMERIC(3,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS work_start_date DATE,
  ADD COLUMN IF NOT EXISTS completed_orders_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS complaints_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cancellation_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS late_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS auto_promotion_locked BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS district TEXT;

ALTER TABLE assignments
  ADD COLUMN IF NOT EXISTS assignment_priority_type TEXT,
  ADD COLUMN IF NOT EXISTS addon_priority_score NUMERIC(10,4),
  ADD COLUMN IF NOT EXISTS fairness_score NUMERIC(10,4),
  ADD COLUMN IF NOT EXISTS reason_snapshot JSONB;

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS base_price NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS addon_total_price NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_price NUMERIC(10,2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS cleaner_status_history (
  id UUID PRIMARY KEY,
  cleaner_id UUID NOT NULL REFERENCES cleaners(id),
  old_status cleaner_status,
  new_status cleaner_status NOT NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cleaner_monthly_stats (
  cleaner_id UUID NOT NULL REFERENCES cleaners(id),
  month TEXT NOT NULL,
  total_area NUMERIC(10,2) NOT NULL DEFAULT 0,
  total_hours NUMERIC(10,2) NOT NULL DEFAULT 0,
  total_orders INTEGER NOT NULL DEFAULT 0,
  total_income NUMERIC(10,2) NOT NULL DEFAULT 0,
  addon_income NUMERIC(10,2) NOT NULL DEFAULT 0,
  high_addon_orders_count INTEGER NOT NULL DEFAULT 0,
  medium_addon_orders_count INTEGER NOT NULL DEFAULT 0,
  low_addon_orders_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (cleaner_id, month)
);

CREATE TABLE IF NOT EXISTS status_config (
  status cleaner_status PRIMARY KEY,
  min_rating NUMERIC(3,2) NOT NULL,
  min_rating_period_days INTEGER NOT NULL,
  min_completed_orders INTEGER NOT NULL,
  max_complaints_rate NUMERIC(6,4) NOT NULL,
  max_cancellation_rate NUMERIC(6,4) NOT NULL,
  max_late_rate NUMERIC(6,4) NOT NULL,
  min_tenure_days INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS assignment_config (
  id TEXT PRIMARY KEY,
  high_addon_threshold NUMERIC(10,2) NOT NULL,
  medium_addon_threshold NUMERIC(10,2) NOT NULL,
  weight_status_priority NUMERIC(6,4) NOT NULL,
  weight_fairness NUMERIC(6,4) NOT NULL,
  weight_monthly_addon_balance NUMERIC(6,4) NOT NULL,
  weight_hours_balance NUMERIC(6,4) NOT NULL,
  weight_area_balance NUMERIC(6,4) NOT NULL,
  weight_distance NUMERIC(6,4) NOT NULL,
  randomness_factor NUMERIC(6,4) NOT NULL
);

INSERT INTO status_config (status, min_rating, min_rating_period_days, min_completed_orders, max_complaints_rate, max_cancellation_rate, max_late_rate, min_tenure_days)
VALUES
  ('NEWBIE', 0, 0, 0, 1, 1, 1, 0),
  ('SPECIALIST', 4.5, 0, 10, 0.10, 0.10, 0.10, 14),
  ('PROFESSIONAL', 4.9, 30, 30, 0.05, 0.05, 0.05, 30),
  ('SUPERWOMAN', 4.9, 90, 80, 0.03, 0.03, 0.03, 90),
  ('EXPERT', 4.9, 90, 200, 0.01, 0.02, 0.02, 365)
ON CONFLICT (status) DO NOTHING;

INSERT INTO assignment_config (id, high_addon_threshold, medium_addon_threshold, weight_status_priority, weight_fairness, weight_monthly_addon_balance, weight_hours_balance, weight_area_balance, weight_distance, randomness_factor)
VALUES ('default', 10000, 5000, 0.34, 0.24, 0.16, 0.10, 0.08, 0.04, 0.04)
ON CONFLICT (id) DO NOTHING;

CREATE INDEX IF NOT EXISTS idx_cleaner_status_history_cleaner ON cleaner_status_history(cleaner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cleaner_monthly_stats_month ON cleaner_monthly_stats(month);

DO $$ BEGIN
  CREATE TYPE app_role AS ENUM ('customer', 'cleaner', 'admin', 'superadmin');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE profile_status AS ENUM ('new', 'pending', 'approved', 'rejected', 'blocked');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE payment_status AS ENUM ('draft', 'invoice_requested', 'pending', 'paid', 'rejected', 'refunded', 'cancelled');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE payment_provider AS ENUM ('kaspi', 'bcc', 'bonus', 'manual');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE bonus_type AS ENUM ('accrual', 'spend', 'refund', 'correction');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE complaint_status AS ENUM ('open', 'in_progress', 'closed', 'compensation', 'refund');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE quality_status AS ENUM ('pending', 'scheduled', 'approved', 'rejected', 'cancelled');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE preorder_status AS ENUM ('new', 'notified', 'paid', 'worked', 'cancelled');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS app_users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  numeric_id BIGSERIAL UNIQUE,
  firebase_uid TEXT UNIQUE,
  role app_role NOT NULL,
  phone TEXT UNIQUE NOT NULL,
  password_hash TEXT,
  full_name TEXT,
  email TEXT,
  language TEXT NOT NULL DEFAULT 'ru',
  rating NUMERIC(3,2) NOT NULL DEFAULT 5,
  bonus_balance NUMERIC(12,2) NOT NULL DEFAULT 0,
  status profile_status NOT NULL DEFAULT 'new',
  is_phone_verified BOOLEAN NOT NULL DEFAULT FALSE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Store reviewers retain access to their apps without entering live operations.
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS store_review_only BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE app_users SET store_review_only=TRUE WHERE NOT store_review_only AND (
  (role='cleaner' AND encode(sha256(convert_to(id::text,'UTF8')),'hex')='20cc8fd8e99b530a1a7ac97f108cbfdad9f21ff3f83cf75cf463cbcefab5b218')
  OR (role='customer' AND encode(sha256(convert_to(id::text,'UTF8')),'hex')='9019a380205e54ca7c0d37a737dfe80826404382b1eef8dc5fe2fe7fd2c6fb70')
);

-- A phone identifies a person; customer and cleaner profiles remain separate.
ALTER TABLE app_users DROP CONSTRAINT IF EXISTS app_users_phone_key;
CREATE UNIQUE INDEX IF NOT EXISTS app_users_phone_role_key ON app_users(phone,role);

CREATE TABLE IF NOT EXISTS auth_otp_codes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  phone TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'wapi',
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE auth_otp_codes ADD COLUMN IF NOT EXISTS role app_role;
CREATE INDEX IF NOT EXISTS auth_otp_phone_role ON auth_otp_codes(phone,role,created_at DESC);

CREATE TABLE IF NOT EXISTS refresh_sessions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  device_id TEXT,
  user_agent TEXT,
  ip TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS device_tokens (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Push-only installation permission outlives login expiry but is revoked on logout.
ALTER TABLE device_tokens ADD COLUMN IF NOT EXISTS registration_revoked_at TIMESTAMPTZ;
ALTER TABLE device_tokens ADD COLUMN IF NOT EXISTS registration_version INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS customer_addresses (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  city TEXT NOT NULL,
  settlement TEXT,
  street TEXT NOT NULL,
  house TEXT NOT NULL,
  apartment TEXT,
  entrance TEXT,
  floor TEXT,
  intercom TEXT,
  access_comment TEXT,
  area NUMERIC(10,2),
  verified_area NUMERIC(10,2),
  latitude NUMERIC(10,7),
  longitude NUMERIC(10,7),
  is_primary BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE customer_addresses ADD COLUMN IF NOT EXISTS residential_complex TEXT;

CREATE TABLE IF NOT EXISTS cleaner_profiles (
  user_id UUID PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  city TEXT NOT NULL DEFAULT 'Астана',
  registration_status profile_status NOT NULL DEFAULT 'pending',
  verification_status profile_status NOT NULL DEFAULT 'pending',
  work_start_date DATE,
  monthly_area_limit NUMERIC(10,2) NOT NULL DEFAULT 220,
  daily_work_limit_minutes INTEGER NOT NULL DEFAULT 540,
  sound_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  sound_volume INTEGER NOT NULL DEFAULT 100,
  sound_key TEXT NOT NULL DEFAULT 'system',
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cleaner_documents (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  cleaner_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  file_id UUID,
  status profile_status NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS service_zones (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name_ru TEXT NOT NULL,
  name_kk TEXT,
  city TEXT NOT NULL,
  polygon JSONB,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE service_zones ADD COLUMN IF NOT EXISTS covers_entire_city BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE service_zones ADD COLUMN IF NOT EXISTS city_boundary JSONB;

CREATE TABLE IF NOT EXISTS cleaner_zones (
  cleaner_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  zone_id UUID NOT NULL REFERENCES service_zones(id) ON DELETE CASCADE,
  PRIMARY KEY (cleaner_id, zone_id)
);

CREATE TABLE IF NOT EXISTS connected_houses (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  city TEXT NOT NULL,
  street_ru TEXT NOT NULL,
  street_kk TEXT,
  house TEXT NOT NULL,
  residential_complex_ru TEXT,
  residential_complex_kk TEXT,
  zone_id UUID REFERENCES service_zones(id),
  latitude NUMERIC(10,7),
  longitude NUMERIC(10,7),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS service_address_requests (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  customer_id UUID REFERENCES app_users(id) ON DELETE SET NULL,
  city TEXT,
  residential_complex TEXT,
  address TEXT NOT NULL,
  address_place_id TEXT,
  entrance TEXT,
  apartment TEXT,
  area NUMERIC(10,2),
  latitude NUMERIC(10,7),
  longitude NUMERIC(10,7),
  status TEXT NOT NULL DEFAULT 'waiting',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_service_address_requests_status_created ON service_address_requests(status, created_at DESC);

CREATE TABLE IF NOT EXISTS catalog_packages (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name_ru TEXT NOT NULL,
  name_kk TEXT,
  description_ru TEXT,
  description_kk TEXT,
  cleaning_count INTEGER NOT NULL,
  months INTEGER NOT NULL DEFAULT 1,
  base_price NUMERIC(12,2) NOT NULL,
  price_per_m2 NUMERIC(12,2) NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  features JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS addon_groups (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  title_ru TEXT NOT NULL,
  title_kk TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS catalog_addons (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  group_id UUID REFERENCES addon_groups(id),
  title_ru TEXT NOT NULL,
  title_kk TEXT,
  description_ru TEXT,
  description_kk TEXT,
  hint_ru TEXT,
  hint_kk TEXT,
  pricing_type TEXT NOT NULL DEFAULT 'fixed',
  price NUMERIC(12,2) NOT NULL DEFAULT 0,
  duration_minutes INTEGER NOT NULL DEFAULT 0,
  paid_separately BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE catalog_addons ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE catalog_addons ADD COLUMN IF NOT EXISTS full_description_ru TEXT;
ALTER TABLE catalog_addons ADD COLUMN IF NOT EXISTS full_description_kk TEXT;

CREATE TABLE IF NOT EXISTS checklist_templates (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  package_id UUID REFERENCES catalog_packages(id),
  title_ru TEXT NOT NULL,
  title_kk TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS checklist_template_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  template_id UUID NOT NULL REFERENCES checklist_templates(id) ON DELETE CASCADE,
  title_ru TEXT NOT NULL,
  title_kk TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS promotions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  title_ru TEXT NOT NULL,
  title_kk TEXT,
  description_ru TEXT,
  description_kk TEXT,
  package_id UUID REFERENCES catalog_packages(id),
  reward_type TEXT NOT NULL DEFAULT 'fixed',
  reward_value NUMERIC(12,2) NOT NULL DEFAULT 0,
  max_bonus_spend_percent NUMERIC(5,2),
  once_per_customer BOOLEAN NOT NULL DEFAULT FALSE,
  banner_file_id UUID,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE promotions ADD COLUMN IF NOT EXISTS presentation JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE promotions ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS banners (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  title_ru TEXT NOT NULL,
  title_kk TEXT,
  description_ru TEXT,
  description_kk TEXT,
  image_file_id UUID,
  target_type TEXT NOT NULL DEFAULT 'modal',
  target_value TEXT,
  placement TEXT NOT NULL DEFAULT 'home_top',
  sort_order INTEGER NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE addon_groups ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE addon_groups ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE promotions ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE banners ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE banners ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE banners ADD COLUMN IF NOT EXISTS subtitle_ru TEXT;
ALTER TABLE banners ADD COLUMN IF NOT EXISTS subtitle_kk TEXT;
ALTER TABLE banners ADD COLUMN IF NOT EXISTS cta_label_ru TEXT;
ALTER TABLE banners ADD COLUMN IF NOT EXISTS cta_label_kk TEXT;
UPDATE banners SET placement='home_top', updated_at=NOW() WHERE placement='home_info';

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO app_settings (key, value)
VALUES
  ('baseCleaningMinutes', '0'::jsonb),
  ('minutesPerM2', '1.6'::jsonb),
  ('slotStartTimes', '["08:00","10:00","12:00","14:00","16:00","18:00"]'::jsonb),
  ('qualityCheckHours', '48'::jsonb),
  ('bonusPaymentEnabled', 'true'::jsonb),
  ('defaultBonusMaxPercent', '50'::jsonb),
  ('customerTierRules', '[
    {"tier":"NEWBIE","labelRu":"Наш любимый Новичок","labelKk":"Біздің сүйікті Жаңадан бастаушы","minMonthlySpent":0,"maxMonthlySpent":100000,"discountPercent":0,"sortOrder":0},
    {"tier":"CLEANSTER","labelRu":"Наш любимый Чистюля","labelKk":"Біздің сүйікті Тазалық жанашыры","minMonthlySpent":100000,"maxMonthlySpent":500000,"discountPercent":5,"sortOrder":1},
    {"tier":"GURU","labelRu":"Гуру чистоты","labelKk":"Тазалық гуруы","minMonthlySpent":500000,"maxMonthlySpent":1500000,"discountPercent":10,"sortOrder":2},
    {"tier":"GOD","labelRu":"Бог чистоты","labelKk":"Тазалық құдайы","minMonthlySpent":1500000,"maxMonthlySpent":null,"discountPercent":10,"sortOrder":3}
  ]'::jsonb),
  ('minBookingDate', 'null'::jsonb),
  ('cleanerOfferTtlMinutes', '2'::jsonb),
  ('cleanerQuietHoursEnabled', 'false'::jsonb),
  ('cleanerQuietHoursStart', '"23:00"'::jsonb),
  ('cleanerQuietHoursEnd', '"07:00"'::jsonb),
  ('requireAvailableCleaner', 'true'::jsonb),
  ('allowCustomTime', 'false'::jsonb),
  ('scrollToPendingAfterAddonSelection', 'true'::jsonb),
  ('allowBonusForPackagePurchase', 'false'::jsonb),
  ('skipZeroAmountInvoice', 'true'::jsonb),
  ('qualityCheckRequiredAfterPackagePurchase', 'true'::jsonb),
  ('qualityCheckNotificationTitleRu', '"Назначена проверка площади"'::jsonb),
  ('qualityCheckNotificationBodyRu', '"В течение 48 часов отдел контроля качества приедет к вам для проверки площади. Также вы можете пройти проверку в приложении, загрузив план квартиры."'::jsonb),
  ('qualityCheckNotificationTitleKk', '"Ауданды тексеру тағайындалды"'::jsonb),
  ('qualityCheckNotificationBodyKk', '"48 сағат ішінде сапаны бақылау бөлімі пәтер ауданын тексеру үшін келеді. Сонымен қатар қосымшада пәтер жоспарын жүктеп, тексеруден өте аласыз."'::jsonb),
  ('featureFlags', '{"preordersEnabled":true,"qualityCheckEnabled":true,"onlinePaymentEnabled":true,"kaspiPaymentEnabled":true,"bonusPaymentEnabled":true,"cleanerManualAssignmentEnabled":true,"inAppTrainingEnabled":true}'::jsonb),
  ('customerTabs', '["home","orders","profile","notifications","settings"]'::jsonb),
  ('cleanerTabs', '["home","calendar","orders","messages","profile"]'::jsonb),
  ('paymentFlow', '{"afterInvoiceAction":"home","showPackagePurchaseButtonUntilPaid":true,"showCleaningOrderButtonOnlyWithAvailableCleanings":true,"requireBonusCheckbox":true,"hideExternalInvoiceForZeroPayable":true,"invoiceAmountUsesPayableAfterBonus":true,"createInvoiceOnlyAfterExplicitPaymentChoice":true,"showPaymentBreakdownEverywhere":true}'::jsonb),
  ('uiBehavior', '{"customerHomeOrderCardAction":"booking","addonSelectionAfterApply":"pending_orders","packageSelectionPosition":"center","bannerFit":"contain","autoRotateImportantBanners":true,"bottomNavEvenSpacing":true,"stickyAddonButtons":true,"noEllipsisForImportantLabels":true,"hideBackButtonOnBottomTabs":true}'::jsonb),
  ('validationRules', '{"areaInput":"decimal_round_up","requireAreaBeforePackage":true,"requireQualityCheckPhotoAndArea":true,"addressSearchLimit":10,"addressSearchRadiusKm":50,"blockQualitySubmitUntilComplete":true}'::jsonb),
  ('errorMessages', '{"unauthorized":{"ru":"Сессия истекла. Войдите заново.","kk":"Сессия аяқталды. Қайта кіріңіз."},"paymentRequired":{"ru":"Сначала подтвердите оплату.","kk":"Алдымен төлемді растаңыз."},"cleanerUnavailable":{"ru":"На это время нет свободной уборщицы. Выберите другое время.","kk":"Бұл уақытта бос орындаушы жоқ. Басқа уақыт таңдаңыз."}}'::jsonb),
  ('appText', '{"qualityCheck48h":{"ru":"В течение 48 часов отдел контроля качества приедет к вам для проверки площади.","kk":"48 сағат ішінде сапаны бақылау бөлімі ауданды тексеру үшін келеді."},"bonusPaymentLabel":{"ru":"Оплатить бонусами","kk":"Бонустармен төлеу"}}'::jsonb),
  ('enabledLanguages', '["ru","kk"]'::jsonb),
  ('defaultLanguage', '"ru"'::jsonb),
  ('translationMode', '{"liveSwitch":true,"adminEditable":true,"fallbackLanguage":"ru","dynamicDataLocales":true}'::jsonb),
  ('addressSearch', '{"primaryProvider":"osm","fallbackProvider":"yandex","fallbackOnlyOnEmptyOrError":true,"cityFromGeolocation":true,"radiusKm":50,"limit":10,"excludeOrganizations":true,"includeResidentialComplexes":true,"includeStreets":true,"fillDestinationAutomatically":false,"fromFieldFormat":"street_house_settlement"}'::jsonb),
  ('assignmentRules', '{"requireAvailableCleanerForSlot":true,"useCleanerLocationPriority":true,"preventTimeOverlap":true,"reassignOnCleanerConflict":true,"respectMonthlyAreaLimit":true,"respectDailyWorkMinutes":true,"allowOverAreaLimitIfTimeAvailable":true}'::jsonb),
  ('orderRules', '{"hidePreorderButtonAfterPreorderOrPackage":true,"preorderMovesToOrdersOnlyAfterStartAndPayment":true,"cancelRefundsBonuses":true,"cancelRemovesPaidAddons":true,"suppressDuplicateSearchingCleanerNotification":true,"hideCleanerEarningsFromCleanerApp":true,"showOnlyAvailableCleanerSlots":true,"routeHomeEmptyOrderCardToBooking":true,"blockCleaningOrderUntilPackagePaid":true,"keepPreordersOutOfOrdersUntilPaid":true}'::jsonb),
  ('adminNotificationRules', '{"enabled":true,"events":["new_user","new_cleaner","new_order","new_payment","quality_check","preorder","complaint","review","payout"],"deepLinks":true,"routeByTargetType":true}'::jsonb),
  ('contentRules', '{"privacyPolicyEditable":true,"offerEditable":true,"bannerDetailsModal":true,"importantBannersAutoRotate":true,"hideRawImageUrlInModals":true}'::jsonb),
  ('trainingFlow', '{"enabled":true,"backendStepsEditable":true,"interactiveMode":true,"testOrderMode":true,"resetKey":"training_v2"}'::jsonb),
  ('screenRules', '{"ordersTabs":["orders","package_purchases","cleaning_visits"],"adminSortDefault":"newest_first","adminDateFiltersEnabled":true,"adminShowNumericIdsOnly":true,"userIdsMode":"sequential_numeric"}'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS translations (
  key TEXT PRIMARY KEY,
  ru TEXT NOT NULL,
  kk TEXT,
  namespace TEXT NOT NULL DEFAULT 'app',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE translations ADD COLUMN IF NOT EXISTS source TEXT;
ALTER TABLE translations ADD COLUMN IF NOT EXISTS locations JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS content_pages (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  slug TEXT NOT NULL UNIQUE,
  title_ru TEXT NOT NULL,
  title_kk TEXT,
  body_ru TEXT NOT NULL,
  body_kk TEXT,
  kind TEXT NOT NULL DEFAULT 'info',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS video_views (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  video_id TEXT NOT NULL,
  audience_type TEXT NOT NULL,
  completed BOOLEAN NOT NULL DEFAULT TRUE,
  last_progress_seconds INTEGER NOT NULL DEFAULT 0,
  viewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, video_id)
);
CREATE INDEX IF NOT EXISTS idx_video_views_user ON video_views(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS files (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  owner_id UUID REFERENCES app_users(id),
  bucket TEXT NOT NULL,
  object_key TEXT NOT NULL,
  mime_type TEXT,
  size_bytes BIGINT,
  public_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_files_bucket_object_key ON files(bucket, object_key);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cleaner_documents_file_id_fkey') THEN
    ALTER TABLE cleaner_documents
      ADD CONSTRAINT cleaner_documents_file_id_fkey
      FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'promotions_banner_file_id_fkey') THEN
    ALTER TABLE promotions
      ADD CONSTRAINT promotions_banner_file_id_fkey
      FOREIGN KEY (banner_file_id) REFERENCES files(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'banners_image_file_id_fkey') THEN
    ALTER TABLE banners
      ADD CONSTRAINT banners_image_file_id_fkey
      FOREIGN KEY (image_file_id) REFERENCES files(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS customer_packages (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  legacy_firestore_id TEXT UNIQUE,
  customer_id UUID NOT NULL REFERENCES app_users(id),
  package_id UUID NOT NULL REFERENCES catalog_packages(id),
  address_id UUID REFERENCES customer_addresses(id),
  purchase_payment_id UUID,
  total_cleanings INTEGER NOT NULL,
  available_cleanings INTEGER NOT NULL,
  months INTEGER NOT NULL DEFAULT 1,
  period_start DATE NOT NULL DEFAULT CURRENT_DATE,
  period_end DATE,
  status TEXT NOT NULL DEFAULT 'pending_payment',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE customer_packages ADD COLUMN IF NOT EXISTS freeze_until DATE;

CREATE SEQUENCE IF NOT EXISTS bcc_order_reference_seq START WITH 1000000;

CREATE TABLE IF NOT EXISTS service_orders (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  numeric_id BIGSERIAL UNIQUE,
  legacy_firestore_id TEXT UNIQUE,
  customer_id UUID NOT NULL REFERENCES app_users(id),
  customer_package_id UUID REFERENCES customer_packages(id),
  address_id UUID REFERENCES customer_addresses(id),
  package_id UUID REFERENCES catalog_packages(id),
  cleaner_id UUID REFERENCES app_users(id),
  scheduled_date DATE,
  start_time TIME,
  end_time TIME,
  estimated_duration_minutes INTEGER NOT NULL DEFAULT 0,
  area NUMERIC(10,2),
  status TEXT NOT NULL DEFAULT 'draft',
  base_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  addon_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  bonus_spent NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  payable_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  quality_required BOOLEAN NOT NULL DEFAULT FALSE,
  cancelled_by UUID REFERENCES app_users(id),
  cancellation_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS start_requires_customer_confirmation BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS cleaning_start_confirmed BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS cleaning_start_rejected BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ;
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS order_addons (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_id UUID NOT NULL REFERENCES service_orders(id) ON DELETE CASCADE,
  addon_id UUID NOT NULL REFERENCES catalog_addons(id),
  quantity NUMERIC(10,2) NOT NULL DEFAULT 1,
  price NUMERIC(12,2) NOT NULL DEFAULT 0,
  duration_minutes INTEGER NOT NULL DEFAULT 0,
  payment_status payment_status NOT NULL DEFAULT 'draft',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Snapshot the payment arrangement; catalog edits must not change existing invoices.
ALTER TABLE order_addons ADD COLUMN IF NOT EXISTS paid_separately BOOLEAN NOT NULL DEFAULT FALSE;
-- NULL preserves the interpretation of legacy proposals; new writes declare their origin.
ALTER TABLE order_addons ADD COLUMN IF NOT EXISTS requires_customer_approval BOOLEAN;

CREATE TABLE IF NOT EXISTS order_status_history (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_id UUID NOT NULL REFERENCES service_orders(id) ON DELETE CASCADE,
  old_status TEXT,
  new_status TEXT NOT NULL,
  actor_id UUID REFERENCES app_users(id),
  comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS order_offers (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_id UUID NOT NULL REFERENCES service_orders(id) ON DELETE CASCADE,
  cleaner_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'offered',
  expires_at TIMESTAMPTZ NOT NULL,
  distance_meters INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(order_id, cleaner_id)
);

CREATE TABLE IF NOT EXISTS preorders (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  customer_id UUID NOT NULL REFERENCES app_users(id),
  address_id UUID REFERENCES customer_addresses(id),
  package_id UUID REFERENCES catalog_packages(id),
  customer_package_id UUID REFERENCES customer_packages(id),
  desired_date DATE NOT NULL,
  desired_time TEXT,
  area NUMERIC(10,2),
  status preorder_status NOT NULL DEFAULT 'new',
  admin_comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE preorders ADD COLUMN IF NOT EXISTS customer_package_id UUID REFERENCES customer_packages(id);

CREATE TABLE IF NOT EXISTS quality_check_requests (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  customer_id UUID NOT NULL REFERENCES app_users(id),
  address_id UUID REFERENCES customer_addresses(id),
  customer_package_id UUID REFERENCES customer_packages(id),
  order_id UUID REFERENCES service_orders(id),
  requested_area NUMERIC(10,2),
  approved_area NUMERIC(10,2),
  scheduled_at TIMESTAMPTZ,
  status quality_status NOT NULL DEFAULT 'pending',
  document_file_id UUID REFERENCES files(id),
  admin_id UUID REFERENCES app_users(id),
  recalculation_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE quality_check_requests ADD COLUMN IF NOT EXISTS customer_package_id UUID REFERENCES customer_packages(id);
ALTER TABLE quality_check_requests ADD COLUMN IF NOT EXISTS admin_comment TEXT;

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  numeric_id BIGSERIAL UNIQUE,
  legacy_firestore_id TEXT UNIQUE,
  customer_id UUID REFERENCES app_users(id),
  order_id UUID REFERENCES service_orders(id),
  customer_package_id UUID REFERENCES customer_packages(id),
  provider payment_provider NOT NULL,
  status payment_status NOT NULL DEFAULT 'draft',
  amount NUMERIC(12,2) NOT NULL,
  bonus_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  external_id TEXT,
  invoice_phone TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  paid_at TIMESTAMPTZ,
  applied_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE payments ADD COLUMN IF NOT EXISTS applied_at TIMESTAMPTZ;
ALTER TABLE order_addons ADD COLUMN IF NOT EXISTS settled_payment_id UUID REFERENCES payments(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_order_addons_order_id ON order_addons(order_id);
CREATE INDEX IF NOT EXISTS idx_payments_order_id ON payments(order_id) WHERE order_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS payment_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,
  provider payment_provider NOT NULL,
  event_type TEXT NOT NULL,
  status payment_status,
  external_id TEXT,
  idempotency_key TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_payment_events_refunds ON payment_events(payment_id,created_at DESC) WHERE event_type='refund_requested' AND status='refunded';

ALTER TABLE preorders ADD COLUMN IF NOT EXISTS payment_id UUID REFERENCES payments(id);

CREATE TABLE IF NOT EXISTS promotion_redemptions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  promotion_id UUID NOT NULL REFERENCES promotions(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  customer_package_id UUID REFERENCES customer_packages(id) ON DELETE SET NULL,
  payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,
  reward_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  once_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(promotion_id, payment_id)
);

CREATE TABLE IF NOT EXISTS bonus_transactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  order_id UUID REFERENCES service_orders(id),
  payment_id UUID REFERENCES payments(id),
  type bonus_type NOT NULL,
  amount NUMERIC(12,2) NOT NULL,
  balance_after NUMERIC(12,2) NOT NULL,
  reason_ru TEXT NOT NULL,
  reason_kk TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Uploaded verification files survive screen/process restarts without entering admin review.
CREATE TABLE IF NOT EXISTS cleaner_verification_drafts (
 cleaner_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
 document_type TEXT NOT NULL CHECK(document_type IN ('selfieUrl','selfieWithIdUrl','idDocumentUrl','policeClearanceUrl','psychDispenserUrl','phthisiatricianUrl','residenceProofUrl')),
 file_id UUID NOT NULL REFERENCES files(id) ON DELETE CASCADE,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(cleaner_id,document_type)
);

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES app_users(id) ON DELETE CASCADE,
  role app_role,
  title_ru TEXT NOT NULL,
  title_kk TEXT,
  body_ru TEXT NOT NULL,
  body_kk TEXT,
  target_type TEXT,
  target_id TEXT,
  dedupe_key TEXT,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, dedupe_key)
);

CREATE TABLE IF NOT EXISTS notification_reads (
  notification_id UUID NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (notification_id, user_id)
);

CREATE TABLE IF NOT EXISTS chats (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  type TEXT NOT NULL,
  order_id UUID REFERENCES service_orders(id),
  complaint_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chat_participants (
  chat_id UUID NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  last_read_at TIMESTAMPTZ,
  PRIMARY KEY (chat_id, user_id)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  chat_id UUID NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES app_users(id),
  message_ru TEXT,
  message_kk TEXT,
  file_id UUID REFERENCES files(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS complaints (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  numeric_id BIGSERIAL UNIQUE,
  customer_id UUID REFERENCES app_users(id),
  cleaner_id UUID REFERENCES app_users(id),
  order_id UUID REFERENCES service_orders(id),
  status complaint_status NOT NULL DEFAULT 'open',
  title TEXT NOT NULL,
  body TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE complaints
  ADD COLUMN IF NOT EXISTS photo_urls JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS reviews (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  customer_id UUID REFERENCES app_users(id),
  cleaner_id UUID REFERENCES app_users(id),
  order_id UUID REFERENCES service_orders(id),
  rating INTEGER NOT NULL,
  comment TEXT,
  photo_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE reviews
  ADD COLUMN IF NOT EXISTS photo_url TEXT,
  ADD COLUMN IF NOT EXISTS positive_traits JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS negative_traits JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE reviews ADD COLUMN IF NOT EXISTS author_role TEXT NOT NULL DEFAULT 'customer';
CREATE INDEX IF NOT EXISTS idx_reviews_order_author ON reviews(order_id,author_role);
CREATE INDEX IF NOT EXISTS idx_reviews_customer_stars ON reviews(customer_id,author_role);
CREATE INDEX IF NOT EXISTS idx_reviews_cleaner_stars ON reviews(cleaner_id,author_role);
-- Recalculate historic customer ratings without exposing review bodies.
UPDATE app_users u SET rating=s.average FROM (
  SELECT customer_id,ROUND(AVG(rating)::numeric,2) AS average FROM reviews
  WHERE author_role='cleaner' AND rating BETWEEN 1 AND 5 GROUP BY customer_id
) s WHERE u.id=s.customer_id AND u.role='customer' AND u.rating IS DISTINCT FROM s.average;


CREATE TABLE IF NOT EXISTS checklist_reports (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_id UUID NOT NULL REFERENCES service_orders(id) ON DELETE CASCADE,
  cleaner_id UUID REFERENCES app_users(id),
  status TEXT NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS checklist_report_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  report_id UUID NOT NULL REFERENCES checklist_reports(id) ON DELETE CASCADE,
  title_ru TEXT NOT NULL,
  title_kk TEXT,
  checked BOOLEAN NOT NULL DEFAULT FALSE,
  checked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS photo_reports (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_id UUID NOT NULL REFERENCES service_orders(id) ON DELETE CASCADE,
  cleaner_id UUID REFERENCES app_users(id),
  photo_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(order_id)
);

CREATE INDEX IF NOT EXISTS idx_photo_reports_order ON photo_reports(order_id);

CREATE TABLE IF NOT EXISTS payouts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  cleaner_id UUID NOT NULL REFERENCES app_users(id),
  amount NUMERIC(12,2) NOT NULL,
  payout_type TEXT NOT NULL DEFAULT 'manual',
  kaspi_phone TEXT,
  status TEXT NOT NULL DEFAULT 'requested',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE payouts ADD COLUMN IF NOT EXISTS payout_type TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS kaspi_phone TEXT;

CREATE TABLE IF NOT EXISTS legacy_firestore_documents (
  collection_name TEXT NOT NULL,
  document_id TEXT NOT NULL,
  payload JSONB NOT NULL,
  exported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (collection_name, document_id)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  actor_id UUID REFERENCES app_users(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_users_role_created ON app_users(role, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS ux_catalog_packages_import ON catalog_packages(name_ru, cleaning_count, months);
CREATE UNIQUE INDEX IF NOT EXISTS ux_addon_groups_import ON addon_groups(title_ru);
CREATE UNIQUE INDEX IF NOT EXISTS ux_catalog_addons_import ON catalog_addons(title_ru);
CREATE UNIQUE INDEX IF NOT EXISTS ux_service_zones_import ON service_zones(city, name_ru);
CREATE UNIQUE INDEX IF NOT EXISTS ux_connected_houses_import ON connected_houses(city, street_ru, house);
CREATE INDEX IF NOT EXISTS idx_customer_addresses_user ON customer_addresses(user_id);
CREATE INDEX IF NOT EXISTS idx_service_orders_customer ON service_orders(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_service_orders_cleaner_time ON service_orders(cleaner_id, scheduled_date, start_time, end_time);
CREATE INDEX IF NOT EXISTS idx_service_orders_status_created ON service_orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_status_created ON payments(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_events_payment_created ON payment_events(payment_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bonus_transactions_user ON bonus_transactions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, read_at, created_at DESC);
-- Pair with the recipient index for user OR role history/count lookups.
CREATE INDEX IF NOT EXISTS idx_notifications_broadcast_role_created ON notifications(role, created_at DESC) WHERE user_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_role_dedupe ON notifications(role, dedupe_key) WHERE role IS NOT NULL AND dedupe_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notification_reads_user ON notification_reads(user_id, read_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_participants_user ON chat_participants(user_id, last_read_at);
CREATE INDEX IF NOT EXISTS idx_chat_messages_chat_created ON chat_messages(chat_id, created_at);
CREATE INDEX IF NOT EXISTS idx_order_offers_cleaner ON order_offers(cleaner_id, status, expires_at);

-- Mobile backend migration: additive, safe for existing records.
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS user_referrals (
  customer_id UUID PRIMARY KEY REFERENCES app_users(id),
  inviter_id UUID NOT NULL REFERENCES app_users(id),
  qualified_at TIMESTAMPTZ,
  reward_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (customer_id <> inviter_id)
);
CREATE INDEX IF NOT EXISTS idx_user_referrals_inviter ON user_referrals(inviter_id);
CREATE TABLE IF NOT EXISTS house_waitlist (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  house_id UUID NOT NULL REFERENCES connected_houses(id),
  user_id UUID NOT NULL REFERENCES app_users(id),
  source TEXT NOT NULL DEFAULT 'app',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(house_id,user_id)
);
CREATE TABLE IF NOT EXISTS training_videos (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL,
  audience_type TEXT NOT NULL DEFAULT 'both' CHECK(audience_type IN ('client','cleaner','both')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE customer_packages ADD COLUMN IF NOT EXISTS purchase_config JSONB NOT NULL DEFAULT '{}'::jsonb;

INSERT INTO app_settings (key,value) VALUES ('referralBonusAmount','2000'::jsonb), ('referralMilestoneCount','5'::jsonb), ('referralMilestoneBonus','10000'::jsonb) ON CONFLICT (key) DO NOTHING;

INSERT INTO app_settings (key,value) VALUES ('referralDiscountTiers','[{"count":5,"discount":3},{"count":10,"discount":7},{"count":20,"discount":10}]'::jsonb) ON CONFLICT (key) DO NOTHING;

ALTER TABLE training_videos ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT '';

-- City directory: 90 Kazakhstan cities, including Alatau (2024).
-- Source: https://ru.wikipedia.org/wiki/Список_городов_Казахстана (2026-10-06).
CREATE TABLE IF NOT EXISTS city_directory (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name_ru TEXT NOT NULL UNIQUE,
  name_kk TEXT NOT NULL,
  region TEXT NOT NULL,
  aliases TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO city_directory(name_ru,name_kk,region,aliases) VALUES
('Абай','Абай','Карагандинская область',ARRAY[]::text[]),
('Акколь','АкколАқкөл','Акмолинская область',ARRAY[]::text[]),
('Аксай','Ақсай','Западно-Казахстанская область',ARRAY[]::text[]),
('Аксу','Ақсу','Павлодарская область',ARRAY[]::text[]),
('Актау','Ақтау','Мангистауская область',ARRAY[]::text[]),
('Актобе','Ақтөбе','Актюбинская область',ARRAY[]::text[]),
('Алатау','Алатау','Алматинская область',ARRAY[]::text[]),
('Алга','Алға','Актюбинская область',ARRAY[]::text[]),
('Алматы','Алматы','Город республиканского значения',ARRAY[]::text[]),
('Алтай','Алтай','Восточно-Казахстанская область',ARRAY['Зыряновск']::text[]),
('Арал','Арал','Кызылординская область',ARRAY['Аральск']::text[]),
('Аркалык','Арқалық','Костанайская область',ARRAY[]::text[]),
('Арыс','Арыс','Туркестанская область',ARRAY[]::text[]),
('Астана','Астана','Город республиканского значения,столица Казахстана',ARRAY['Нур-Султан','Нурсултан']::text[]),
('Атбасар','Атбасар','Акмолинская область',ARRAY[]::text[]),
('Атырау','Атырау','Атырауская область',ARRAY[]::text[]),
('Аягоз','АякозАягөз','Абайская область',ARRAY[]::text[]),
('Байконыр','Байқоңыр','Кызылординская область,арендуется Российской Федерацией[7]',ARRAY['Байконур']::text[]),
('Балхаш','БалкашБалқаш','Карагандинская область',ARRAY[]::text[]),
('Булаево','Булаев','Северо-Казахстанская область',ARRAY[]::text[]),
('Державинск','Державин','Акмолинская область',ARRAY[]::text[]),
('Ерейментау','Ерейментау','Акмолинская область',ARRAY[]::text[]),
('Есик','ЕсыкЕсік','Алматинская область',ARRAY[]::text[]),
('Есиль','ЕсылЕсіл','Акмолинская область',ARRAY[]::text[]),
('Жанаозен','Жаңаөзен','Мангистауская область',ARRAY[]::text[]),
('Жанатас','Жаңатас','Жамбылская область',ARRAY[]::text[]),
('Жаркент','Жаркент','Жетысуская область',ARRAY[]::text[]),
('Жезказган','Жезқазған','Улытауская область',ARRAY[]::text[]),
('Жем','Жем','Актюбинская область',ARRAY[]::text[]),
('Жетысай','ЖетисайЖетісай','Туркестанская область',ARRAY[]::text[]),
('Житикара','ЖитыкараЖітіқара','Костанайская область',ARRAY[]::text[]),
('Зайсан','Зайсаң','Восточно-Казахстанская область',ARRAY[]::text[]),
('Казалинск','КазалыҚазалы','Кызылординская область',ARRAY[]::text[]),
('Кандыагаш','Қандыағаш','Актюбинская область',ARRAY[]::text[]),
('Караганды','Қарағанды','Карагандинская область',ARRAY['Караганда']::text[]),
('Каражал','Қаражал','Улытауская область',ARRAY[]::text[]),
('Каратау','Қаратау','Жамбылская область',ARRAY[]::text[]),
('Каркаралинск','КаркаралыҚарқаралы','Карагандинская область',ARRAY[]::text[]),
('Каскелен','Қаскелең','Алматинская область',ARRAY[]::text[]),
('Кентау','Кентау','Туркестанская область',ARRAY[]::text[]),
('Кокшетау','Көкшетау','Акмолинская область',ARRAY[]::text[]),
('Конаев','Қонаев','Алматинская область',ARRAY['Капчагай','Конаев','Қонаев']::text[]),
('Костанай','Қостанай','Костанайская область',ARRAY[]::text[]),
('Косшы','Қосшы','Акмолинская область',ARRAY['Косши']::text[]),
('Кулсары','Құлсары','Атырауская область',ARRAY['Кульсары']::text[]),
('Курчатов','Курчатов','Абайская область',ARRAY[]::text[]),
('Кызылорда','Қызылорда','Кызылординская область',ARRAY[]::text[]),
('Ленгер','Леңгір','Туркестанская область',ARRAY[]::text[]),
('Лисаковск','Лисаковск','Костанайская область',ARRAY[]::text[]),
('Макинск','Макинск','Акмолинская область',ARRAY[]::text[]),
('Мамлютка','Мамлют','Северо-Казахстанская область',ARRAY[]::text[]),
('Павлодар','Павлодар','Павлодарская область',ARRAY[]::text[]),
('Петропавловск','Петропавл','Северо-Казахстанская область',ARRAY[]::text[]),
('Приозёрск','Приозерск','Карагандинская область',ARRAY['Приозерск']::text[]),
('Риддер','Риддер','Восточно-Казахстанская область',ARRAY[]::text[]),
('Рудный','Рудный','Костанайская область',ARRAY[]::text[]),
('Сарань','Саран','Карагандинская область',ARRAY[]::text[]),
('Сарканд','СаркантСарқант','Жетысуская область',ARRAY[]::text[]),
('Сарыагаш','Сарыағаш','Туркестанская область',ARRAY[]::text[]),
('Сатпаев','СатбаевСәтбаев','Улытауская область',ARRAY[]::text[]),
('Семей','Семей','Абайская область',ARRAY[]::text[]),
('Сергеевка','Сергеев','Северо-Казахстанская область',ARRAY[]::text[]),
('Серебрянск','Серебрянск','Восточно-Казахстанская область',ARRAY[]::text[]),
('Степногорск','Степногорск','Акмолинская область',ARRAY[]::text[]),
('Степняк','Степняк','Акмолинская область',ARRAY[]::text[]),
('Тайынша','Тайынша','Северо-Казахстанская область',ARRAY[]::text[]),
('Талгар','Талғар','Алматинская область',ARRAY[]::text[]),
('Талдыкорган','Талдықорған','Жетысуская область',ARRAY[]::text[]),
('Тараз','Тараз','Жамбылская область',ARRAY[]::text[]),
('Текели','Текелі','Жетысуская область',ARRAY[]::text[]),
('Темир','ТемырТемір','Актюбинская область',ARRAY[]::text[]),
('Темиртау','ТемыртауТеміртау','Карагандинская область',ARRAY[]::text[]),
('Тобыл','Тобыл','Костанайская область',ARRAY[]::text[]),
('Туркестан','ТуркыстанТүркістан','Туркестанская область',ARRAY[]::text[]),
('Уральск','Орал','Западно-Казахстанская область',ARRAY[]::text[]),
('Усть-Каменогорск','ОскеменӨскемен','Восточно-Казахстанская область',ARRAY[]::text[]),
('Ушарал','Үшарал','Жетысуская область',ARRAY[]::text[]),
('Уштобе','Үштөбе','Жетысуская область',ARRAY[]::text[]),
('Форт-Шевченко','Форт-Шевченко','Мангистауская область',ARRAY[]::text[]),
('Хромтау','Хромтау','Актюбинская область',ARRAY[]::text[]),
('Шалкар','Шалқар','Актюбинская область',ARRAY[]::text[]),
('Шар','Шар','Абайская область',ARRAY[]::text[]),
('Шардара','Шардара','Туркестанская область',ARRAY[]::text[]),
('Шахтинск','Шахтинск','Карагандинская область',ARRAY[]::text[]),
('Шемонаиха','Шемонаиха','Восточно-Казахстанская область',ARRAY[]::text[]),
('Шу','Шу','Жамбылская область',ARRAY[]::text[]),
('Шымкент','Шымкент','Город республиканского значения',ARRAY[]::text[]),
('Щучинск','Щучинск','Акмолинская область',ARRAY[]::text[]),
('Экибастуз','Екібастұз','Павлодарская область',ARRAY[]::text[]),
('Эмба','Ембі','Актюбинская область',ARRAY[]::text[])
ON CONFLICT(name_ru) DO NOTHING;

CREATE OR REPLACE FUNCTION domly_normalize_address(value TEXT) RETURNS TEXT
LANGUAGE SQL IMMUTABLE PARALLEL SAFE AS $$
 SELECT trim(regexp_replace(translate(lower(value),'әіңғүұқөһёы','аингуукохеи'),'[^[:alnum:]]+',' ','g'));
$$;

-- Idempotent rewards: repeated approvals cannot credit the same apartment twice.
ALTER TABLE bonus_transactions ADD COLUMN IF NOT EXISTS dedupe_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS bonus_transactions_dedupe_key_unique ON bonus_transactions(dedupe_key) WHERE dedupe_key IS NOT NULL;

-- Moon AI conversations are separate from customer/cleaner order chats.
CREATE TABLE IF NOT EXISTS assistant_installations (
 id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
 key_hash TEXT NOT NULL UNIQUE,
 customer_id UUID REFERENCES app_users(id),
 first_opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 chat_id UUID REFERENCES chats(id)
);
CREATE TABLE IF NOT EXISTS assistant_installation_tokens (
 installation_id UUID NOT NULL REFERENCES assistant_installations(id) ON DELETE CASCADE,
 token TEXT NOT NULL UNIQUE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(installation_id,token)
);
ALTER TABLE chats ADD COLUMN IF NOT EXISTS installation_id UUID REFERENCES assistant_installations(id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_assistant_installation_chat ON chats(installation_id) WHERE type='assistant_guest';

ALTER TABLE chats ADD COLUMN IF NOT EXISTS customer_id UUID REFERENCES app_users(id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_assistant_customer_chat ON chats(customer_id) WHERE type='assistant';
ALTER TABLE chat_messages ALTER COLUMN sender_id DROP NOT NULL;
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS sender_kind TEXT NOT NULL DEFAULT 'user';
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS external_event_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_external_event ON chat_messages(external_event_id) WHERE external_event_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS moon_ai_outbox (
 id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
 customer_id UUID REFERENCES app_users(id),
 installation_id UUID REFERENCES assistant_installations(id),
 chat_id UUID NOT NULL REFERENCES chats(id),
 payment_id UUID REFERENCES payments(id),
 kind TEXT NOT NULL CHECK(kind IN ('invoice','message','abandoned_checkout','inactive_signup','inactive_install','area_verification','address_reverification','package_renewal','gift_certificate')),
 dedupe_key TEXT NOT NULL UNIQUE,
 payload JSONB NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','processing','sent','cancelled','failed','uncertain')),
 run_after TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 started_at TIMESTAMPTZ,
 finished_at TIMESTAMPTZ,
 provider_thread_id TEXT,
 failure_code TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_moon_ai_pending ON moon_ai_outbox(run_after) WHERE state='pending';
-- Shorten only untouched pending followups; preserve delivered rows and retry schedules.
UPDATE moon_ai_outbox
SET run_after=created_at+INTERVAL '5 minutes',
 payload=jsonb_set(payload,'{text}',to_jsonb(replace(COALESCE(payload->>'text',''),'30 минут','5 минут')))
WHERE kind IN ('inactive_signup','abandoned_checkout') AND state='pending'
 AND started_at IS NULL AND run_after=created_at+INTERVAL '30 minutes';

-- Move only untouched registration welcomes to ten minutes; sent messages and retries stay intact.
UPDATE moon_ai_outbox
SET run_after=created_at+INTERVAL '10 minutes',
 payload=jsonb_set(payload,'{text}',to_jsonb(replace(COALESCE(payload->>'text',''),'зарегистрировался 5 минут назад','зарегистрировался 10 минут назад')))
WHERE kind='inactive_signup' AND state='pending' AND started_at IS NULL
 AND run_after=created_at+INTERVAL '5 minutes';

-- Guests have no WhatsApp phone; they can still ask the in-app assistant first.
UPDATE moon_ai_outbox SET state='cancelled',failure_code='no_whatsapp_phone',finished_at=NOW()
WHERE kind='inactive_install' AND state='pending';

ALTER TABLE payments ADD COLUMN IF NOT EXISTS approval_source TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES app_users(id);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
-- Backfill only records with a recorded approval action or provider event.
UPDATE payments p SET approval_source='manual',
 approved_by=(SELECT a.actor_id FROM audit_logs a WHERE a.entity_id=p.id::text AND a.action='payment.confirmed' AND a.payload->>'source'='admin' ORDER BY a.created_at LIMIT 1),
 approved_at=COALESCE(p.paid_at,p.updated_at)
 WHERE p.status='paid' AND p.approval_source IS NULL AND EXISTS(SELECT 1 FROM audit_logs a WHERE a.entity_id=p.id::text AND a.action='payment.confirmed' AND a.payload->>'source'='admin');
UPDATE payments p SET approval_source=CASE WHEN p.payload ? 'moonAi' THEN 'moon_ai' ELSE p.provider::text END,
 approved_at=COALESCE(p.paid_at,p.updated_at)
 WHERE p.status='paid' AND p.approval_source IS NULL AND (p.provider='bonus' OR p.payload ? 'moonAi' OR EXISTS(SELECT 1 FROM payment_events e WHERE e.payment_id=p.id AND e.status='paid'));

-- Match MooonAI's phone/amount/status/time contract without an external payment ID.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS invoice_requested_at TIMESTAMPTZ;
UPDATE payments SET invoice_requested_at=created_at
 WHERE provider='kaspi' AND invoice_phone IS NOT NULL AND invoice_requested_at IS NULL
 AND status IN ('invoice_requested','paid','rejected','cancelled');
CREATE INDEX IF NOT EXISTS idx_payments_moon_match
 ON payments((regexp_replace(invoice_phone,'[^0-9]','','g')),amount,invoice_requested_at)
 WHERE provider='kaspi';
CREATE TABLE IF NOT EXISTS moon_ai_payment_callbacks (
 id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
 fingerprint TEXT NOT NULL UNIQUE,
 phone TEXT NOT NULL,
 amount NUMERIC(14,2) NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('invoice_sent','paid','rejected','cancelled')),
 event_time TIMESTAMPTZ NOT NULL,
 payment_id UUID REFERENCES payments(id),
 resolution TEXT NOT NULL CHECK(resolution IN ('matched','not_found','ambiguous')),
 candidate_ids UUID[] NOT NULL DEFAULT '{}',
 payload JSONB NOT NULL DEFAULT '{}',
 received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_moon_invoice_reviews_due ON moon_ai_payment_callbacks(received_at)
  WHERE payload->>'reviewDelayed'='true' AND NOT (payload ? 'reviewAlertedAt');


-- Restore the payment gate for outstanding, unassigned legacy orders.
WITH corrected AS (
 UPDATE service_orders SET status='pending_payment', updated_at=NOW()
 WHERE status IN ('pending_assignment','waiting_cleaner') AND cleaner_id IS NULL
   AND payable_amount>0
 RETURNING id
), history AS (
 INSERT INTO order_status_history(order_id,new_status,comment)
 SELECT id,'pending_payment','Восстановлено ожидание оплаты неоплаченных допуслуг' FROM corrected
 RETURNING order_id
)
UPDATE order_offers SET status='expired'
 WHERE order_id IN (SELECT order_id FROM history) AND status='offered';


-- Recover missing checkout records without guessing the payer's Kaspi number.
INSERT INTO payments(customer_id,order_id,provider,status,amount,payload)
 SELECT o.customer_id,o.id,'kaspi','pending',o.payable_amount,
   jsonb_build_object('kind','order_payment','recoveredCheckout',true)
 FROM service_orders o
 WHERE o.status='pending_payment' AND o.cleaner_id IS NULL AND o.payable_amount>0
 AND NOT EXISTS(SELECT 1 FROM payments p WHERE p.order_id=o.id);


-- Preserve Kazakh names; populate Russian-script display fallbacks.
CREATE OR REPLACE FUNCTION domly_russian_address(value TEXT) RETURNS TEXT
LANGUAGE SQL IMMUTABLE PARALLEL SAFE AS $$
 SELECT translate(value,'ӘәІіҢңҒғҮүҰұҚқӨөҺһ','АаИиНнГгУуУуКкОоХх');
$$;
UPDATE connected_houses SET street_ru=domly_russian_address(COALESCE(NULLIF(street_ru,''),street_kk)),
 residential_complex_ru=domly_russian_address(COALESCE(NULLIF(residential_complex_ru,''),residential_complex_kk))
 WHERE street_ru IS NULL OR street_ru='' OR street_ru ~ '[ӘәІіҢңҒғҮүҰұҚқӨөҺһ]'
 OR residential_complex_ru ~ '[ӘәІіҢңҒғҮүҰұҚқӨөҺһ]'
 OR (residential_complex_ru IS NULL AND residential_complex_kk IS NOT NULL);

ALTER TABLE app_users ADD COLUMN IF NOT EXISTS settings JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Cleaner verification contact information (safe to rerun on existing databases).
ALTER TABLE cleaner_profiles ADD COLUMN IF NOT EXISTS home_address TEXT;
ALTER TABLE cleaner_profiles ADD COLUMN IF NOT EXISTS emergency_contact_phone TEXT;
ALTER TABLE cleaner_profiles ADD COLUMN IF NOT EXISTS emergency_contact_relation TEXT;

-- Keep every historical record, but only one live quality review per address.
WITH ranked AS (
 SELECT id, ROW_NUMBER() OVER (
   PARTITION BY customer_id, address_id
   ORDER BY (document_file_id IS NOT NULL) DESC, (status='scheduled') DESC, created_at DESC, id DESC
 ) AS position
 FROM quality_check_requests WHERE status IN ('pending','scheduled')
)
UPDATE quality_check_requests q SET status='cancelled',
 admin_comment=CONCAT_WS(' ', NULLIF(q.admin_comment,''), 'duplicate_auto_closed'), updated_at=NOW()
FROM ranked r WHERE q.id=r.id AND r.position>1;
CREATE UNIQUE INDEX IF NOT EXISTS uq_quality_active_customer_address
 ON quality_check_requests(customer_id, (COALESCE(address_id::text, '')))
 WHERE status IN ('pending','scheduled');

-- Trusted messenger tools: immutable request audit and independently settled adjustments.
CREATE TABLE IF NOT EXISTS bot_area_events (
 event_id TEXT PRIMARY KEY,
 customer_id UUID NOT NULL REFERENCES app_users(id),
 request_hash TEXT NOT NULL,
 result JSONB NOT NULL,
 evidence JSONB NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS bot_area_events_plan_lookup
 ON bot_area_events(customer_id,(result->>'qualityCheckId'),created_at DESC,event_id DESC)
 WHERE evidence->>'documentType'='technical_plan' AND evidence->>'documentUrl' LIKE 'https://%';
CREATE TABLE IF NOT EXISTS area_package_adjustments (
 id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
 customer_package_id UUID NOT NULL REFERENCES customer_packages(id),
 event_id TEXT NOT NULL,
 payment_id UUID REFERENCES payments(id),
 bonus_credit NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK(bonus_credit>=0),
 old_total NUMERIC(12,2) NOT NULL,
 new_total NUMERIC(12,2) NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 UNIQUE(customer_package_id,event_id)
);
ALTER TABLE moon_ai_outbox DROP CONSTRAINT IF EXISTS moon_ai_outbox_kind_check;
ALTER TABLE moon_ai_outbox ADD CONSTRAINT moon_ai_outbox_kind_check
 CHECK(kind IN ('invoice','message','abandoned_checkout','inactive_signup','inactive_install','area_verification','address_reverification','package_renewal','gift_certificate'));

-- Persist immediately in the same transaction as the quality-team assignment.
-- No customer files, phone numbers, or documents are copied into chat messages.
CREATE OR REPLACE FUNCTION enqueue_quality_whatsapp() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE assistant_chat UUID;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM app_settings WHERE key='qualityAreaBotEnabled' AND value='true'::jsonb) THEN RETURN NEW; END IF;
 IF NEW.status<>'pending' OR NEW.address_id IS NULL OR NEW.document_file_id IS NOT NULL THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM customer_addresses WHERE id=NEW.address_id AND user_id=NEW.customer_id AND verified_area IS NULL) THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM app_users WHERE id=NEW.customer_id AND role='customer' AND status<>'blocked' AND deleted_at IS NULL AND phone ~ '^\+7[0-9]{10}$') THEN RETURN NEW; END IF;
 INSERT INTO chats(type,customer_id) VALUES('assistant',NEW.customer_id)
 ON CONFLICT(customer_id) WHERE type='assistant' DO UPDATE SET customer_id=EXCLUDED.customer_id RETURNING id INTO assistant_chat;
 INSERT INTO chat_participants(chat_id,user_id) VALUES(assistant_chat,NEW.customer_id) ON CONFLICT DO NOTHING;
 INSERT INTO moon_ai_outbox(customer_id,chat_id,kind,dedupe_key,payload)
 VALUES(NEW.customer_id,assistant_chat,'area_verification','quality-area:'||NEW.id::text,
   jsonb_build_object('qualityCheckId',NEW.id,'text','Запросить фото техплана квартиры. Без фото плана не отправлять заявку на проверку и не согласовывать визит.'))
 ON CONFLICT(dedupe_key) DO NOTHING;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS quality_check_whatsapp ON quality_check_requests;
CREATE TRIGGER quality_check_whatsapp AFTER INSERT OR UPDATE OF status ON quality_check_requests
 FOR EACH ROW EXECUTE FUNCTION enqueue_quality_whatsapp();

-- Separate technical control plane. It never trusts application administrator JWTs.
CREATE TABLE IF NOT EXISTS tech_accounts (
 id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), login TEXT NOT NULL UNIQUE,
 password_hash TEXT NOT NULL, display_name TEXT NOT NULL, owner BOOLEAN NOT NULL DEFAULT FALSE,
 permissions TEXT[] NOT NULL DEFAULT '{}', user_scope UUID[], disabled BOOLEAN NOT NULL DEFAULT FALSE,
 must_change_password BOOLEAN NOT NULL DEFAULT TRUE, muted_until TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS tech_sessions (
 id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), account_id UUID NOT NULL REFERENCES tech_accounts(id),
 token_hash TEXT NOT NULL UNIQUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 expires_at TIMESTAMPTZ NOT NULL, revoked_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS tech_login_attempts (
 id BIGSERIAL PRIMARY KEY, identity_hash TEXT NOT NULL, ip_hash TEXT NOT NULL, success BOOLEAN NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS tech_login_identity ON tech_login_attempts(identity_hash,created_at DESC);
CREATE INDEX IF NOT EXISTS tech_login_ip ON tech_login_attempts(ip_hash,created_at DESC);
CREATE TABLE IF NOT EXISTS tech_rules (
 id INTEGER PRIMARY KEY DEFAULT 1 CHECK(id=1), version INTEGER NOT NULL DEFAULT 1,
 config JSONB NOT NULL DEFAULT '{"eventsDays":30,"quarantineDays":14,"auditDays":365,"failedLoginThreshold":8,"deniedThreshold":10,"massOperationThreshold":80,"uploadThreshold":30,"blankDocumentStdDev":1,"blurReject":0.4,"blurReview":12}',
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO tech_rules(id) VALUES(1) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS tech_problems (
 id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), fingerprint TEXT NOT NULL UNIQUE,
 kind TEXT NOT NULL DEFAULT 'error', severity TEXT NOT NULL CHECK(severity IN ('info','warning','critical')),
 title TEXT NOT NULL, error_code TEXT, recommendation TEXT NOT NULL,
 first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(), last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(), occurrences BIGINT NOT NULL DEFAULT 0,
 status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','investigating','confirmed','dismissed','fixed')),
 assigned_to UUID REFERENCES tech_accounts(id), confirmed_cause TEXT, hypothesis TEXT,
 fixed_version TEXT, verification_note TEXT, verified_at TIMESTAMPTZ, last_alert_at TIMESTAMPTZ,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS tech_events (
 id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), request_id UUID NOT NULL,
 user_id UUID, user_name TEXT, user_role TEXT, auth_session_id UUID, client_session_id TEXT, operation_id TEXT,
 source TEXT NOT NULL DEFAULT 'server', action TEXT NOT NULL, entity_type TEXT, entity_id TEXT,
 result TEXT NOT NULL DEFAULT 'started' CHECK(result IN ('started','success','failure','interrupted','reported')),
 started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), finished_at TIMESTAMPTZ, duration_ms INTEGER,
 http_status INTEGER, error_code TEXT, user_message TEXT, failure_reason TEXT,
 platform TEXT, app_version TEXT, device TEXT, ip TEXT, gps JSONB,
 fields JSONB NOT NULL DEFAULT '{}'::jsonb, before_values JSONB, after_values JSONB,
 problem_id UUID REFERENCES tech_problems(id), signature TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS tech_events_time ON tech_events(started_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS tech_events_user_time ON tech_events(user_id,started_at,id);
CREATE INDEX IF NOT EXISTS tech_events_session ON tech_events(client_session_id,started_at);
CREATE INDEX IF NOT EXISTS tech_events_operation ON tech_events(operation_id,started_at);
CREATE INDEX IF NOT EXISTS tech_events_request ON tech_events(request_id);
CREATE INDEX IF NOT EXISTS tech_events_entity ON tech_events(entity_type,entity_id,started_at);
CREATE INDEX IF NOT EXISTS tech_events_problem ON tech_events(problem_id,started_at DESC);
CREATE INDEX IF NOT EXISTS tech_events_started ON tech_events(started_at) WHERE result='started';
CREATE TABLE IF NOT EXISTS tech_problem_comments (
 id BIGSERIAL PRIMARY KEY, problem_id UUID NOT NULL REFERENCES tech_problems(id), account_id UUID NOT NULL REFERENCES tech_accounts(id),
 text TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS tech_files (
 id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), file_id UUID REFERENCES files(id) ON DELETE SET NULL,
 event_id UUID REFERENCES tech_events(id) ON DELETE SET NULL, owner_id UUID, entity_type TEXT, entity_id TEXT,
 bucket TEXT NOT NULL, object_key TEXT NOT NULL, mime_type TEXT NOT NULL, size_bytes BIGINT, sha256 TEXT,
 filename TEXT, document_type TEXT NOT NULL DEFAULT 'media',
 decision TEXT NOT NULL CHECK(decision IN ('accepted','manual_review','rejected','unavailable')),
 reason TEXT NOT NULL, analysis JSONB NOT NULL DEFAULT '{}'::jsonb, algorithm_version TEXT NOT NULL,
 rules_version INTEGER NOT NULL, quarantined BOOLEAN NOT NULL DEFAULT FALSE, original_available BOOLEAN NOT NULL DEFAULT TRUE,
 review_status TEXT NOT NULL DEFAULT 'pending', reviewed_by UUID REFERENCES tech_accounts(id), review_note TEXT,
 expires_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(file_id)
);
CREATE INDEX IF NOT EXISTS tech_files_owner ON tech_files(owner_id,created_at DESC);
CREATE INDEX IF NOT EXISTS tech_files_event ON tech_files(event_id);
CREATE INDEX IF NOT EXISTS tech_files_expiry ON tech_files(expires_at) WHERE quarantined=TRUE;
CREATE TABLE IF NOT EXISTS tech_audit (
 seq BIGSERIAL PRIMARY KEY, id UUID NOT NULL DEFAULT uuid_generate_v4(),
 account_id UUID, session_id UUID, action TEXT NOT NULL, target_type TEXT, target_id TEXT,
 result TEXT NOT NULL, payload JSONB NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 previous_hash TEXT NOT NULL, entry_hash TEXT NOT NULL
);
CREATE OR REPLACE FUNCTION protect_tech_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('domly.tech_archive',TRUE) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'technical audit is append-only'; END IF;
 RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS immutable_tech_audit ON tech_audit;
CREATE TRIGGER immutable_tech_audit BEFORE UPDATE OR DELETE ON tech_audit FOR EACH ROW EXECUTE FUNCTION protect_tech_audit();
CREATE TABLE IF NOT EXISTS tech_audit_archives (
 id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), first_seq BIGINT NOT NULL,last_seq BIGINT NOT NULL,
 previous_hash TEXT NOT NULL,last_hash TEXT NOT NULL,sha256 TEXT NOT NULL,object_key TEXT NOT NULL,rows INTEGER NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS tech_notifications (
 id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), account_id UUID NOT NULL REFERENCES tech_accounts(id),
 problem_id UUID REFERENCES tech_problems(id), event_id UUID REFERENCES tech_events(id) ON DELETE SET NULL,
 importance TEXT NOT NULL, title TEXT NOT NULL, dedupe_key TEXT NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), acknowledged_at TIMESTAMPTZ, acknowledged_by UUID REFERENCES tech_accounts(id),
 UNIQUE(account_id,dedupe_key)
);
CREATE INDEX IF NOT EXISTS tech_notification_account ON tech_notifications(account_id,created_at DESC);
CREATE TABLE IF NOT EXISTS tech_push_subscriptions (
 id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), account_id UUID NOT NULL REFERENCES tech_accounts(id),
 endpoint_hash TEXT NOT NULL UNIQUE, subscription JSONB NOT NULL, disabled BOOLEAN NOT NULL DEFAULT FALSE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS tech_push_deliveries (
 id UUID PRIMARY KEY DEFAULT uuid_generate_v4(), notification_id UUID NOT NULL REFERENCES tech_notifications(id) ON DELETE CASCADE,
 subscription_id UUID NOT NULL REFERENCES tech_push_subscriptions(id) ON DELETE CASCADE,
 status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, next_attempt TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 failure_code TEXT, sent_at TIMESTAMPTZ, UNIQUE(notification_id,subscription_id)
);
CREATE TABLE IF NOT EXISTS tech_heartbeats (
 service TEXT PRIMARY KEY, observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), state JSONB NOT NULL
);
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS auth_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS password_change_required BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE files ADD COLUMN IF NOT EXISTS technical_sha256 TEXT;
ALTER TABLE files ADD COLUMN IF NOT EXISTS technical_quality JSONB;

CREATE INDEX IF NOT EXISTS tech_problems_status ON tech_problems(status,last_seen DESC);
CREATE INDEX IF NOT EXISTS tech_events_source_actor ON tech_events(source,user_id,started_at DESC);
CREATE INDEX IF NOT EXISTS tech_push_pending ON tech_push_deliveries(status,next_attempt);
CREATE INDEX IF NOT EXISTS tech_audit_at ON tech_audit(at,seq);

-- Admin date filters also apply to checklist templates.
ALTER TABLE checklist_templates ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE checklist_report_items ADD COLUMN IF NOT EXISTS required BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE checklist_reports ADD COLUMN IF NOT EXISTS note TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS api_idempotency (
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL, key TEXT NOT NULL, fingerprint TEXT NOT NULL,
  response JSONB, status_code INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), completed_at TIMESTAMPTZ,
  PRIMARY KEY(user_id,scope,key)
);

-- Only claims created by a handler that commits result and mutation together may be recovered.
ALTER TABLE api_idempotency ADD COLUMN IF NOT EXISTS recovery_safe BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE checklist_reports ADD COLUMN IF NOT EXISTS requirements_initialized BOOLEAN NOT NULL DEFAULT FALSE;

-- Durable delivery for newly created notifications. Existing history is not re-sent.
CREATE TABLE IF NOT EXISTS notification_deliveries (
  notification_id UUID PRIMARY KEY REFERENCES notifications(id) ON DELETE CASCADE,
  payload JSONB NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  lease_until TIMESTAMPTZ,
  lease_token UUID,
  delivered_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- One provider acceptance per recipient, regardless of retries or device count.
CREATE TABLE IF NOT EXISTS notification_push_acceptances (
  notification_id UUID NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(notification_id,user_id)
);
CREATE TABLE IF NOT EXISTS notification_push_attempts (
  notification_id UUID NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  attempted BOOLEAN NOT NULL,
  failed BOOLEAN NOT NULL,
  PRIMARY KEY(notification_id,user_id)
);
CREATE INDEX IF NOT EXISTS idx_notifications_history ON notifications(created_at DESC,id DESC);

CREATE INDEX IF NOT EXISTS notification_deliveries_pending
  ON notification_deliveries(available_at,created_at) WHERE delivered_at IS NULL;

-- Preserve editable summaries independently of the full legal/information text.
ALTER TABLE content_pages ADD COLUMN IF NOT EXISTS presentation JSONB NOT NULL DEFAULT '{}'::jsonb;

-- A deletion closes access immediately; support can restore the same account for 30 days.
CREATE TABLE IF NOT EXISTS account_deletion_requests (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  previous_status TEXT NOT NULL,
  previous_registration_status TEXT,
  previous_verification_status TEXT,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  restore_until TIMESTAMPTZ NOT NULL,
  restored_at TIMESTAMPTZ,
  restored_by UUID REFERENCES app_users(id) ON DELETE SET NULL,
  anonymized_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS account_deletion_active_user ON account_deletion_requests(user_id)
  WHERE restored_at IS NULL AND anonymized_at IS NULL;
CREATE INDEX IF NOT EXISTS account_deletion_expiry ON account_deletion_requests(restore_until)
  WHERE restored_at IS NULL AND anonymized_at IS NULL;

-- Extend the former default schedule without overwriting a customized schedule.
UPDATE app_settings SET value='["08:00","10:00","12:00","14:00","16:00","18:00"]'::jsonb, updated_at=NOW()
WHERE key='slotStartTimes' AND value='["08:00","10:00","12:00","14:00","16:00"]'::jsonb;

ALTER TABLE cleaner_profiles ADD COLUMN IF NOT EXISTS is_online BOOLEAN NOT NULL DEFAULT TRUE;

-- Apply the requested duration formula once; later administrator edits survive deploys.
WITH applied AS (
  INSERT INTO app_settings(key,value) VALUES('cleaningDurationFormulaVersion','1'::jsonb)
  ON CONFLICT(key) DO NOTHING RETURNING key
)
UPDATE app_settings SET value=CASE key WHEN 'baseCleaningMinutes' THEN '0'::jsonb ELSE '1.6'::jsonb END,updated_at=NOW()
WHERE key IN ('baseCleaningMinutes','minutesPerM2') AND EXISTS(SELECT 1 FROM applied);

-- Recalculate future, unstarted appointments once, as requested by the owner.
DO $$
DECLARE changed_count INTEGER;
BEGIN
  INSERT INTO app_settings(key,value) VALUES('futureCleaningDurationRecalculatedV1','true'::jsonb)
  ON CONFLICT(key) DO NOTHING;
  IF FOUND THEN
    WITH candidates AS MATERIALIZED (
      SELECT o.id,o.cleaner_id,o.scheduled_date,o.start_time,o.end_time AS old_end,
        o.estimated_duration_minutes AS old_minutes,
        GREATEST(1,ROUND(COALESCE(NULLIF(a.verified_area,0),NULLIF(a.area,0),NULLIF(o.area,0),50)*1.6+
          COALESCE((SELECT SUM(oa.duration_minutes) FROM order_addons oa WHERE oa.order_id=o.id
            AND oa.payment_status NOT IN ('cancelled','rejected','refunded')),0)))::int AS minutes
      FROM service_orders o LEFT JOIN customer_addresses a ON a.id=o.address_id
      WHERE o.status IN ('draft','pending_payment','pending_assignment','waiting_cleaner','assigned','confirmed')
        AND o.scheduled_date+o.start_time>(NOW() AT TIME ZONE 'Asia/Almaty')
    ), changed AS (
      UPDATE service_orders o SET estimated_duration_minutes=c.minutes,
        end_time=c.start_time+c.minutes*INTERVAL '1 minute',updated_at=NOW()
      FROM candidates c WHERE o.id=c.id
        AND EXTRACT(EPOCH FROM c.start_time)/60+c.minutes<=21*60
        AND NOT EXISTS(SELECT 1 FROM service_orders other WHERE other.cleaner_id=c.cleaner_id
          AND other.id<>c.id AND other.scheduled_date=c.scheduled_date
          AND other.status NOT IN ('cancelled','canceled','completed')
          AND other.start_time<c.start_time+c.minutes*INTERVAL '1 minute' AND other.end_time>c.start_time)
      RETURNING o.id,c.old_minutes,c.old_end,o.estimated_duration_minutes,o.end_time
    )
    INSERT INTO audit_logs(action,entity_type,entity_id,payload)
      SELECT 'cleaning.duration_recalculated','order',id::text,
        jsonb_build_object('oldMinutes',old_minutes,'newMinutes',estimated_duration_minutes,
          'oldEnd',old_end,'newEnd',end_time,'minutesPerM2',1.6) FROM changed;
    GET DIAGNOSTICS changed_count = ROW_COUNT;
    RAISE NOTICE 'Future cleaning durations recalculated: %',changed_count;
  END IF;
END $$;

-- Preserve the best available package description for historical purchases.
UPDATE customer_packages cp SET purchase_config=COALESCE(cp.purchase_config,'{}'::jsonb)||
  jsonb_build_object('packageSnapshot',to_jsonb(pkg),'packageSnapshotSource','catalog_at_backfill')
FROM catalog_packages pkg WHERE pkg.id=cp.package_id
  AND (cp.purchase_config->'packageSnapshot' IS NULL OR cp.purchase_config->'packageSnapshot'='null'::jsonb);

UPDATE customer_packages cp SET purchase_config=COALESCE(cp.purchase_config,'{}'::jsonb)||
  jsonb_build_object('addressSnapshot',to_jsonb(a)) FROM customer_addresses a
WHERE a.id=cp.address_id AND (cp.purchase_config->'addressSnapshot' IS NULL OR cp.purchase_config->'addressSnapshot'='null'::jsonb);

CREATE TABLE IF NOT EXISTS cleaner_work_schedule_requests (
 id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
 cleaner_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
 week_start DATE NOT NULL,
 days JSONB NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','superseded')),
 client_request_id TEXT,
 review_comment TEXT,
 reviewed_by UUID REFERENCES app_users(id) ON DELETE SET NULL,
 reviewed_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 UNIQUE(cleaner_id,client_request_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_cleaner_pending_work_week ON cleaner_work_schedule_requests(cleaner_id,week_start) WHERE status='pending';
CREATE INDEX IF NOT EXISTS idx_work_schedule_review ON cleaner_work_schedule_requests(status,created_at DESC);
CREATE TABLE IF NOT EXISTS cleaner_working_days (
 cleaner_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
 work_date DATE NOT NULL,
 start_time TIME NOT NULL,
 end_time TIME NOT NULL,
 request_id UUID NOT NULL REFERENCES cleaner_work_schedule_requests(id) ON DELETE CASCADE,
 PRIMARY KEY(cleaner_id,work_date),
 CHECK(end_time>start_time)
);

-- Resolve an overnight visit using its duration, with a clock fallback for legacy rows.
CREATE OR REPLACE FUNCTION cleaning_end_at(service_day DATE,start_clock TIME,end_clock TIME,duration_minutes INTEGER)
RETURNS TIMESTAMP LANGUAGE SQL IMMUTABLE AS $$
 SELECT service_day+start_clock+CASE WHEN duration_minutes>0 THEN duration_minutes*INTERVAL '1 minute'
 ELSE (end_clock-start_clock)+CASE WHEN end_clock<start_clock THEN INTERVAL '1 day' ELSE INTERVAL '0 day' END END
$$;

-- Team assignments are additive: historical single-cleaner orders retain their
-- original representation and remain executable without migration of bookings.
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS required_cleaners INTEGER NOT NULL DEFAULT 1 CHECK(required_cleaners>0);
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS labor_duration_minutes INTEGER;
CREATE TABLE IF NOT EXISTS order_team_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES service_orders(id) ON DELETE CASCADE,
  cleaner_id UUID REFERENCES app_users(id),
  slot_number INTEGER NOT NULL CHECK(slot_number>=0),
  allocated_area NUMERIC(10,2) NOT NULL CHECK(allocated_area>=0 AND allocated_area<=250),
  status TEXT NOT NULL DEFAULT 'reserved' CHECK(status IN ('reserved','offered','accepted','in_progress','completed')),
  accepted_at TIMESTAMPTZ, started_at TIMESTAMPTZ, completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(order_id,slot_number), UNIQUE(order_id,cleaner_id)
);
CREATE INDEX IF NOT EXISTS order_team_members_cleaner_idx ON order_team_members(cleaner_id,order_id);
CREATE TABLE IF NOT EXISTS team_photo_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES service_orders(id) ON DELETE CASCADE,
  cleaner_id UUID NOT NULL REFERENCES app_users(id),
  photo_urls JSONB NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(order_id,cleaner_id)
);
CREATE OR REPLACE VIEW cleaner_order_workloads AS
 SELECT o.id,o.cleaner_id,o.scheduled_date,o.start_time,o.end_time,o.estimated_duration_minutes,o.status,
   COALESCE(NULLIF(o.area,0),a.verified_area,a.area,0) AS area,o.total_amount
 FROM service_orders o LEFT JOIN customer_addresses a ON a.id=o.address_id
 WHERE o.cleaner_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM order_team_members tm WHERE tm.order_id=o.id)
 UNION ALL
 SELECT o.id,m.cleaner_id,o.scheduled_date,o.start_time,o.end_time,o.estimated_duration_minutes,o.status,
   m.allocated_area AS area,
   (FLOOR(o.total_amount*100/o.required_cleaners)+CASE WHEN m.slot_number<MOD(ROUND(o.total_amount*100)::bigint,o.required_cleaners) THEN 1 ELSE 0 END)/100 AS total_amount
 FROM order_team_members m JOIN service_orders o ON o.id=m.order_id WHERE m.cleaner_id IS NOT NULL;
CREATE OR REPLACE FUNCTION domly_order_has_cleaner(target_order UUID,actor UUID)
RETURNS BOOLEAN LANGUAGE SQL STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM order_team_members m WHERE m.order_id=target_order AND m.cleaner_id=actor
   AND m.status IN ('accepted','in_progress','completed'))
 OR EXISTS(SELECT 1 FROM service_orders o WHERE o.id=target_order AND o.cleaner_id=actor
   AND NOT EXISTS(SELECT 1 FROM order_team_members m WHERE m.order_id=o.id))
$$;
CREATE OR REPLACE FUNCTION domly_order_cleaner_area(target_order UUID,actor UUID)
RETURNS NUMERIC LANGUAGE SQL STABLE AS $$
 SELECT COALESCE((SELECT allocated_area FROM order_team_members WHERE order_id=target_order AND cleaner_id=actor),
   (SELECT COALESCE(NULLIF(o.area,0),a.verified_area,a.area,0) FROM service_orders o LEFT JOIN customer_addresses a ON a.id=o.address_id WHERE o.id=target_order))
$$;

-- Effective by service date in Astana; retain the previous policy in November.
CREATE OR REPLACE FUNCTION domly_cleaner_gap_minutes(service_day DATE)
RETURNS INTEGER LANGUAGE SQL IMMUTABLE AS $$
 SELECT CASE WHEN service_day>=DATE '2026-12-01' THEN 90 ELSE 0 END
$$;
CREATE OR REPLACE FUNCTION domly_cleaner_gap_allowed(cleaner UUID,service_day DATE,start_clock TIME,end_clock TIME,duration_minutes INTEGER,exclude_order UUID DEFAULT NULL)
RETURNS BOOLEAN LANGUAGE SQL STABLE AS $$
 SELECT NOT EXISTS(SELECT 1 FROM cleaner_order_workloads w
 WHERE w.cleaner_id=cleaner AND w.status NOT IN ('cancelled','canceled','draft')
 AND (w.status<>'completed' OR GREATEST(domly_cleaner_gap_minutes(service_day),domly_cleaner_gap_minutes(w.scheduled_date))>0)
 AND (exclude_order IS NULL OR w.id<>exclude_order)
 -- The operator approved the 78-minute gap after this specific preceding visit.
 -- Later visits, changed start times, and other workers still use the normal rule.
 AND NOT (
   service_day=DATE '2026-12-06' AND start_clock=TIME '14:30'
   AND w.scheduled_date=service_day AND w.start_time=TIME '10:00'
   AND cleaning_end_at(w.scheduled_date,w.start_time,w.end_time,w.estimated_duration_minutes)
       =service_day+TIME '13:12'
   AND EXISTS (
     SELECT 1 FROM service_orders approved
     JOIN audit_logs al ON al.entity_id=approved.id::text
     WHERE approved.id=exclude_order AND approved.numeric_id=86 AND approved.cleaner_id=cleaner
       AND approved.scheduled_date=service_day AND approved.start_time=start_clock
       AND al.action='order.dispatch_changed' AND al.entity_type='order'
       AND al.payload @> '{"gapException":true,"date":"2026-12-06","time":"14:30","source":"authorized_operator_request"}'
   )
 )
 AND w.scheduled_date+w.start_time < cleaning_end_at(service_day,start_clock,end_clock,duration_minutes)
   + GREATEST(domly_cleaner_gap_minutes(service_day),domly_cleaner_gap_minutes(w.scheduled_date))*INTERVAL '1 minute'
 AND cleaning_end_at(w.scheduled_date,w.start_time,w.end_time,w.estimated_duration_minutes)
   + GREATEST(domly_cleaner_gap_minutes(service_day),domly_cleaner_gap_minutes(w.scheduled_date))*INTERVAL '1 minute' > service_day+start_clock)
$$;

-- One policy for customer slot previews, offers and atomic assignment checks.
-- Completed visits still consume the day's area. Exclude the edited visit once.
CREATE OR REPLACE FUNCTION domly_reject_store_review_participant()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM app_users WHERE store_review_only
    AND id IN ((to_jsonb(NEW)->>'customer_id')::uuid,(to_jsonb(NEW)->>'cleaner_id')::uuid,
               (to_jsonb(NEW)->>'user_id')::uuid)) THEN
    RAISE EXCEPTION USING ERRCODE='PZ007',MESSAGE='Store review accounts cannot participate in live orders';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS isolate_store_review ON service_orders;
CREATE TRIGGER isolate_store_review BEFORE INSERT OR UPDATE OF customer_id,cleaner_id ON service_orders
  FOR EACH ROW EXECUTE FUNCTION domly_reject_store_review_participant();
CREATE OR REPLACE FUNCTION domly_reject_store_review_order_dispatch()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW)->>'cleaner_id') IS NOT NULL AND EXISTS (
    SELECT 1 FROM service_orders o JOIN app_users u ON u.id=o.customer_id
    WHERE o.id=NEW.order_id AND u.store_review_only
  ) THEN
    RAISE EXCEPTION USING ERRCODE='PZ007',MESSAGE='Store review orders cannot be dispatched';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS isolate_store_review_order ON order_offers;
CREATE TRIGGER isolate_store_review_order BEFORE INSERT OR UPDATE OF order_id,cleaner_id ON order_offers
  FOR EACH ROW EXECUTE FUNCTION domly_reject_store_review_order_dispatch();
DROP TRIGGER IF EXISTS isolate_store_review_order ON order_team_members;
CREATE TRIGGER isolate_store_review_order BEFORE INSERT OR UPDATE OF order_id,cleaner_id ON order_team_members
  FOR EACH ROW EXECUTE FUNCTION domly_reject_store_review_order_dispatch();

DROP TRIGGER IF EXISTS isolate_store_review ON order_offers;
CREATE TRIGGER isolate_store_review BEFORE INSERT OR UPDATE OF cleaner_id ON order_offers
  FOR EACH ROW EXECUTE FUNCTION domly_reject_store_review_participant();
DROP TRIGGER IF EXISTS isolate_store_review ON order_team_members;
CREATE TRIGGER isolate_store_review BEFORE INSERT OR UPDATE OF cleaner_id ON order_team_members
  FOR EACH ROW EXECUTE FUNCTION domly_reject_store_review_participant();
DROP TRIGGER IF EXISTS isolate_store_review ON preorders;
CREATE TRIGGER isolate_store_review BEFORE INSERT OR UPDATE OF customer_id ON preorders
  FOR EACH ROW EXECUTE FUNCTION domly_reject_store_review_participant();
DROP TRIGGER IF EXISTS isolate_store_review ON payments;
CREATE TRIGGER isolate_store_review BEFORE INSERT OR UPDATE OF customer_id ON payments
  FOR EACH ROW EXECUTE FUNCTION domly_reject_store_review_participant();
DROP TRIGGER IF EXISTS isolate_store_review ON customer_packages;
CREATE TRIGGER isolate_store_review BEFORE INSERT OR UPDATE OF customer_id ON customer_packages
  FOR EACH ROW EXECUTE FUNCTION domly_reject_store_review_participant();

DROP TRIGGER IF EXISTS isolate_store_review ON quality_check_requests;
CREATE TRIGGER isolate_store_review BEFORE INSERT OR UPDATE OF customer_id ON quality_check_requests
  FOR EACH ROW EXECUTE FUNCTION domly_reject_store_review_participant();

DROP TRIGGER IF EXISTS isolate_store_review ON service_address_requests;
CREATE TRIGGER isolate_store_review BEFORE INSERT OR UPDATE OF customer_id ON service_address_requests
  FOR EACH ROW EXECUTE FUNCTION domly_reject_store_review_participant();
DROP TRIGGER IF EXISTS isolate_store_review ON house_waitlist;
CREATE TRIGGER isolate_store_review BEFORE INSERT OR UPDATE OF user_id ON house_waitlist
  FOR EACH ROW EXECUTE FUNCTION domly_reject_store_review_participant();
DROP TRIGGER IF EXISTS isolate_store_review ON payouts;
CREATE TRIGGER isolate_store_review BEFORE INSERT OR UPDATE OF cleaner_id ON payouts
  FOR EACH ROW EXECUTE FUNCTION domly_reject_store_review_participant();

UPDATE notifications n SET read_at=NOW()
FROM cleaner_work_schedule_requests r JOIN app_users u ON u.id=r.cleaner_id
WHERE n.target_type='work_schedule' AND n.target_id=r.id::text AND u.store_review_only
  AND n.role IN ('admin','superadmin') AND n.read_at IS NULL;

ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS schedule_overrides JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Keep an administrator's exception with its specific worker and interval.
CREATE OR REPLACE FUNCTION domly_admin_schedule_exception_applies(cleaner UUID,service_day DATE,start_clock TIME,end_clock TIME,duration_minutes INTEGER,order_id UUID)
RETURNS BOOLEAN LANGUAGE SQL STABLE AS $$
 SELECT EXISTS (
   SELECT 1 FROM service_orders o
   CROSS JOIN LATERAL (SELECT o.schedule_overrides->cleaner::text AS approval) item
   WHERE o.id=order_id AND o.scheduled_date=service_day AND o.start_time=start_clock
     AND item.approval->>'date'=service_day::text
     AND (item.approval->>'start')::time=start_clock
     AND cleaning_end_at(service_day,start_clock,end_clock,duration_minutes)<=(item.approval->>'endsAt')::timestamp
     AND domly_order_has_cleaner(o.id,cleaner)
 )
$$;

CREATE OR REPLACE FUNCTION domly_cleaner_slot_allowed(cleaner UUID,service_day DATE,start_clock TIME,end_clock TIME,duration_minutes INTEGER,incoming_area NUMERIC,exclude_order UUID DEFAULT NULL)
RETURNS BOOLEAN LANGUAGE SQL STABLE AS $$
 SELECT NOT EXISTS(SELECT 1 FROM app_users u WHERE u.id=cleaner AND u.store_review_only)
 AND (domly_admin_schedule_exception_applies(cleaner,service_day,start_clock,end_clock,duration_minutes,exclude_order)
 OR (incoming_area>=0 AND incoming_area<=230
 AND domly_cleaner_gap_allowed(cleaner,service_day,start_clock,end_clock,duration_minutes,exclude_order)
 AND EXISTS(SELECT 1 FROM cleaner_working_days wd JOIN cleaner_work_schedule_requests wr ON wr.id=wd.request_id
   WHERE wr.status='approved' AND wd.cleaner_id=cleaner AND wd.work_date=service_day
   AND wd.start_time<=start_clock AND wd.end_time>=start_clock
   AND GREATEST(cleaning_end_at(service_day,start_clock,end_clock,duration_minutes),cleaning_end_at(service_day,start_clock,end_clock,0))<=service_day+wd.end_time+INTERVAL '2 hours')
 AND incoming_area+COALESCE((SELECT SUM(o.area)
   FROM cleaner_order_workloads o
   WHERE o.cleaner_id=cleaner AND o.scheduled_date=service_day
   AND o.status NOT IN ('cancelled','draft') AND (exclude_order IS NULL OR o.id<>exclude_order)),0)<=230))
$$;

-- Correct future estimates to the services actually attached to each visit.
DO $$
DECLARE changed_count INTEGER;
BEGIN
  INSERT INTO app_settings(key,value) VALUES('futureCleaningDurationRecalculatedV2','true'::jsonb)
  ON CONFLICT(key) DO NOTHING;
  IF FOUND THEN
    WITH candidates AS MATERIALIZED (
      SELECT o.id,o.cleaner_id,o.scheduled_date,o.start_time,o.end_time AS old_end,
        o.estimated_duration_minutes AS old_minutes,
        GREATEST(1,ROUND(COALESCE(NULLIF(a.verified_area,0),NULLIF(a.area,0),NULLIF(o.area,0),50)*1.6+
          COALESCE((SELECT SUM(oa.duration_minutes) FROM order_addons oa WHERE oa.order_id=o.id
            AND oa.payment_status NOT IN ('cancelled','rejected','refunded')),0)))::int AS minutes
      FROM service_orders o LEFT JOIN customer_addresses a ON a.id=o.address_id
      WHERE o.status IN ('draft','pending_payment','pending_assignment','waiting_cleaner','assigned','confirmed')
        AND o.scheduled_date+o.start_time>(NOW() AT TIME ZONE 'Asia/Almaty')
    ), changed AS (
      UPDATE service_orders o SET estimated_duration_minutes=c.minutes,
        end_time=c.start_time+c.minutes*INTERVAL '1 minute',updated_at=NOW()
      FROM candidates c WHERE o.id=c.id
        AND (o.estimated_duration_minutes IS DISTINCT FROM c.minutes OR o.end_time IS DISTINCT FROM (c.start_time+c.minutes*INTERVAL '1 minute')::time)
        AND NOT EXISTS(SELECT 1 FROM service_orders other WHERE other.cleaner_id=c.cleaner_id
          AND other.id<>c.id
          AND other.status NOT IN ('cancelled','canceled','completed')
          AND other.scheduled_date+other.start_time<c.scheduled_date+c.start_time+c.minutes*INTERVAL '1 minute'
          AND cleaning_end_at(other.scheduled_date,other.start_time,other.end_time,other.estimated_duration_minutes)>c.scheduled_date+c.start_time)
      RETURNING o.id,c.old_minutes,c.old_end,o.estimated_duration_minutes,o.end_time
    )
    INSERT INTO audit_logs(action,entity_type,entity_id,payload)
      SELECT 'cleaning.duration_recalculated','order',id::text,
        jsonb_build_object('oldMinutes',old_minutes,'newMinutes',estimated_duration_minutes,
          'oldEnd',old_end,'newEnd',end_time,'minutesPerM2',1.6) FROM changed;
    GET DIAGNOSTICS changed_count = ROW_COUNT;
    RAISE NOTICE 'Future cleaning durations recalculated: %',changed_count;
  END IF;
END $$;

-- Editor options are independent of price calculation; NULL retains legacy quantity behavior.
ALTER TABLE catalog_addons ADD COLUMN IF NOT EXISTS supports_quantity BOOLEAN;
ALTER TABLE catalog_addons ADD COLUMN IF NOT EXISTS features JSONB NOT NULL DEFAULT '[]'::jsonb;

-- One new, administrator-editable tariff. Copy the current single-cleaning rate
-- once; subsequent migrations must not overwrite an administrator's edits.
INSERT INTO catalog_packages
  (name_ru, name_kk, description_ru, cleaning_count, months, base_price, price_per_m2, active, features)
SELECT 'Уборка после ремонта', 'Жөндеуден кейінгі тазалау',
  'Перед оплатой ознакомьтесь с перечнем работ и подтвердите согласие.',
  1, 1, source.base_price, source.price_per_m2, TRUE,
  jsonb_build_object(
    'systemKey', 'post_renovation',
    'isSpecial', TRUE, 'requiresConsent', TRUE, 'sortOrder', 6,
    'frequency', 'Разовая уборка', 'discountPercent', 0,
    'items', COALESCE(source.features->'items', '[]'::jsonb),
    'importantInfo', 'Уборка после ремонта оформляется на один выезд. Ниже указан включённый в тариф перечень работ. Стоимость рассчитывается по площади квартиры. Дополнительные услуги, не входящие в перечень, оформляются отдельно.'
  )
FROM (
  SELECT * FROM catalog_packages
  WHERE active=TRUE AND cleaning_count=1 AND months=1
    AND COALESCE(features->>'isSpecial','false') <> 'true'
    AND lower(name_ru) NOT LIKE '%ремонт%' AND lower(name_ru) NOT LIKE '%генераль%'
  ORDER BY CASE WHEN lower(name_ru) LIKE '%разов%' THEN 0 ELSE 1 END, created_at, id
  LIMIT 1
) source
WHERE NOT EXISTS (SELECT 1 FROM catalog_packages WHERE features->>'systemKey'='post_renovation' OR lower(name_ru)='уборка после ремонта')
ON CONFLICT (name_ru, cleaning_count, months) DO NOTHING;

-- Installed clients still display this legacy checkout hint after their area
-- preflight. Correct only the stock wording; preserve administrator overrides.
UPDATE translations SET ru='Пакет можно оплатить сейчас. Для подтверждения площади загрузите технический план в профиле.'
WHERE source='Пакет можно оплатить сейчас. В течение 48 часов отдел контроля качества приедет к вам для проверки площади. Также вы можете пройти проверку в приложении, загрузив план квартиры.'
AND ru=source;

-- Monthly entitlements are anchored to the confirmed payment, not the calendar.
CREATE TABLE IF NOT EXISTS customer_package_periods (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  customer_package_id UUID NOT NULL REFERENCES customer_packages(id) ON DELETE CASCADE,
  period_index INTEGER NOT NULL CHECK(period_index>=0),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL CHECK(ends_at>starts_at),
  quota INTEGER NOT NULL CHECK(quota>=0),
  legacy_used INTEGER NOT NULL DEFAULT 0 CHECK(legacy_used>=0),
  expired_cleanings INTEGER NOT NULL DEFAULT 0 CHECK(expired_cleanings>=0),
  UNIQUE(customer_package_id,period_index)
);
ALTER TABLE customer_package_periods ADD COLUMN IF NOT EXISTS promotion_redemption_id UUID REFERENCES promotion_redemptions(id);
CREATE INDEX IF NOT EXISTS customer_package_periods_expiry ON customer_package_periods(ends_at);
CREATE INDEX IF NOT EXISTS service_orders_package_period ON service_orders(customer_package_id,scheduled_date,start_time)
  WHERE status NOT IN ('cancelled','canceled');
CREATE INDEX IF NOT EXISTS payments_paid_customer_package ON payments(customer_package_id)
  WHERE status='paid';

-- Stable monthly credit allocation permits early use without reviving expired credits on cancellation.
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS visit_forfeited_at TIMESTAMPTZ;
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS usage_period_id UUID REFERENCES customer_package_periods(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS service_orders_usage_period ON service_orders(usage_period_id) WHERE status NOT IN ('cancelled','canceled');

-- Dedicated bot ordering replay ledger. No credentials are stored here.
CREATE TABLE IF NOT EXISTS bot_ordering_requests (
 request_key TEXT PRIMARY KEY,
 operation TEXT NOT NULL,
 fingerprint TEXT NOT NULL,
 customer_id UUID REFERENCES app_users(id),
 response JSONB NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_bot_audit_created ON audit_logs(created_at DESC) WHERE payload->>'actorKind'='bot';

-- Serviceability is enforced at the database boundary, including legacy clients.
ALTER TABLE customer_addresses ADD COLUMN IF NOT EXISTS service_status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE customer_addresses ADD COLUMN IF NOT EXISTS area_reverification_required BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE customer_addresses ADD COLUMN IF NOT EXISTS area_invalidated_at TIMESTAMPTZ;
CREATE OR REPLACE FUNCTION domly_service_zones_enforced() RETURNS BOOLEAN LANGUAGE SQL STABLE AS $$
 SELECT COALESCE((SELECT value='true'::jsonb FROM app_settings WHERE key='enforceServiceZones'),TRUE)
$$;
CREATE OR REPLACE FUNCTION domly_address_key(value TEXT) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
 SELECT regexp_replace(lower(coalesce(value,'')),'[[:space:].,;\-]','','g')
$$;
CREATE OR REPLACE FUNCTION domly_polygon_contains(shape JSONB,lat NUMERIC,lng NUMERIC) RETURNS BOOLEAN LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE points TEXT; item JSONB; outer_ring BOOLEAN; ring_index INTEGER:=0;
BEGIN
 IF lat IS NULL OR lng IS NULL OR lat NOT BETWEEN -90 AND 90 OR lng NOT BETWEEN -180 AND 180 THEN RETURN FALSE; END IF;
 IF jsonb_typeof(shape)='object' THEN
  IF shape->>'type'='Feature' THEN RETURN domly_polygon_contains(shape->'geometry',lat,lng); END IF;
  IF shape->>'type'='MultiPolygon' THEN
   FOR item IN SELECT value FROM jsonb_array_elements(shape->'coordinates') LOOP
    IF domly_polygon_contains(jsonb_build_object('type','Polygon','coordinates',item),lat,lng) THEN RETURN TRUE; END IF;
   END LOOP;RETURN FALSE;
  END IF;
  IF shape->>'type'='Polygon' THEN
   outer_ring:=FALSE;
   FOR item IN SELECT value FROM jsonb_array_elements(shape->'coordinates') LOOP
    IF ring_index=0 THEN outer_ring:=domly_polygon_contains(item,lat,lng);
    ELSIF domly_polygon_contains(item,lat,lng) THEN RETURN FALSE; END IF;
    ring_index:=ring_index+1;
   END LOOP;RETURN outer_ring;
  END IF;RETURN FALSE;
 END IF;
 IF jsonb_typeof(shape)<>'array' OR jsonb_array_length(shape)<3 THEN RETURN FALSE; END IF;
 SELECT string_agg('('||
  CASE WHEN jsonb_typeof(value)='array' THEN (value->>0)::numeric ELSE COALESCE(value->>'lng',value->>'longitude',value->>'_longitude')::numeric END||','||
  CASE WHEN jsonb_typeof(value)='array' THEN (value->>1)::numeric ELSE COALESCE(value->>'lat',value->>'latitude',value->>'_latitude')::numeric END||')',',') INTO points FROM jsonb_array_elements(shape);
 IF points IS NULL THEN RETURN FALSE; END IF;
 RETURN point(lng::float8,lat::float8) <@ ('('||points||')')::polygon;
EXCEPTION WHEN OTHERS THEN RETURN FALSE;
END $$;
CREATE OR REPLACE FUNCTION domly_city_key(value TEXT) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
 SELECT CASE WHEN domly_address_key(regexp_replace(lower(coalesce(value,'')),'^(город[[:space:]]+|г[.][[:space:]]*|г[[:space:]]+)','')) IN ('астана','astana','нурсултан','nursultan','нұрсұлтан') THEN 'астана' ELSE domly_address_key(regexp_replace(lower(coalesce(value,'')),'^(город[[:space:]]+|г[.][[:space:]]*|г[[:space:]]+)','')) END
$$;
-- Match Russian/Kazakh street spelling and explicit street-type labels, never house prefixes.
CREATE OR REPLACE FUNCTION domly_street_key(value TEXT) RETURNS TEXT LANGUAGE SQL IMMUTABLE AS $$
 SELECT regexp_replace(regexp_replace(' '||domly_normalize_address(value)||' ',
  ' (проспект|пр т|прт|пр|улица|ул|дангили|дангил|кошеси|коше|бульвар|бул|переулок|пер|шоссе) ', ' ', 'g'), '[[:space:]]+', '', 'g')
$$;
-- A city-wide policy accepts manually entered city addresses, while explicit
-- rural settlements and supplied points beyond the city boundary stay excluded.
CREATE OR REPLACE FUNCTION domly_rural_service_location(city_value TEXT,settlement_value TEXT,street_value TEXT) RETURNS BOOLEAN LANGUAGE SQL IMMUTABLE AS $$
 SELECT (NULLIF(trim(coalesce(settlement_value,'')),'') IS NOT NULL AND domly_city_key(settlement_value)<>domly_city_key(city_value))
 OR lower(trim(coalesce(street_value,''))) ~ '^(пос[её]лок|пос[.]|п[.]|пгт|село|с[.]|аул|ауыл|кент|village|settlement)([[:space:].,]|$)'
 OR (domly_city_key(city_value)='астана' AND domly_normalize_address(street_value) ~ '^(косшы|косши|kosshy|qosshy|коянди|караоткель|караоткел|каражар|талапкер)([[:space:],.]|$)')
$$;
CREATE OR REPLACE FUNCTION domly_location_in_service_zone(city_value TEXT,street_value TEXT,house_value TEXT,lat NUMERIC,lng NUMERIC) RETURNS BOOLEAN LANGUAGE SQL STABLE AS $$
 SELECT CASE WHEN EXISTS(SELECT 1 FROM service_zones z WHERE z.active AND z.covers_entire_city AND domly_city_key(z.city)=domly_city_key(city_value))
 THEN NOT domly_rural_service_location(city_value,NULL,street_value)
 AND NULLIF(trim(coalesce(street_value,'')),'') IS NOT NULL AND NULLIF(trim(coalesce(house_value,'')),'') IS NOT NULL
 AND EXISTS(SELECT 1 FROM service_zones z WHERE z.active AND z.covers_entire_city AND domly_city_key(z.city)=domly_city_key(city_value)
   AND ((lat IS NULL AND lng IS NULL) OR domly_polygon_contains(COALESCE(z.city_boundary,z.polygon),lat,lng)))
 ELSE (EXISTS(SELECT 1 FROM connected_houses h JOIN service_zones z ON z.id=h.zone_id
  WHERE h.active AND z.active AND domly_city_key(h.city)=domly_city_key(city_value)
   AND domly_city_key(z.city)=domly_city_key(city_value)
   AND (domly_street_key(h.street_ru)=domly_street_key(street_value) OR (NULLIF(h.street_kk,'') IS NOT NULL AND domly_street_key(h.street_kk)=domly_street_key(street_value)))
   AND domly_street_key(street_value)<>'' AND domly_address_key(h.house)=domly_address_key(house_value))
 OR EXISTS(SELECT 1 FROM service_zones z WHERE z.active AND domly_city_key(z.city)=domly_city_key(city_value) AND domly_polygon_contains(z.polygon,lat,lng))) END
$$;
CREATE OR REPLACE FUNCTION domly_service_location_allowed(city_value TEXT,settlement_value TEXT,street_value TEXT,house_value TEXT,lat NUMERIC,lng NUMERIC) RETURNS BOOLEAN LANGUAGE SQL STABLE AS $$
 SELECT domly_location_in_service_zone(city_value,street_value,house_value,lat,lng)
 AND NOT (EXISTS(SELECT 1 FROM service_zones z WHERE z.active AND z.covers_entire_city AND domly_city_key(z.city)=domly_city_key(city_value))
 AND domly_rural_service_location(city_value,settlement_value,street_value))
$$;
CREATE OR REPLACE FUNCTION domly_assert_service_address(address_uuid UUID,require_area BOOLEAN DEFAULT TRUE) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE a customer_addresses%ROWTYPE;
BEGIN
 IF NOT domly_service_zones_enforced() THEN RETURN; END IF;
 SELECT * INTO a FROM customer_addresses WHERE id=address_uuid;
 IF NOT FOUND OR a.service_status='needs_new_address' OR NOT domly_service_location_allowed(a.city,a.settlement,a.street,a.house,a.latitude,a.longitude) THEN
  RAISE EXCEPTION USING ERRCODE='PZ001',MESSAGE='Адрес вне активных зон обслуживания. Можно отправить только заявку на подключение адреса.';
 END IF;
 IF a.area_reverification_required AND (require_area OR EXISTS(SELECT 1 FROM app_users WHERE id=a.user_id AND settings->>'requiresAddressReverification'='true')) THEN
  RAISE EXCEPTION USING ERRCODE='PZ002',MESSAGE='После изменения адреса загрузите новый технический план и подтвердите площадь нового адреса.';
 END IF;
END $$;
CREATE OR REPLACE FUNCTION domly_service_order_zone_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status::text IN ('cancelled','canceled','completed') THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN PERFORM domly_assert_service_address(NEW.address_id,TRUE);
 ELSIF NEW.address_id IS DISTINCT FROM OLD.address_id OR NEW.scheduled_date IS DISTINCT FROM OLD.scheduled_date
  OR NEW.start_time IS DISTINCT FROM OLD.start_time THEN
  PERFORM domly_assert_service_address(NEW.address_id,TRUE);
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS service_order_zone_guard ON service_orders;
CREATE TRIGGER service_order_zone_guard BEFORE INSERT OR UPDATE ON service_orders FOR EACH ROW EXECUTE FUNCTION domly_service_order_zone_guard();
CREATE OR REPLACE FUNCTION domly_package_zone_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' OR NEW.address_id IS DISTINCT FROM OLD.address_id THEN PERFORM domly_assert_service_address(NEW.address_id,FALSE); END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS package_zone_guard ON customer_packages;
CREATE TRIGGER package_zone_guard BEFORE INSERT OR UPDATE ON customer_packages FOR EACH ROW EXECUTE FUNCTION domly_package_zone_guard();
CREATE OR REPLACE FUNCTION domly_address_change_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
 IF NOT domly_service_zones_enforced() THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN
  IF EXISTS(SELECT 1 FROM app_users WHERE id=NEW.user_id AND settings->>'requiresAddressReverification'='true') THEN NEW.area_reverification_required:=TRUE;NEW.area_invalidated_at:=NOW();NEW.verified_area:=NULL; END IF;
  NEW.service_status:=CASE WHEN domly_service_location_allowed(NEW.city,NEW.settlement,NEW.street,NEW.house,NEW.latitude,NEW.longitude) THEN 'active' ELSE 'outside_service_area' END;
  RETURN NEW;
 END IF;
 IF (domly_address_key(NEW.city),domly_address_key(NEW.settlement),domly_address_key(NEW.street),domly_address_key(NEW.house),domly_address_key(NEW.apartment))
  IS DISTINCT FROM (domly_address_key(OLD.city),domly_address_key(OLD.settlement),domly_address_key(OLD.street),domly_address_key(OLD.house),domly_address_key(OLD.apartment)) THEN
  NEW.verified_area:=NULL;
  NEW.area_reverification_required:=OLD.area_reverification_required OR OLD.verified_area IS NOT NULL OR OLD.service_status='needs_new_address';
  NEW.area_invalidated_at:=NOW();
  IF (domly_address_key(NEW.city),domly_address_key(NEW.settlement),domly_address_key(NEW.street),domly_address_key(NEW.house)) IS DISTINCT FROM (domly_address_key(OLD.city),domly_address_key(OLD.settlement),domly_address_key(OLD.street),domly_address_key(OLD.house)) AND NEW.latitude IS NOT DISTINCT FROM OLD.latitude AND NEW.longitude IS NOT DISTINCT FROM OLD.longitude THEN NEW.latitude:=NULL;NEW.longitude:=NULL; END IF;
  NEW.service_status:=CASE WHEN domly_service_location_allowed(NEW.city,NEW.settlement,NEW.street,NEW.house,NEW.latitude,NEW.longitude) THEN 'active' ELSE 'outside_service_area' END;
 ELSIF NEW.verified_area IS NOT NULL AND OLD.area_reverification_required THEN
  IF OLD.service_status='needs_new_address' OR NOT domly_service_location_allowed(OLD.city,OLD.settlement,OLD.street,OLD.house,OLD.latitude,OLD.longitude) THEN RAISE EXCEPTION USING ERRCODE='PZ001',MESSAGE='Сначала укажите адрес в активной зоне.'; END IF;
  IF NOT EXISTS(SELECT 1 FROM quality_check_requests q JOIN files f ON f.id=q.document_file_id
   WHERE q.address_id=OLD.id AND q.customer_id=OLD.user_id AND q.status NOT IN ('rejected','cancelled')
    AND f.owner_id=OLD.user_id AND f.created_at>=OLD.area_invalidated_at) THEN
   RAISE EXCEPTION USING ERRCODE='PZ002',MESSAGE='Для нового адреса требуется новый технический план.';
  END IF;
  NEW.area_reverification_required:=FALSE;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS address_change_guard ON customer_addresses;
CREATE TRIGGER address_change_guard BEFORE INSERT OR UPDATE ON customer_addresses FOR EACH ROW EXECUTE FUNCTION domly_address_change_guard();
ALTER TABLE moon_ai_outbox DROP CONSTRAINT IF EXISTS moon_ai_outbox_kind_check;
ALTER TABLE moon_ai_outbox ADD CONSTRAINT moon_ai_outbox_kind_check CHECK(kind IN ('invoice','message','abandoned_checkout','inactive_signup','inactive_install','area_verification','address_reverification','package_renewal','gift_certificate'));

CREATE OR REPLACE FUNCTION domly_payment_zone_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE address_uuid UUID;
BEGIN
 IF NEW.status::text IN ('paid','refunded','rejected','cancelled') THEN RETURN NEW; END IF;
 -- Existing cleaning orders may still be paid for and completed after coverage changes.
 IF NEW.order_id IS NOT NULL THEN RETURN NEW; END IF;
 IF NEW.customer_package_id IS NOT NULL THEN SELECT address_id INTO address_uuid FROM customer_packages WHERE id=NEW.customer_package_id;
 ELSIF NEW.order_id IS NOT NULL THEN SELECT address_id INTO address_uuid FROM service_orders WHERE id=NEW.order_id; END IF;
 IF address_uuid IS NOT NULL THEN PERFORM domly_assert_service_address(address_uuid,FALSE); END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS payment_zone_guard ON payments;
CREATE TRIGGER payment_zone_guard BEFORE INSERT OR UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION domly_payment_zone_guard();

-- Older engine endpoints must not bypass the service-address checks.
CREATE OR REPLACE FUNCTION domly_legacy_zone_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
 IF NOT domly_service_zones_enforced() THEN RETURN NEW; END IF;
 IF to_jsonb(NEW)->>'status' IN ('CANCELLED','COMPLETED','cancelled','completed') THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN PERFORM domly_assert_service_address(NEW.apartment_id,TRUE);
 ELSIF NEW.apartment_id IS DISTINCT FROM OLD.apartment_id OR to_jsonb(NEW)->>'date' IS DISTINCT FROM to_jsonb(OLD)->>'date' OR to_jsonb(NEW)->>'start_time' IS DISTINCT FROM to_jsonb(OLD)->>'start_time' THEN
  PERFORM domly_assert_service_address(NEW.apartment_id,TRUE);
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS legacy_order_zone_guard ON orders;
CREATE TRIGGER legacy_order_zone_guard BEFORE INSERT OR UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION domly_legacy_zone_guard();
DROP TRIGGER IF EXISTS legacy_package_zone_guard ON user_packages;
CREATE TRIGGER legacy_package_zone_guard BEFORE INSERT OR UPDATE ON user_packages FOR EACH ROW EXECUTE FUNCTION domly_legacy_zone_guard();
DROP TRIGGER IF EXISTS legacy_custom_package_zone_guard ON custom_packages;
CREATE TRIGGER legacy_custom_package_zone_guard BEFORE INSERT OR UPDATE ON custom_packages FOR EACH ROW EXECUTE FUNCTION domly_legacy_zone_guard();
DROP TRIGGER IF EXISTS legacy_calendar_zone_guard ON scheduled_cleanings;
CREATE TRIGGER legacy_calendar_zone_guard BEFORE INSERT OR UPDATE ON scheduled_cleanings FOR EACH ROW EXECUTE FUNCTION domly_legacy_zone_guard();
-- Zone checks belong to new bookings, not fulfilment of existing orders.
DROP TRIGGER IF EXISTS offer_zone_guard ON order_offers;

CREATE OR REPLACE FUNCTION domly_quality_address_proof_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE changed_at TIMESTAMPTZ;
BEGIN
 IF NOT domly_service_zones_enforced() OR NEW.status<>'approved' THEN RETURN NEW; END IF;
 SELECT area_invalidated_at INTO changed_at FROM customer_addresses WHERE id=NEW.address_id;
 IF changed_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM files WHERE id=NEW.document_file_id AND owner_id=NEW.customer_id AND created_at>=changed_at) THEN
  RAISE EXCEPTION USING ERRCODE='PZ002',MESSAGE='Документ относится к старому адресу. Загрузите новый технический план.';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS quality_address_proof_guard ON quality_check_requests;
CREATE TRIGGER quality_address_proof_guard BEFORE INSERT OR UPDATE ON quality_check_requests FOR EACH ROW EXECUTE FUNCTION domly_quality_address_proof_guard();

-- Administrative CRM data is separate from all customer-facing profile payloads.
CREATE TABLE IF NOT EXISTS admin_customer_crm (
 customer_id UUID PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
 stage TEXT NOT NULL DEFAULT 'new' CHECK(stage IN ('new','working','purchased','refused','processed')),
 revision INTEGER NOT NULL DEFAULT 1,
 updated_by UUID REFERENCES app_users(id) ON DELETE SET NULL,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS admin_customer_crm_stage_idx ON admin_customer_crm(stage);
CREATE TABLE IF NOT EXISTS admin_customer_notes (
 id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
 customer_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
 author_id UUID REFERENCES app_users(id) ON DELETE SET NULL,
 updated_by UUID REFERENCES app_users(id) ON DELETE SET NULL,
 body TEXT NOT NULL CHECK(char_length(body) BETWEEN 1 AND 10000),
 revision INTEGER NOT NULL DEFAULT 1,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS admin_customer_notes_customer_idx ON admin_customer_notes(customer_id,created_at DESC,id);

-- Reuse the native WhatsApp delivery outbox, including opt-out and pause handling.
ALTER TABLE moon_ai_outbox DROP CONSTRAINT IF EXISTS moon_ai_outbox_kind_check;
ALTER TABLE moon_ai_outbox ADD CONSTRAINT moon_ai_outbox_kind_check
 CHECK(kind IN ('invoice','message','abandoned_checkout','inactive_signup','inactive_install','area_verification','address_reverification','package_renewal','gift_certificate'));


-- Backfill received-review notification links for already installed Pro clients.
UPDATE notifications n SET target_type='user',target_id='review:'||r.id::text,
 body_ru='Оценка: '||r.rating::text||' из 5.'||CASE WHEN NULLIF(trim(r.comment),'') IS NULL THEN '' ELSE E'\n'||left(trim(r.comment),600) END||E'\nОтзывы: Профиль → Рейтинг.',
 body_kk='Баға: 5 ішінен '||r.rating::text||'.'||CASE WHEN NULLIF(trim(r.comment),'') IS NULL THEN '' ELSE E'\n'||left(trim(r.comment),600) END||E'\nПікірлер: Профиль → Рейтинг.'
FROM reviews r WHERE n.target_type='review' AND n.target_id=r.id::text
 AND n.user_id=r.cleaner_id AND r.author_role='customer';
-- End received-review notification backfill.

-- Temporary expiry campaigns are reversible; each completed pause extends deadlines once.
INSERT INTO app_settings(key,value) VALUES('packageExpiryPromotion','{"intervals":[]}'::jsonb) ON CONFLICT(key) DO NOTHING;
ALTER TABLE customer_packages ADD COLUMN IF NOT EXISTS expiry_pause_offsets JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Administrator-created push broadcasts: immutable content and request-key deduplication.
CREATE TABLE IF NOT EXISTS admin_push_campaigns (
 id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
 created_by UUID REFERENCES app_users(id) ON DELETE SET NULL,
 request_key TEXT NOT NULL,
 audience TEXT NOT NULL CHECK(audience IN ('customer','cleaner','all')),
 title TEXT NOT NULL,
 body TEXT NOT NULL,
 recipient_count INTEGER NOT NULL DEFAULT 0 CHECK(recipient_count>=0),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 UNIQUE(created_by,request_key)
);
ALTER TABLE admin_push_campaigns ADD COLUMN IF NOT EXISTS is_promotion BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS idx_admin_push_campaigns_created ON admin_push_campaigns(created_at DESC,id);
CREATE INDEX IF NOT EXISTS idx_notifications_campaign_dedupe ON notifications(dedupe_key) WHERE dedupe_key IS NOT NULL;

-- Half-hour booking choices, published through runtime settings to installed apps.
-- Keep custom late slots; change the default once, without resetting later admin edits.
DO $$
BEGIN
 INSERT INTO app_settings(key,value) VALUES('bookingHalfHourChoicesV1','true'::jsonb) ON CONFLICT DO NOTHING;
 IF FOUND THEN
  INSERT INTO app_settings(key,value)
  VALUES('slotStartTimes',(SELECT jsonb_agg(to_char(t,'HH24:MI') ORDER BY t)
   FROM generate_series(TIMESTAMP '2000-01-01 10:00',TIMESTAMP '2000-01-01 18:00',INTERVAL '30 minutes') t))
  ON CONFLICT(key) DO UPDATE SET value=(
   SELECT jsonb_agg(clock ORDER BY clock) FROM (
    SELECT DISTINCT clock FROM jsonb_array_elements_text(EXCLUDED.value || app_settings.value) clock
    WHERE clock ~ '^(1[0-9]|2[0-3]):[0-5][0-9]$'
   ) choices);
 END IF;
END $$;

-- Administrator-only acknowledgements; excluded from public application settings.
CREATE TABLE IF NOT EXISTS admin_notice_reviews (
 admin_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
 notice_kind TEXT NOT NULL,
 entity_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
 reviewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(admin_id,notice_kind,entity_id)
);

ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS manual_dispatch BOOLEAN NOT NULL DEFAULT FALSE;

-- Release any capacity tentatively held before an account was marked for review.
UPDATE service_orders o SET manual_dispatch=TRUE
FROM app_users u WHERE u.id=o.customer_id AND u.store_review_only AND NOT o.manual_dispatch;

-- Start the approved campaign when deployed. Previously settled purchases
-- are not backfilled, and subsequent schema runs preserve all admin edits.
INSERT INTO promotions(id,title_ru,title_kk,description_ru,description_kk,package_id,reward_type,reward_value,active,starts_at,presentation)
SELECT 'b4108b9f-3c60-48a1-ba57-7bdd09cc6c14',
  'Четвёртый месяц в подарок','Төртінші ай сыйлыққа',
  'Купите квартальный пакет и получите ещё месяц уборок по выбранному тарифу.',
  'Тоқсандық пакет сатып алып, таңдаған тарифіңіз бойынша тағы бір ай тазалау алыңыз.',
  k.id,'gift_cleanings',0,TRUE,GREATEST(NOW(),TIMESTAMPTZ '2026-12-07 00:00:00+05'),
  jsonb_build_object(
    'giftMonths',1,'giftMatchingMonthly',TRUE,'showBannerReward',FALSE,'packageName',k.name_ru,
    'notificationTitle','Четвёртый месяц уборок в подарок',
    'notificationBody','Купите новый квартальный пакет DomLY и получите ещё месяц по вашему тарифу. Если у вас уже есть пакет, вы тоже можете участвовать.',
    'fullInfo','Оплатите новый квартальный пакет в период акции. В подарок — четвёртый месяц: 2, 4 или 8 уборок в зависимости от выбранного тарифа. Подарочные уборки доступны после трёх оплаченных месяцев. Действующий пакет не мешает покупке. Покупки, оплаченные до начала акции, не участвуют.',
    'features',jsonb_build_array('2 уборки в месяц → 2 в подарок','4 уборки в месяц → 4 в подарок','8 уборок в месяц → 8 в подарок'))
FROM catalog_packages k
WHERE k.active AND k.months=3 AND k.features->>'isQuarterly'='true'
ORDER BY k.created_at,k.id LIMIT 1
ON CONFLICT(id) DO NOTHING;


-- The quarterly gift remains eligible for purchase with its home banner hidden.
UPDATE promotions SET presentation=presentation || '{"showOnHome":false}'::jsonb,updated_at=NOW()
WHERE id='b4108b9f-3c60-48a1-ba57-7bdd09cc6c14' AND NOT presentation ? 'showOnHome';

-- Absent setting giftCertificatesEnabled is treated as disabled.
CREATE TABLE IF NOT EXISTS gift_certificates (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  payment_id UUID NOT NULL UNIQUE REFERENCES payments(id),
  purchaser_id UUID NOT NULL REFERENCES app_users(id),
  recipient_phone TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount BETWEEN 1 AND 1000000),
  recipient_id UUID REFERENCES app_users(id),
  issued_at TIMESTAMPTZ,
  redeemed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS gift_certificates_recipient_phone_idx
  ON gift_certificates(recipient_phone) WHERE issued_at IS NOT NULL;
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS gift_balance NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE bonus_transactions ADD COLUMN IF NOT EXISTS gift_amount NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE gift_certificates ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;
ALTER TABLE gift_certificates ADD COLUMN IF NOT EXISTS share_enabled BOOLEAN NOT NULL DEFAULT FALSE;

-- A platform-funded gift certificate is a certificate, not a fabricated payment.
CREATE TABLE IF NOT EXISTS gift_certificate_campaigns (
  campaign_key TEXT PRIMARY KEY,
  amount INTEGER NOT NULL CHECK (amount BETWEEN 1 AND 1000000),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ends_at > starts_at)
);
CREATE TABLE IF NOT EXISTS gift_certificate_campaign_awards (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  campaign_key TEXT NOT NULL REFERENCES gift_certificate_campaigns(campaign_key),
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL CHECK (amount BETWEEN 1 AND 1000000),
  redeemed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(campaign_key,user_id)
);
CREATE INDEX IF NOT EXISTS idx_gift_certificate_campaign_awards_user
  ON gift_certificate_campaign_awards(user_id,created_at DESC);
CREATE TABLE IF NOT EXISTS gift_certificate_campaign_deliveries (
  campaign_key TEXT NOT NULL REFERENCES gift_certificate_campaigns(campaign_key),
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sending','enqueued','delivered','failed','opted_out')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  failure_code TEXT,
  provider_thread_id TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(campaign_key,user_id)
);
INSERT INTO gift_certificate_campaigns(campaign_key,amount,starts_at,ends_at,active)
VALUES ('new_year_3000_2027',3000,NOW(),TIMESTAMPTZ '2027-01-15 00:00:00+05',TRUE)
ON CONFLICT(campaign_key) DO NOTHING;
-- The existing customer cohort receives one certificate each; retries are safe.
INSERT INTO gift_certificate_campaign_awards(campaign_key,user_id,amount)
SELECT c.campaign_key,u.id,c.amount
FROM gift_certificate_campaigns c
JOIN app_users u ON u.role='customer' AND u.is_phone_verified
  AND u.deleted_at IS NULL AND u.status<>'blocked' AND NOT u.store_review_only
WHERE c.campaign_key='new_year_3000_2027' AND u.created_at<=c.ends_at
ON CONFLICT(campaign_key,user_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS meta_purchase_outbox (
  payment_id UUID PRIMARY KEY REFERENCES payments(id) ON DELETE CASCADE,
  mode TEXT NOT NULL,
  extinfo JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  next_try TIMESTAMPTZ DEFAULT now(),
  attempts INT NOT NULL DEFAULT 0,
  result TEXT
);
CREATE INDEX IF NOT EXISTS meta_pending ON meta_purchase_outbox(next_try) WHERE next_try IS NOT NULL;

CREATE TABLE IF NOT EXISTS mobile_first_opens (
  id UUID PRIMARY KEY,
  platform TEXT NOT NULL CHECK(platform IN ('a2','i2')),
  fresh BOOLEAN NOT NULL,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  customer_id UUID REFERENCES app_users(id) ON DELETE CASCADE,
  linked_at TIMESTAMPTZ,
  tags JSONB NOT NULL DEFAULT '{}',
  extinfo JSONB,
  mode TEXT,
  next_try TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0,
  result TEXT
);
CREATE INDEX IF NOT EXISTS mobile_opens_customer ON mobile_first_opens(customer_id,opened_at);
CREATE INDEX IF NOT EXISTS mobile_opens_due ON mobile_first_opens(next_try) WHERE next_try IS NOT NULL;
ALTER TABLE meta_purchase_outbox ADD COLUMN IF NOT EXISTS install_id UUID;

-- One independent warning window for each outstanding cleaning balance.
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS unpaid_since TIMESTAMPTZ;
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS unpaid_warning_id UUID;
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS unpaid_admin_day DATE;
CREATE OR REPLACE FUNCTION domly_reset_unpaid_window() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('draft','cancelled','canceled','refunded','completed')
     OR (NEW.payable_amount<=0 AND NEW.status<>'pending_payment') THEN
    NEW.unpaid_since:=NULL;
    NEW.unpaid_warning_id:=NULL;
  ELSIF (OLD.payable_amount<=0 AND OLD.status<>'pending_payment')
      OR NEW.payable_amount>OLD.payable_amount OR OLD.status IN ('draft','cancelled','canceled') THEN
    NEW.unpaid_since:=NOW();
    NEW.unpaid_warning_id:=NULL;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS domly_unpaid_window ON service_orders;
CREATE TRIGGER domly_unpaid_window BEFORE UPDATE OF status,payable_amount ON service_orders
  FOR EACH ROW EXECUTE FUNCTION domly_reset_unpaid_window();

-- Only new local cancellations are eligible. Never replay historical invoices.
CREATE TABLE IF NOT EXISTS moon_invoice_revocations (
 payment_id UUID PRIMARY KEY REFERENCES payments(id) ON DELETE CASCADE,
 thread_id UUID NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','dispatching','accepted','review','confirmed','stopped')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 next_check TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 alerted_at TIMESTAMPTZ,
 reason TEXT
);
CREATE INDEX IF NOT EXISTS moon_revocation_due ON moon_invoice_revocations(next_check)
 WHERE state IN ('pending','dispatching','accepted','review');
CREATE OR REPLACE FUNCTION domly_queue_invoice_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.provider='kaspi' AND NEW.status='cancelled' AND OLD.status IN ('draft','pending','invoice_requested')
    AND NEW.paid_at IS NULL AND NEW.applied_at IS NULL AND NEW.amount>0
    AND NOT EXISTS(SELECT 1 FROM payment_events WHERE payment_id=NEW.id AND provider='kaspi'
      AND event_type='moon_ai_status' AND status IN ('cancelled','paid','rejected','refunded')) THEN
   INSERT INTO moon_invoice_revocations(payment_id,thread_id)
   SELECT NEW.id,id FROM moon_ai_outbox WHERE payment_id=NEW.id AND kind='invoice'
    AND dedupe_key='invoice:'||NEW.id::text AND state IN ('processing','sent','uncertain')
   ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS domly_invoice_revocation ON payments;
CREATE TRIGGER domly_invoice_revocation AFTER UPDATE OF status ON payments
 FOR EACH ROW WHEN (NEW.status='cancelled' AND OLD.status IS DISTINCT FROM NEW.status)
 EXECUTE FUNCTION domly_queue_invoice_revocation();

CREATE OR REPLACE FUNCTION domly_settle_invoice_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE moon_invoice_revocations SET state=CASE WHEN NEW.status='cancelled' THEN 'confirmed' ELSE 'stopped' END,
   reason='moon_'||NEW.status::text WHERE payment_id=NEW.payment_id AND state NOT IN ('confirmed','stopped');
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS domly_revocation_response ON payment_events;
CREATE TRIGGER domly_revocation_response AFTER INSERT ON payment_events
 FOR EACH ROW WHEN (NEW.provider='kaspi' AND NEW.event_type='moon_ai_status'
    AND NEW.status IN ('cancelled','paid','refunded','rejected'))
 EXECUTE FUNCTION domly_settle_invoice_revocation();

-- Preserve acknowledgements independently of mutable catalog and review rows.
CREATE TABLE IF NOT EXISTS quality_events (
 id bigserial PRIMARY KEY, order_id uuid REFERENCES service_orders(id) ON DELETE CASCADE,
 actor_id uuid, kind text NOT NULL, details jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS quality_order_events ON quality_events(order_id,id);
CREATE INDEX IF NOT EXISTS quality_pending ON quality_events(kind,actor_id,id);
CREATE OR REPLACE FUNCTION domly_quality_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status='completed' AND OLD.status IS DISTINCT FROM NEW.status THEN
 INSERT INTO quality_events(order_id,actor_id,kind) VALUES(NEW.id,NEW.customer_id,'completed');
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS domly_quality_complete ON service_orders;
CREATE TRIGGER domly_quality_complete AFTER UPDATE OF status ON service_orders
 FOR EACH ROW EXECUTE FUNCTION domly_quality_transition();
-- A booking can be acknowledged before the order exists. Link once, only for the same customer, package and slot.
CREATE OR REPLACE FUNCTION domly_quality_booking() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.start_time IS NOT NULL AND NEW.scheduled_date IS NOT NULL THEN
 UPDATE quality_events SET order_id=NEW.id WHERE id=(
 SELECT id FROM quality_events WHERE kind='booking' AND actor_id=NEW.customer_id AND order_id IS NULL
 AND details->>'date'=to_char(NEW.scheduled_date,'YYYY-MM-DD')
 AND left(details->>'time',5)=to_char(NEW.start_time,'HH24:MI')
 AND details#>>'{scope,packageId}'=coalesce(NEW.package_id,(SELECT package_id FROM customer_packages WHERE id=NEW.customer_package_id))::text
 AND created_at>now()-interval '24 hours' ORDER BY id DESC LIMIT 1 FOR UPDATE
 ) AND order_id IS NULL;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS domly_quality_booking_link ON service_orders;
CREATE TRIGGER domly_quality_booking_link AFTER INSERT OR UPDATE OF scheduled_date,start_time ON service_orders
 FOR EACH ROW EXECUTE FUNCTION domly_quality_booking();

-- Separate channel. Existing Kaspi / MoonAI payments retain their provider.
ALTER TYPE payment_provider ADD VALUE IF NOT EXISTS 'kaspi_direct';
CREATE TABLE IF NOT EXISTS kaspi_web_operations (
 payment_id uuid PRIMARY KEY REFERENCES payments(id),
 state jsonb NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS kaspi_web_bank_ref ON kaspi_web_operations
 ((state->>'kaspiPosOrganizationId'),(state->>'kaspiPosOperationId'));
CREATE TABLE IF NOT EXISTS kaspi_web_audit (
 id bigserial PRIMARY KEY, event jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS kaspi_web_config (
 singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK(singleton),
 audience TEXT NOT NULL CHECK(audience IN ('off','pilot','web')),
 pilot_id UUID, organization TEXT, changed_by UUID, changed_at timestamptz DEFAULT now()
);

ALTER TABLE admin_push_campaigns ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ;
ALTER TABLE admin_push_campaigns ADD COLUMN IF NOT EXISTS released_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_admin_push_due ON admin_push_campaigns(scheduled_at)
 WHERE scheduled_at IS NOT NULL AND released_at IS NULL;
CREATE TABLE IF NOT EXISTS admin_push_schedule_users (
 campaign_id UUID REFERENCES admin_push_campaigns(id) ON DELETE CASCADE,
 user_id UUID REFERENCES app_users(id) ON DELETE CASCADE,
 PRIMARY KEY(campaign_id,user_id)
);

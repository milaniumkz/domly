-- Synthetic rows only. The real startup marker script includes these fixture inputs.
CREATE TABLE IF NOT EXISTS service_orders(id int PRIMARY KEY);
CREATE TABLE IF NOT EXISTS translations(id int PRIMARY KEY);
CREATE TABLE IF NOT EXISTS app_users(id int PRIMARY KEY);
CREATE TABLE IF NOT EXISTS synthetic_apply_count(id bigserial);
CREATE TABLE IF NOT EXISTS tech_events(action text NOT NULL, result text NOT NULL, started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz);
ALTER TABLE translations ADD COLUMN IF NOT EXISTS fixture text;
INSERT INTO synthetic_apply_count DEFAULT VALUES;

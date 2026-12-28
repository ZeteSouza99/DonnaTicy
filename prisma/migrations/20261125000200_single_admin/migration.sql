BEGIN;
ALTER TABLE users ADD COLUMN primary_admin BOOLEAN;
ALTER TABLE users ADD CONSTRAINT users_primary_admin_role
  CHECK (primary_admin IS NULL OR (primary_admin IS TRUE AND role = 'SUPER_ADMIN'));
CREATE UNIQUE INDEX users_primary_admin_key ON users(primary_admin);

-- Preserve a conta existente quando há uma única escolha. Instalações ambíguas
-- aguardam seleção explícita por SEED_ADMIN_EMAIL no provisionamento local.
WITH candidate AS (
  SELECT min(id) AS id FROM users
  WHERE role = 'SUPER_ADMIN' AND is_active AND deleted_at IS NULL
  HAVING count(*) = 1
)
UPDATE users SET primary_admin = TRUE FROM candidate WHERE users.id = candidate.id;
COMMIT;

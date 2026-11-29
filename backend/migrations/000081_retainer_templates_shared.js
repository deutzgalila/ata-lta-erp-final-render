/**
 * Migration 000081: Shared retainer templates
 *
 * Adds an is_shared scope flag to retainer_templates. Legacy templates that are
 * not bound to a client are promoted to shared so they keep appearing in every
 * entity workspace; client-bound templates stay scoped to their entity.
 *
 * @type {import('node-pg-migrate').Migration}
 */
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE retainer_templates
      ADD COLUMN IF NOT EXISTS is_shared boolean NOT NULL DEFAULT FALSE;

    UPDATE retainer_templates
      SET is_shared = TRUE
      WHERE client_id IS NULL;

    CREATE INDEX IF NOT EXISTS idx_retainer_templates_is_shared_template_type
      ON retainer_templates (is_shared, template_type)
      WHERE deleted_at IS NULL;
  `);
};

/** @type {import('node-pg-migrate').Migration} */
exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS idx_retainer_templates_is_shared_template_type;

    ALTER TABLE retainer_templates
      DROP COLUMN IF EXISTS is_shared;
  `);
};

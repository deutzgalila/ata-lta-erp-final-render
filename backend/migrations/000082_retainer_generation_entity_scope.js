/**
 * Migration 000082: Per-entity retainer generation scope
 *
 * Keys retainer_template_generations period uniqueness per entity so a shared
 * template can be generated for the same period in more than one entity.
 *
 * entity_id is deliberately nullable: if the API is rolled back, the previous
 * code path can still insert generation rows without it. A follow-up migration
 * will backfill the remaining rows and enforce NOT NULL after rollout.
 *
 * @type {import('node-pg-migrate').Migration}
 */
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE retainer_template_generations
      ADD COLUMN IF NOT EXISTS entity_id uuid REFERENCES entities(id);

    UPDATE retainer_template_generations
      SET entity_id = wr.entity_id
      FROM work_requests wr
      WHERE retainer_template_generations.work_request_id = wr.id
        AND retainer_template_generations.entity_id IS NULL;

    ALTER TABLE retainer_template_generations
      DROP CONSTRAINT IF EXISTS uq_retainer_template_generations_period;

    CREATE UNIQUE INDEX IF NOT EXISTS uq_retainer_template_generations_template_period_entity
      ON retainer_template_generations (template_id, period_label, entity_id);
  `);
};

/**
 * Manual rollback only. Restoring the old (template_id, period_label) constraint
 * fails if the same period was already generated for more than one entity while
 * this migration was applied; resolve those duplicates before running down.
 *
 * @type {import('node-pg-migrate').Migration}
 */
exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS uq_retainer_template_generations_template_period_entity;

    ALTER TABLE retainer_template_generations
      ADD CONSTRAINT uq_retainer_template_generations_period UNIQUE (template_id, period_label);

    ALTER TABLE retainer_template_generations
      DROP COLUMN IF EXISTS entity_id;
  `);
};

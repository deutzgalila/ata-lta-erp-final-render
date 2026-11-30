/**
 * Unit tests for Task 6 migrations:
 * - 000081 retainer_templates.is_shared
 * - 000082 retainer_template_generations.entity_id (per-entity period scope)
 *
 * These tests capture the SQL handed to node-pg-migrate and never touch a
 * live database.
 */

const sharedMigration = require('../../../migrations/000081_retainer_templates_shared');
const generationScopeMigration = require('../../../migrations/000082_retainer_generation_entity_scope');

const normalize = (sql) => sql.replace(/\s+/g, ' ').trim();

const captureSql = (migration, direction) => {
  const statements = [];
  migration[direction]({ sql: (statement) => statements.push(statement) });
  return normalize(statements.join('\n'));
};

describe('Migration 000081: Shared retainer templates', () => {
  describe('up migration', () => {
    const sql = captureSql(sharedMigration, 'up');

    it('adds is_shared as a non-null boolean defaulting to FALSE', () => {
      expect(sql).toContain(
        'ALTER TABLE retainer_templates ADD COLUMN IF NOT EXISTS is_shared boolean NOT NULL DEFAULT FALSE'
      );
    });

    it('backfills shared only for templates without a client', () => {
      expect(sql).toContain(
        'UPDATE retainer_templates SET is_shared = TRUE WHERE client_id IS NULL'
      );
      expect(sql).not.toContain('client_id IS NOT NULL');
    });

    it('creates the partial shared/template_type index', () => {
      expect(sql).toContain(
        'CREATE INDEX IF NOT EXISTS idx_retainer_templates_is_shared_template_type ON retainer_templates (is_shared, template_type) WHERE deleted_at IS NULL'
      );
    });
  });

  describe('down migration', () => {
    const sql = captureSql(sharedMigration, 'down');

    it('drops the index and the column it added', () => {
      expect(sql).toContain('DROP INDEX IF EXISTS idx_retainer_templates_is_shared_template_type');
      expect(sql).toContain('ALTER TABLE retainer_templates DROP COLUMN IF EXISTS is_shared');
    });

    it('does not touch unrelated template columns', () => {
      expect(sql).not.toContain('client_id');
      expect(sql).not.toContain('DROP COLUMN IF EXISTS template_type');
    });
  });
});

describe('Migration 000082: Per-entity retainer generation scope', () => {
  describe('up migration', () => {
    const sql = captureSql(generationScopeMigration, 'up');

    it('adds a nullable entity_id referencing entities', () => {
      expect(sql).toContain(
        'ALTER TABLE retainer_template_generations ADD COLUMN IF NOT EXISTS entity_id uuid REFERENCES entities(id)'
      );
      expect(sql).not.toContain('entity_id uuid NOT NULL');
      expect(sql).not.toContain('ALTER COLUMN entity_id SET NOT NULL');
    });

    it('backfills entity_id from the generated work request', () => {
      expect(sql).toContain(
        'UPDATE retainer_template_generations SET entity_id = wr.entity_id FROM work_requests wr WHERE retainer_template_generations.work_request_id = wr.id'
      );
      expect(sql).toContain('retainer_template_generations.entity_id IS NULL');
    });

    it('drops the old template/period uniqueness constraint', () => {
      expect(sql).toContain(
        'ALTER TABLE retainer_template_generations DROP CONSTRAINT IF EXISTS uq_retainer_template_generations_period'
      );
    });

    it('creates the per-entity unique index on template, period, entity', () => {
      expect(sql).toContain(
        'CREATE UNIQUE INDEX IF NOT EXISTS uq_retainer_template_generations_template_period_entity ON retainer_template_generations (template_id, period_label, entity_id)'
      );
    });
  });

  describe('down migration', () => {
    const sql = captureSql(generationScopeMigration, 'down');

    it('drops the per-entity unique index', () => {
      expect(sql).toContain(
        'DROP INDEX IF EXISTS uq_retainer_template_generations_template_period_entity'
      );
    });

    it('restores the old template/period uniqueness constraint', () => {
      expect(sql).toContain(
        'ALTER TABLE retainer_template_generations ADD CONSTRAINT uq_retainer_template_generations_period UNIQUE (template_id, period_label)'
      );
    });

    it('drops the entity_id column', () => {
      expect(sql).toContain(
        'ALTER TABLE retainer_template_generations DROP COLUMN IF EXISTS entity_id'
      );
    });
  });
});

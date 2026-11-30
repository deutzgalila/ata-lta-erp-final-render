/**
 * All-entity entitlement helper unit tests.
 * Proves `isUserEntitledToAllEntities` requires entitlement to every entity code.
 *
 * `entities.id` is a uuid column in production, so the helper must resolve each
 * entity by UUID id, never by code. The `installUuidEntityIdGuard` helper below
 * emulates PostgREST's uuid type cast (error 22P02) so a code passed into the
 * id lookup fails the way it does against the real schema.
 */

jest.mock('../../../src/services/supabaseClient', () => {
  const { supabaseAdmin } = require('../../fixtures/supabaseMock');
  return { supabaseAdmin };
});

const { isUserEntitledToAllEntities } = require('../../../src/lib/userScope');
const {
  supabaseAdmin,
  resetMock,
  seedDefaults,
  mockTables,
} = require('../../fixtures/supabaseMock');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const UUID_ATA = '00000000-0000-4000-8000-000000000001';
const UUID_LTA = '00000000-0000-4000-8000-000000000002';

/** Seed entities with production-shaped uuid ids instead of the fixture's `ent-ata` style ids. */
const seedUuidEntities = () => {
  mockTables.entities.clear();
  mockTables.entities.set(UUID_ATA, { id: UUID_ATA, code: 'ATA', name: 'ATA Accounting Firm' });
  mockTables.entities.set(UUID_LTA, { id: UUID_LTA, code: 'LTA', name: 'LTA Accounting Firm' });
};

/**
 * Wrap `supabaseAdmin.from('entities')` so that an id filter carrying a
 * non-UUID value resolves with PostgREST's uuid cast error (22P02), exactly as
 * production would. Records every id value the helper queries with.
 */
const installUuidEntityIdGuard = () => {
  const originalFrom = supabaseAdmin.from;
  const idLookups = [];
  const castViolations = [];

  supabaseAdmin.from = (table) => {
    const builder = originalFrom(table);
    if (table !== 'entities') return builder;

    const realEq = builder.eq;
    const realMaybeSingle = builder.maybeSingle;
    let invalidId = null;

    builder.eq = (column, value) => {
      if (column === 'id') {
        idLookups.push(value);
        if (typeof value !== 'string' || !UUID_REGEX.test(value)) {
          invalidId = value;
        }
      }
      return realEq(column, value);
    };

    builder.maybeSingle = () => {
      if (invalidId !== null) {
        castViolations.push(invalidId);
        return Promise.resolve({
          data: null,
          error: {
            code: '22P02',
            message: `invalid input syntax for type uuid: "${invalidId}"`,
          },
        });
      }
      return realMaybeSingle();
    };

    return builder;
  };

  return {
    idLookups,
    castViolations,
    restore: () => {
      supabaseAdmin.from = originalFrom;
    },
  };
};

describe('isUserEntitledToAllEntities', () => {
  beforeEach(() => {
    resetMock();
    seedDefaults();
  });

  it('returns true when the user has the ALL entity scope', async () => {
    const user = { id: 'user-1', role: 'Manager', entities: ['ALL'] };
    await expect(isUserEntitledToAllEntities(user)).resolves.toBe(true);
  });

  it('returns true for an Admin with an empty entity list', async () => {
    const user = { id: 'user-1', role: 'Admin', entities: [] };
    await expect(isUserEntitledToAllEntities(user)).resolves.toBe(true);
  });

  it('returns false when the user is missing an entity', async () => {
    const user = { id: 'user-1', role: 'Manager', entities: ['ATA'] };
    await expect(isUserEntitledToAllEntities(user)).resolves.toBe(false);
  });

  it('returns true when the user is entitled to every entity', async () => {
    const user = { id: 'user-1', role: 'Manager', entities: ['ATA', 'LTA'] };
    await expect(isUserEntitledToAllEntities(user)).resolves.toBe(true);
  });

  // Regression: with production-shaped uuid ids, the helper must resolve
  // entities by id (never by code) or PostgREST rejects the uuid cast.
  it('returns true for a fully entitled user when entities carry uuid ids', async () => {
    seedUuidEntities();
    const guard = installUuidEntityIdGuard();
    try {
      const user = { id: 'user-1', role: 'Manager', entities: ['ATA', 'LTA'] };
      await expect(isUserEntitledToAllEntities(user)).resolves.toBe(true);
      expect(guard.castViolations).toEqual([]);
    } finally {
      guard.restore();
    }
  });

  it('resolves every uuid entity by id rather than by code', async () => {
    seedUuidEntities();
    const guard = installUuidEntityIdGuard();
    try {
      const user = { id: 'user-1', role: 'Manager', entities: ['ATA', 'LTA'] };
      await isUserEntitledToAllEntities(user);
      // A code-first implementation never reaches the id lookup at all.
      expect(guard.idLookups.length).toBeGreaterThan(0);
      guard.idLookups.forEach((value) => expect(value).toMatch(UUID_REGEX));
    } finally {
      guard.restore();
    }
  });

  it('returns false (not a 500) for a user missing one uuid entity', async () => {
    seedUuidEntities();
    const guard = installUuidEntityIdGuard();
    try {
      const user = { id: 'user-1', role: 'Manager', entities: ['ATA'] };
      await expect(isUserEntitledToAllEntities(user)).resolves.toBe(false);
      expect(guard.castViolations).toEqual([]);
    } finally {
      guard.restore();
    }
  });

  it('returns false (not a 500) for a non-Admin with no entities', async () => {
    seedUuidEntities();
    const guard = installUuidEntityIdGuard();
    try {
      const user = { id: 'user-1', role: 'Manager', entities: [] };
      await expect(isUserEntitledToAllEntities(user)).resolves.toBe(false);
      expect(guard.castViolations).toEqual([]);
    } finally {
      guard.restore();
    }
  });
});

/**
 * All-entity entitlement helper unit tests.
 * Proves `isUserEntitledToAllEntities` requires entitlement to every entity code.
 */

jest.mock('../../../src/services/supabaseClient', () => {
  const { supabaseAdmin } = require('../../fixtures/supabaseMock');
  return { supabaseAdmin };
});

const { isUserEntitledToAllEntities } = require('../../../src/lib/userScope');
const { resetMock, seedDefaults } = require('../../fixtures/supabaseMock');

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
});

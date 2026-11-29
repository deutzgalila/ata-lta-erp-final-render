/**
 * Related-client summaries on /v1/clients list and detail responses.
 *
 * The affiliate picker resolves related clients server-side, so every
 * `relatedCompanies[]` entry carries an entitlement-filtered summary of the
 * related client (`relatedClient`). Unentitled related clients yield `null`
 * and the UI falls back to the UUID label.
 */

jest.mock('../../src/services/supabaseClient', () => {
  const { supabaseAdmin } = require('../fixtures/supabaseMock');
  return { supabaseAdmin };
});

const { randomUUID } = require('crypto');
const request = require('supertest');
const { app } = require('../helpers/testServer');
const { registerUser, seedDefaults, resetMock, mockTables } = require('../fixtures/supabaseMock');

const ltaSummary = (id) => ({
  id,
  name: 'LTA Affiliate Client',
  clientNumber: 'CLI-LTA-0002',
  entity: 'LTA',
  status: 'Active',
});

describe('Related client summaries', () => {
  let ataClientId;
  let ltaClientId;
  let relatedRowId;

  beforeEach(() => {
    resetMock();
    seedDefaults();

    ataClientId = randomUUID();
    ltaClientId = randomUUID();

    mockTables.clients.set(ataClientId, {
      id: ataClientId,
      name: 'ATA Parent Client',
      client_number: 'CLI-ATA-0001',
      tin: '123-456-789-00001',
      entity_id: 'ent-ata',
      status: 'Active',
      retainer: false,
      deleted_at: null,
      version: 1,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    });

    mockTables.clients.set(ltaClientId, {
      id: ltaClientId,
      name: 'LTA Affiliate Client',
      client_number: 'CLI-LTA-0002',
      tin: '123-456-789-00002',
      entity_id: 'ent-lta',
      status: 'Active',
      retainer: false,
      deleted_at: null,
      version: 1,
      created_at: '2026-01-02T00:00:00.000Z',
      updated_at: '2026-01-02T00:00:00.000Z',
    });

    relatedRowId = randomUUID();
    mockTables.client_related_companies.set(relatedRowId, {
      id: relatedRowId,
      client_id: ataClientId,
      related_client_id: ltaClientId,
      relationship: 'Affiliate',
    });
  });

  it('exposes the related client summary on list and detail for an entitled user', async () => {
    const token = registerUser({
      id: randomUUID(),
      email: 'entitled@ata-lta.ph',
      name: 'Entitled User',
      role: 'Admin',
      entities: ['ATA', 'LTA'],
    });

    const listRes = await request(app)
      .get('/v1/clients?limit=all')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Active-Entity', 'ATA')
      .expect(200);

    expect(listRes.body.data).toHaveLength(1);
    expect(listRes.body.data[0].relatedCompanies).toEqual([
      {
        id: relatedRowId,
        relatedClientId: ltaClientId,
        relationship: 'Affiliate',
        relatedClient: ltaSummary(ltaClientId),
      },
    ]);

    const detailRes = await request(app)
      .get(`/v1/clients/${ataClientId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Active-Entity', 'ATA')
      .expect(200);

    expect(detailRes.body.data.relatedCompanies[0].relatedClient).toEqual(
      ltaSummary(ltaClientId)
    );
  });

  it('returns relatedClient null for a related client outside the user entities', async () => {
    const token = registerUser({
      id: randomUUID(),
      email: 'ata-only@ata-lta.ph',
      name: 'ATA Only User',
      role: 'Admin',
      entities: ['ATA'],
    });

    const listRes = await request(app)
      .get('/v1/clients?limit=all')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Active-Entity', 'ATA')
      .expect(200);

    expect(listRes.body.data).toHaveLength(1);
    expect(listRes.body.data[0].relatedCompanies[0].relatedClient).toBeNull();

    const detailRes = await request(app)
      .get(`/v1/clients/${ataClientId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Active-Entity', 'ATA')
      .expect(200);

    expect(detailRes.body.data.relatedCompanies[0].relatedClient).toBeNull();
  });
});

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
const {
  registerUser,
  seedDefaults,
  resetMock,
  mockTables,
  supabaseAdmin,
} = require('../fixtures/supabaseMock');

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

  it('projects only summary columns for the related clients batch lookup and fails closed on query errors', async () => {
    const token = registerUser({
      id: randomUUID(),
      email: 'entitled-proj@ata-lta.ph',
      name: 'Entitled Projection User',
      role: 'Admin',
      entities: ['ATA', 'LTA'],
    });

    const clientQueries = [];
    const originalFrom = supabaseAdmin.from.bind(supabaseAdmin);
    const spy = jest.spyOn(supabaseAdmin, 'from').mockImplementation((table) => {
      const builder = originalFrom(table);
      if (table === 'clients') {
        const record = { cols: null, inCol: null, inValues: null };
        clientQueries.push(record);
        const origSelect = builder.select.bind(builder);
        builder.select = (cols, opts) => {
          record.cols = cols;
          return origSelect(cols, opts);
        };
        const origIn = builder.in.bind(builder);
        builder.in = (col, values) => {
          record.inCol = col;
          record.inValues = values;
          return origIn(col, values);
        };
      }
      return builder;
    });

    try {
      await request(app)
        .get(`/v1/clients/${ataClientId}`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Active-Entity', 'ATA')
        .expect(200);
    } finally {
      spy.mockRestore();
    }

    // Assert the related-client batch lookup specifically (not any other clients query)
    const relatedLookupQueries = clientQueries.filter(
      (q) => q.inCol === 'id' && Array.isArray(q.inValues) && q.inValues.includes(ltaClientId)
    );
    expect(relatedLookupQueries).toHaveLength(1);
    expect(relatedLookupQueries[0].cols).toBe('id, name, client_number, entity_id, status');

    // Simulate a database failure on the related clients batch lookup
    let clientsQueryCount = 0;
    const errSpy = jest.spyOn(supabaseAdmin, 'from').mockImplementation((table) => {
      if (table === 'clients') {
        clientsQueryCount += 1;
        if (clientsQueryCount === 2) {
          return {
            select: () => ({
              in: () => Promise.resolve({ data: null, error: { message: 'db timeout' } }),
            }),
          };
        }
      }
      return originalFrom(table);
    });

    try {
      const res = await request(app)
        .get(`/v1/clients/${ataClientId}`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Active-Entity', 'ATA');

      expect(res.status).toBe(500);
    } finally {
      errSpy.mockRestore();
    }
  });

  it('fails closed with 500 when client_contact_details or client_related_companies query errors', async () => {
    const token = registerUser({
      id: randomUUID(),
      email: 'related-errors@ata-lta.ph',
      name: 'Related Errors User',
      role: 'Admin',
      entities: ['ATA', 'LTA'],
    });
    const originalFrom = supabaseAdmin.from.bind(supabaseAdmin);

    for (const failingTable of ['client_contact_details', 'client_related_companies']) {
      const errSpy = jest.spyOn(supabaseAdmin, 'from').mockImplementation((table) => {
        if (table === failingTable) {
          return {
            select: () => ({
              in: () => Promise.resolve({ data: null, error: { message: `${failingTable} failed` } }),
            }),
          };
        }
        return originalFrom(table);
      });

      try {
        const res = await request(app)
          .get(`/v1/clients/${ataClientId}`)
          .set('Authorization', `Bearer ${token}`)
          .set('X-Active-Entity', 'ATA');

        expect(res.status).toBe(500);
      } finally {
        errSpy.mockRestore();
      }
    }
  });
});

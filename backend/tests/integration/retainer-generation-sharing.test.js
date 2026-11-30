/**
 * Integration tests: generation target entity and per-entity period uniqueness.
 *
 * A shared retainer template (is_shared = true) is visible in every workspace
 * and its own `entity_id` is only provenance. Generation must derive the target
 * entity from the request (explicit `entity` or the effective client) and key
 * the period uniqueness guard per entity, so the same period can be generated
 * once for ATA and once for LTA.
 *
 * Covered:
 *  (a) shared template + ATA client in ALL scope -> WR under ent-ata
 *  (b) shared template + no client + no entity    -> 400 TARGET_ENTITY_REQUIRED
 *  (c) shared template + no client + entity LTA   -> WR under ent-lta
 *  (d) same period for ATA then LTA               -> both 201
 *  (e) same period twice for ATA                  -> 409
 *  (f) scoped template                            -> unchanged (template entity)
 */

jest.mock('../../src/services/supabaseClient', () => {
  const { supabaseAdmin } = require('../fixtures/supabaseMock');
  return { supabaseAdmin };
});

const request = require('supertest');
const { app } = require('../helpers/testServer');
const {
  registerUser,
  seedDefaults,
  resetMock,
  mockTables,
  supabaseAdmin,
} = require('../fixtures/supabaseMock');

describe('Retainer generation: target entity and per-entity periods', () => {
  const MANAGER_ID = '22222222-2222-4222-8222-222222222222';
  const WORKER_ID = '55555555-5555-4555-8555-555555555555';
  const SHARED_TEMPLATE_ID = 'tpl-shared-generation';

  let managerToken;
  let ataClient;

  const sharedTemplate = (overrides = {}) => ({
    id: SHARED_TEMPLATE_ID,
    // Provenance only: generation must not inherit this entity.
    entity_id: 'ent-lta',
    is_shared: true,
    name: 'Shared Annual Compliance',
    client_id: null,
    priority: 'Normal',
    recurrence: 'none',
    assigned_to: MANAGER_ID,
    tasks: [{ local_id: 't_step', title: 'Prepare Filing', phase: 'pre_processing' }],
    ...overrides,
  });

  const generate = (body = {}) =>
    request(app)
      .post(`/v1/operations/templates/${SHARED_TEMPLATE_ID}/generate`)
      .set('Authorization', `Bearer ${managerToken}`)
      // No X-Active-Entity header -> ALL scope for a two-entity manager.
      .send(body);

  beforeEach(() => {
    resetMock();
    seedDefaults();

    managerToken = registerUser({
      id: MANAGER_ID,
      email: 'manager@ata-lta.ph',
      name: 'Operations Manager',
      role: 'Manager',
      departments: ['Management'],
      entities: ['ATA', 'LTA'],
    });

    registerUser({
      id: WORKER_ID,
      email: 'worker@ata-lta.ph',
      name: 'Juan Staff',
      role: 'Operations',
      departments: ['Operations'],
      entities: ['ATA', 'LTA'],
    });

    ataClient = {
      id: '11111111-2222-3333-4444-555555555555',
      entity_id: 'ent-ata',
      name: 'ATA Client Corp',
      status: 'Active',
    };
    mockTables.clients.set(ataClient.id, ataClient);
  });

  it('(a) derives the work request entity from an ATA client on a shared template', async () => {
    mockTables.retainer_templates.set(SHARED_TEMPLATE_ID, sharedTemplate());

    const res = await generate({
      overrides: { dueDate: '2026-12-31', clientId: ataClient.id },
    });

    expect(res.status).toBe(201);
    const wr = mockTables.work_requests.get(res.body.data.id);
    expect(wr.entity_id).toBe('ent-ata');
    expect(res.body.data.entity).toBe('ATA');

    const generation = mockTables.retainer_template_generations.get(
      res.body.data.generation.id
    );
    expect(generation.entity_id).toBe('ent-ata');
  });

  it('(b) rejects a client-less shared template with no explicit entity', async () => {
    mockTables.retainer_templates.set(SHARED_TEMPLATE_ID, sharedTemplate());

    const res = await generate({ overrides: { dueDate: '2026-12-31' } });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('TARGET_ENTITY_REQUIRED');
    expect(mockTables.work_requests.size).toBe(0);
    expect(mockTables.retainer_template_generations.size).toBe(0);
  });

  it('(c) uses an explicit entity for a client-less shared template', async () => {
    mockTables.retainer_templates.set(SHARED_TEMPLATE_ID, sharedTemplate());

    const res = await generate({
      entity: 'LTA',
      overrides: { dueDate: '2026-12-31' },
    });

    expect(res.status).toBe(201);
    expect(mockTables.work_requests.get(res.body.data.id).entity_id).toBe('ent-lta');
    expect(res.body.data.entity).toBe('LTA');
  });

  it('(d) allows the same period in different entities for a shared template', async () => {
    mockTables.retainer_templates.set(
      SHARED_TEMPLATE_ID,
      sharedTemplate({ recurrence: 'annual' })
    );

    const ataRes = await generate({
      entity: 'ATA',
      period_label: 'FY-2026',
      overrides: { dueDate: '2026-12-31' },
    });
    expect(ataRes.status).toBe(201);

    const ltaRes = await generate({
      entity: 'LTA',
      period_label: 'FY-2026',
      overrides: { dueDate: '2026-12-31' },
    });
    expect(ltaRes.status).toBe(201);
    expect(ltaRes.body.data.id).not.toBe(ataRes.body.data.id);

    const generations = Array.from(mockTables.retainer_template_generations.values());
    expect(generations).toHaveLength(2);
    expect(generations.map((g) => g.entity_id).sort()).toEqual(['ent-ata', 'ent-lta']);
    expect(generations.every((g) => g.period_label === 'FY-2026')).toBe(true);
  });

  it('(e) rejects the same period twice for the same entity', async () => {
    mockTables.retainer_templates.set(
      SHARED_TEMPLATE_ID,
      sharedTemplate({ recurrence: 'annual' })
    );

    const first = await generate({
      entity: 'ATA',
      period_label: 'FY-2026',
      overrides: { dueDate: '2026-12-31' },
    });
    expect(first.status).toBe(201);

    const second = await generate({
      entity: 'ATA',
      period_label: 'FY-2026',
      overrides: { dueDate: '2026-12-31' },
    });
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('PERIOD_ALREADY_GENERATED');

    expect(mockTables.retainer_template_generations.size).toBe(1);
    const workRequests = Array.from(mockTables.work_requests.values()).filter((wr) =>
      wr.title.includes('Shared Annual Compliance')
    );
    expect(workRequests).toHaveLength(1);
  });

  it('(f) keeps scoped template generation on the template entity', async () => {
    const scopedId = 'tpl-scoped-generation';
    mockTables.retainer_templates.set(scopedId, {
      id: scopedId,
      entity_id: 'ent-ata',
      is_shared: false,
      name: 'Scoped ATA Retainer',
      client_id: null,
      priority: 'Normal',
      recurrence: 'none',
      assigned_to: MANAGER_ID,
      tasks: [{ local_id: 't_step', title: 'Scoped Step', phase: 'pre_processing' }],
    });

    const res = await request(app)
      .post(`/v1/operations/templates/${scopedId}/generate`)
      .set('Authorization', `Bearer ${managerToken}`)
      .set('X-Active-Entity', 'ATA')
      .send({ overrides: { dueDate: '2026-12-31' } });

    expect(res.status).toBe(201);
    expect(mockTables.work_requests.get(res.body.data.id).entity_id).toBe('ent-ata');
    expect(res.body.data.entity).toBe('ATA');
  });

  it('(g) fails closed with 500 and creates no work request if the duplicate-period lookup errors', async () => {
    mockTables.retainer_templates.set(
      SHARED_TEMPLATE_ID,
      sharedTemplate({ recurrence: 'annual' })
    );

    const originalFrom = supabaseAdmin.from.bind(supabaseAdmin);
    let intercepted = false;
    const fromSpy = jest.spyOn(supabaseAdmin, 'from').mockImplementation((table) => {
      if (table === 'retainer_template_generations' && !intercepted) {
        intercepted = true;
        const builder = {
          select: () => builder,
          eq: () => builder,
          or: () => builder,
          limit: () => Promise.resolve({ data: null, error: { message: 'schema error' } }),
        };
        return builder;
      }
      return originalFrom(table);
    });

    try {
      const res = await generate({
        entity: 'ATA',
        period_label: 'FY-2026',
        overrides: { dueDate: '2026-12-31' },
      });

      expect(res.status).toBe(500);
      expect(mockTables.work_requests.size).toBe(0);
      expect(mockTables.retainer_template_generations.size).toBe(0);
    } finally {
      fromSpy.mockRestore();
    }
  });
});

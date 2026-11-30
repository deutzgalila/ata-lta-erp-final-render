/**
 * Task 8: Template list/create/update/delete sharing.
 *
 * Verifies the shared-scope contract for retainer/other templates:
 * (a) an ATA workspace lists shared templates plus ATA-scoped templates, but
 *     not LTA-scoped ones; ALL lists every template.
 * (b) a create without `isShared` stores and returns `is_shared: false`
 *     (scoped, preserving legacy behavior during the API-first rollout); an
 *     ATA-only manager can create without `isShared`.
 * (c) a PUT without `isShared` preserves the existing scope.
 * (d) an ATA-only manager cannot update or delete a shared template (403).
 * (e) a shared template can be deleted from a workspace other than its
 *     provenance entity.
 * (f) legacy scoped behavior (isolation, cross-entity client rejection,
 *     scoped creates) is unchanged.
 */

jest.mock('../../src/services/supabaseClient', () => {
  const { supabaseAdmin } = require('../fixtures/supabaseMock');
  return { supabaseAdmin };
});

const request = require('supertest');
const { app } = require('../helpers/testServer');
const { registerUser, seedDefaults, resetMock, mockTables } = require('../fixtures/supabaseMock');

describe('Template sharing scope', () => {
  const ADMIN_ID = '11111111-aaaa-4aaa-8aaa-111111111111';
  const BOTH_MANAGER_ID = '22222222-aaaa-4aaa-8aaa-222222222222';
  const ATA_MANAGER_ID = '33333333-aaaa-4aaa-8aaa-333333333333';

  let adminToken;
  let bothManagerToken;
  let ataOnlyManagerToken;
  let ataClient;
  let ltaClient;

  const seedTemplate = (overrides) => {
    const row = {
      template_type: 'retainer',
      deleted_at: null,
      ...overrides,
    };
    mockTables.retainer_templates.set(row.id, row);
    return row;
  };

  beforeEach(() => {
    resetMock();
    seedDefaults();

    adminToken = registerUser({
      id: ADMIN_ID,
      email: 'sharing-admin@ata-lta.ph',
      name: 'Sharing Admin',
      role: 'Admin',
      departments: ['Management'],
      entities: ['ATA', 'LTA'],
    });

    bothManagerToken = registerUser({
      id: BOTH_MANAGER_ID,
      email: 'sharing-manager@ata-lta.ph',
      name: 'Sharing Manager',
      role: 'Manager',
      departments: ['Management'],
      entities: ['ATA', 'LTA'],
    });

    ataOnlyManagerToken = registerUser({
      id: ATA_MANAGER_ID,
      email: 'sharing-ata-manager@ata-lta.ph',
      name: 'ATA Manager',
      role: 'Manager',
      departments: ['Management'],
      entities: ['ATA'],
    });

    ataClient = {
      id: '44444444-aaaa-4aaa-8aaa-444444444444',
      entity_id: 'ent-ata',
      name: 'ATA Client',
      tin: '111-222-333-00001',
      status: 'Active',
    };
    mockTables.clients.set(ataClient.id, ataClient);

    ltaClient = {
      id: '55555555-aaaa-4aaa-8aaa-555555555555',
      entity_id: 'ent-lta',
      name: 'LTA Client',
      tin: '111-222-333-00002',
      status: 'Active',
    };
    mockTables.clients.set(ltaClient.id, ltaClient);
  });

  describe('(a) list visibility', () => {
    beforeEach(() => {
      seedTemplate({
        id: 'tpl-shared-ata',
        entity_id: 'ent-ata',
        name: 'A Shared From ATA',
        is_shared: true,
        template_type: 'other',
      });
      seedTemplate({
        id: 'tpl-shared-lta',
        entity_id: 'ent-lta',
        name: 'B Shared From LTA',
        is_shared: true,
        template_type: 'other',
      });
      seedTemplate({
        id: 'tpl-scoped-ata',
        entity_id: 'ent-ata',
        name: 'C ATA Scoped',
        is_shared: false,
        template_type: 'other',
      });
      seedTemplate({
        id: 'tpl-scoped-lta',
        entity_id: 'ent-lta',
        name: 'D LTA Scoped',
        is_shared: false,
        template_type: 'other',
      });
    });

    it('lists shared templates plus the active entity templates only', async () => {
      const res = await request(app)
        .get('/v1/operations/templates')
        .set('Authorization', `Bearer ${bothManagerToken}`)
        .set('X-Active-Entity', 'ATA');

      expect(res.status).toBe(200);
      const ids = res.body.data.map((t) => t.id).sort();
      expect(ids).toEqual(['tpl-scoped-ata', 'tpl-shared-ata', 'tpl-shared-lta'].sort());

      const shared = res.body.data.find((t) => t.id === 'tpl-shared-lta');
      expect(shared.is_shared).toBe(true);
      expect(shared.isShared).toBe(true);

      const scoped = res.body.data.find((t) => t.id === 'tpl-scoped-ata');
      expect(scoped.is_shared).toBe(false);
      expect(scoped.isShared).toBe(false);
    });

    it('lists every template in ALL scope', async () => {
      const res = await request(app)
        .get('/v1/operations/templates')
        .set('Authorization', `Bearer ${bothManagerToken}`)
        .set('X-Active-Entity', 'ALL');

      expect(res.status).toBe(200);
      expect(res.body.data.map((t) => t.id).sort()).toEqual(
        ['tpl-scoped-ata', 'tpl-scoped-lta', 'tpl-shared-ata', 'tpl-shared-lta'].sort()
      );
    });
  });

  describe('(b) create defaults to scoped and honors an explicit shared flag', () => {
    it('stores and returns is_shared: false when isShared is omitted', async () => {
      const res = await request(app)
        .post('/v1/operations/templates')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Active-Entity', 'ATA')
        .send({
          name: 'Scoped By Default',
          templateType: 'other',
          tasks: [{ title: 'Scoped Step', phase: 'pre_processing' }],
        });

      expect(res.status).toBe(201);
      expect(res.body.data.is_shared).toBe(false);
      expect(res.body.data.isShared).toBe(false);

      const stored = mockTables.retainer_templates.get(res.body.data.id);
      expect(stored.is_shared).toBe(false);
      expect(stored.entity_id).toBe('ent-ata');
    });

    it('lets a single-entity manager create without isShared (rollout-window guard)', async () => {
      const res = await request(app)
        .post('/v1/operations/templates')
        .set('Authorization', `Bearer ${ataOnlyManagerToken}`)
        .set('X-Active-Entity', 'ATA')
        .send({
          name: 'ATA Scoped Legacy Create',
          templateType: 'other',
          tasks: [{ title: 'Legacy Step', phase: 'pre_processing' }],
        });

      expect(res.status).toBe(201);
      expect(res.body.data.is_shared).toBe(false);
      expect(res.body.data.isShared).toBe(false);
      expect(res.body.data.entity).toBe('ATA');

      const stored = mockTables.retainer_templates.get(res.body.data.id);
      expect(stored.entity_id).toBe('ent-ata');
      expect(stored.is_shared).toBe(false);
    });

    it('uses the selected client entity as provenance for a shared retainer', async () => {
      const res = await request(app)
        .post('/v1/operations/retainer-templates')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Active-Entity', 'LTA')
        .send({
          name: 'Shared Retainer With ATA Client',
          isShared: true,
          clientId: ataClient.id,
        });

      expect(res.status).toBe(201);
      expect(res.body.data.is_shared).toBe(true);
      expect(res.body.data.entity).toBe('ATA');

      const stored = mockTables.retainer_templates.get(res.body.data.id);
      expect(stored.entity_id).toBe('ent-ata');
      expect(stored.client_id).toBe(ataClient.id);
    });
  });

  describe('(c) update preserves the existing scope when isShared is omitted', () => {
    it('keeps a scoped template scoped', async () => {
      seedTemplate({
        id: 'tpl-scoped-update',
        entity_id: 'ent-ata',
        name: 'Scoped Template',
        is_shared: false,
        client_id: null,
      });

      const res = await request(app)
        .put('/v1/operations/templates/tpl-scoped-update')
        .set('Authorization', `Bearer ${bothManagerToken}`)
        .set('X-Active-Entity', 'ATA')
        .send({ name: 'Scoped Template Renamed' });

      expect(res.status).toBe(200);
      expect(res.body.data.name).toBe('Scoped Template Renamed');
      expect(res.body.data.is_shared).toBe(false);
      expect(res.body.data.isShared).toBe(false);
      expect(res.body.data.entity).toBe('ATA');

      const stored = mockTables.retainer_templates.get('tpl-scoped-update');
      expect(stored.is_shared).toBe(false);
      expect(stored.entity_id).toBe('ent-ata');
    });

    it('keeps a shared template shared and editable from another workspace', async () => {
      seedTemplate({
        id: 'tpl-shared-update',
        entity_id: 'ent-lta',
        name: 'Shared Template',
        is_shared: true,
      });

      const res = await request(app)
        .put('/v1/operations/templates/tpl-shared-update')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Active-Entity', 'ATA')
        .send({ name: 'Shared Template Renamed' });

      expect(res.status).toBe(200);
      expect(res.body.data.name).toBe('Shared Template Renamed');
      expect(res.body.data.is_shared).toBe(true);
      expect(res.body.data.isShared).toBe(true);
      expect(res.body.data.entity).toBe('LTA');

      const stored = mockTables.retainer_templates.get('tpl-shared-update');
      expect(stored.is_shared).toBe(true);
      expect(stored.entity_id).toBe('ent-lta');
    });
  });

  describe('(d) shared templates require entitlement to every entity', () => {
    beforeEach(() => {
      seedTemplate({
        id: 'tpl-shared-guarded',
        entity_id: 'ent-ata',
        name: 'Guarded Shared Template',
        is_shared: true,
      });
    });

    it('rejects an ATA-only manager updating a shared template with 403', async () => {
      const res = await request(app)
        .put('/v1/operations/templates/tpl-shared-guarded')
        .set('Authorization', `Bearer ${ataOnlyManagerToken}`)
        .set('X-Active-Entity', 'ATA')
        .send({ name: 'Tampered Shared Template' });

      expect(res.status).toBe(403);
      expect(res.body.title).toMatch(/forbidden/i);
      expect(mockTables.retainer_templates.get('tpl-shared-guarded').name).toBe(
        'Guarded Shared Template'
      );
    });

    it('rejects an ATA-only manager deleting a shared template with 403', async () => {
      const res = await request(app)
        .delete('/v1/operations/templates/tpl-shared-guarded')
        .set('Authorization', `Bearer ${ataOnlyManagerToken}`)
        .set('X-Active-Entity', 'ATA');

      expect(res.status).toBe(403);
      expect(res.body.title).toMatch(/forbidden/i);
      expect(mockTables.retainer_templates.get('tpl-shared-guarded').deleted_at).toBeFalsy();
    });
  });

  describe('(e) shared deletion from a different workspace', () => {
    it('deletes a shared template whose provenance is the other entity', async () => {
      seedTemplate({
        id: 'tpl-shared-delete',
        entity_id: 'ent-lta',
        name: 'Shared Delete Target',
        is_shared: true,
      });

      const res = await request(app)
        .delete('/v1/operations/templates/tpl-shared-delete')
        .set('Authorization', `Bearer ${bothManagerToken}`)
        .set('X-Active-Entity', 'ATA');

      expect(res.status).toBe(204);
      expect(mockTables.retainer_templates.get('tpl-shared-delete').deleted_at).toBeTruthy();
    });
  });

  describe('(f) legacy scoped behavior is unchanged', () => {
    it('keeps scoped templates isolated for update and delete', async () => {
      seedTemplate({
        id: 'tpl-lta-scoped-legacy',
        entity_id: 'ent-lta',
        name: 'LTA Scoped Legacy',
        is_shared: false,
      });

      const updateRes = await request(app)
        .put('/v1/operations/templates/tpl-lta-scoped-legacy')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Active-Entity', 'ATA')
        .send({ name: 'Claimed By ATA' });

      expect(updateRes.status).toBe(404);
      expect(mockTables.retainer_templates.get('tpl-lta-scoped-legacy').name).toBe(
        'LTA Scoped Legacy'
      );

      const deleteRes = await request(app)
        .delete('/v1/operations/templates/tpl-lta-scoped-legacy')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Active-Entity', 'ATA');

      expect(deleteRes.status).toBe(404);
      expect(mockTables.retainer_templates.get('tpl-lta-scoped-legacy').deleted_at).toBeFalsy();
    });

    it('still rejects a scoped template whose client belongs to another entity', async () => {
      const res = await request(app)
        .post('/v1/operations/templates')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Active-Entity', 'LTA')
        .send({
          name: 'Scoped LTA With ATA Client',
          isShared: false,
          entity: 'LTA',
          clientId: ataClient.id,
        });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('CLIENT_ENTITY_MISMATCH');
      expect(mockTables.retainer_templates.size).toBe(0);
    });

    it('still creates a scoped template inside its entity with is_shared: false', async () => {
      const res = await request(app)
        .post('/v1/operations/templates')
        .set('Authorization', `Bearer ${bothManagerToken}`)
        .set('X-Active-Entity', 'ATA')
        .send({
          name: 'Scoped ATA Template',
          isShared: false,
          entity: 'ATA',
          clientId: ataClient.id,
        });

      expect(res.status).toBe(201);
      expect(res.body.data.is_shared).toBe(false);
      expect(res.body.data.isShared).toBe(false);
      expect(res.body.data.entity).toBe('ATA');

      const stored = mockTables.retainer_templates.get(res.body.data.id);
      expect(stored.entity_id).toBe('ent-ata');
      expect(stored.is_shared).toBe(false);
    });
  });

  describe('(g) update authorizes the target scope', () => {
    it('forbids an ATA-only manager from promoting their scoped template to shared', async () => {
      seedTemplate({
        id: 'tpl-promote-forbidden',
        entity_id: 'ent-ata',
        name: 'ATA Scoped Promote',
        is_shared: false,
      });

      const res = await request(app)
        .put('/v1/operations/templates/tpl-promote-forbidden')
        .set('Authorization', `Bearer ${ataOnlyManagerToken}`)
        .set('X-Active-Entity', 'ATA')
        .send({ isShared: true });

      expect(res.status).toBe(403);
      expect(res.body.title).toMatch(/forbidden/i);

      const stored = mockTables.retainer_templates.get('tpl-promote-forbidden');
      expect(stored.is_shared).toBe(false);
      expect(stored.entity_id).toBe('ent-ata');
    });

    it('allows an all-entity manager to promote a scoped template to shared', async () => {
      seedTemplate({
        id: 'tpl-promote-allowed',
        entity_id: 'ent-ata',
        name: 'ATA Scoped Promote Allowed',
        is_shared: false,
      });

      const res = await request(app)
        .put('/v1/operations/templates/tpl-promote-allowed')
        .set('Authorization', `Bearer ${bothManagerToken}`)
        .set('X-Active-Entity', 'ATA')
        .send({ isShared: true });

      expect(res.status).toBe(200);
      expect(res.body.data.is_shared).toBe(true);
      expect(res.body.data.isShared).toBe(true);

      const stored = mockTables.retainer_templates.get('tpl-promote-allowed');
      expect(stored.is_shared).toBe(true);
      expect(stored.entity_id).toBe('ent-ata');
    });

    it('allows an all-entity manager to scope a shared template to an explicit entity', async () => {
      seedTemplate({
        id: 'tpl-demote-explicit',
        entity_id: 'ent-ata',
        name: 'Shared Demote',
        is_shared: true,
      });

      const res = await request(app)
        .put('/v1/operations/templates/tpl-demote-explicit')
        .set('Authorization', `Bearer ${bothManagerToken}`)
        .set('X-Active-Entity', 'LTA')
        .send({ isShared: false, entity: 'LTA' });

      expect(res.status).toBe(200);
      expect(res.body.data.is_shared).toBe(false);
      expect(res.body.data.isShared).toBe(false);
      expect(res.body.data.entity).toBe('LTA');

      const stored = mockTables.retainer_templates.get('tpl-demote-explicit');
      expect(stored.is_shared).toBe(false);
      expect(stored.entity_id).toBe('ent-lta');
    });

    it('rejects scoping a shared template without a target entity', async () => {
      seedTemplate({
        id: 'tpl-shared-no-entity',
        entity_id: null,
        name: 'Shared Without Provenance',
        is_shared: true,
      });

      const res = await request(app)
        .put('/v1/operations/templates/tpl-shared-no-entity')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Active-Entity', 'ATA')
        .send({ isShared: false });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('TEMPLATE_ENTITY_REQUIRED');

      const stored = mockTables.retainer_templates.get('tpl-shared-no-entity');
      expect(stored.is_shared).toBe(true);
      expect(stored.entity_id).toBeNull();
    });
  });

  describe('(g) ALL-entitled user under X-Active-Entity: ALL', () => {
    it('creates, updates, and deletes a clientless shared template when user.entities is ["ALL"]', async () => {
      const allOnlyAdminToken = registerUser({
        id: '77777777-aaaa-4aaa-8aaa-777777777777',
        email: 'all-scope-admin@ata-lta.ph',
        name: 'All Scope Admin',
        role: 'Admin',
        departments: ['Management'],
        entities: ['ALL'],
      });

      const createRes = await request(app)
        .post('/v1/operations/templates')
        .set('Authorization', `Bearer ${allOnlyAdminToken}`)
        .set('X-Active-Entity', 'ALL')
        .send({
          name: 'ALL Admin Shared Template',
          isShared: true,
          templateType: 'other',
          tasks: [{ title: 'Step 1', phase: 'pre_processing' }],
        });

      expect(createRes.status).toBe(201);
      expect(createRes.body.data.isShared).toBe(true);

      const templateId = createRes.body.data.id;
      const updateRes = await request(app)
        .put(`/v1/operations/templates/${templateId}`)
        .set('Authorization', `Bearer ${allOnlyAdminToken}`)
        .set('X-Active-Entity', 'ALL')
        .send({ name: 'ALL Admin Shared Template Updated' });

      expect(updateRes.status).toBe(200);
      expect(updateRes.body.data.name).toBe('ALL Admin Shared Template Updated');

      const deleteRes = await request(app)
        .delete(`/v1/operations/templates/${templateId}`)
        .set('Authorization', `Bearer ${allOnlyAdminToken}`)
        .set('X-Active-Entity', 'ALL');

      expect(deleteRes.status).toBe(204);
      expect(mockTables.retainer_templates.get(templateId).deleted_at).toBeTruthy();
    });
  });
});

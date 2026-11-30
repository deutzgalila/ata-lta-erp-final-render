/**
 * Regression suite covering:
 * 1. Billing work_requests enrichment without nonexistent work_order_number column
 *    (root cause of production GET /v1/invoices HTTP 500 for Admin and Accounting+Doc+Ops).
 * 2. Multi-department union permission aggregation (unify instead of subtract)
 *    across permissions, disbursements, time logs, and transmittals while keeping
 *    single-department Accounting-only and Documentation-only RBAC rules intact.
 * 3. Admin no-restrictions guarantees (case-insensitive Admin, requirePermission,
 *    entityScope/resolveEntity unrestricted Admin with entities: [], and preserving
 *    explicit entity-restricted Admin scoping).
 */

const {
  buildPermissionSet,
  hasPermission,
  isAdminUser,
  getEffectiveDepartments,
  hasDepartment,
  isAccountingOnlyUser,
  isDocumentationOnlyUser,
} = require('../../../src/lib/permissions');
const { requirePermission, requireAdmin } = require('../../../src/middleware/rbac');
const { entityScope } = require('../../../src/middleware/entityScope');

describe('Multi-department union permission helpers & Admin no-restrictions', () => {
  it('identifies Admin case-insensitively and grants full permissions', () => {
    expect(isAdminUser({ role: 'Admin' })).toBe(true);
    expect(isAdminUser({ role: 'admin' })).toBe(true);
    expect(isAdminUser({ role: ' ADMIN ' })).toBe(true);
    expect(isAdminUser({ role: 'Accounting' })).toBe(false);
    expect(isAdminUser(null)).toBe(false);

    const lowerAdminPerms = buildPermissionSet({ role: 'admin', departments: [] });
    expect(lowerAdminPerms.has('billing:view')).toBe(true);
    expect(lowerAdminPerms.has('users:manage')).toBe(true);
    expect(lowerAdminPerms.has('disbursement:approve')).toBe(true);
  });

  it('distinguishes single-department Accounting-only vs multi-department Accounting+Doc+Ops', () => {
    const acctOnly = { role: 'Accounting', departments: ['Accounting'] };
    const acctRoleOnly = { role: 'Accounting', departments: [] };
    const acctStaffOnly = { role: 'Staff', departments: ['accounting'] };
    const multiDept = {
      role: 'Accounting',
      departments: ['Accounting', 'Documentation', 'Operations'],
    };
    const acctDoc = { role: 'Accounting', departments: ['Accounting', 'Documentation'] };
    const adminWithAcct = { role: 'Admin', departments: ['Accounting'] };

    expect(isAccountingOnlyUser(acctOnly)).toBe(true);
    expect(isAccountingOnlyUser(acctRoleOnly)).toBe(true);
    expect(isAccountingOnlyUser(acctStaffOnly)).toBe(true);

    expect(isAccountingOnlyUser(multiDept)).toBe(false);
    expect(isAccountingOnlyUser(acctDoc)).toBe(false);
    expect(isAccountingOnlyUser(adminWithAcct)).toBe(false);

    expect(getEffectiveDepartments(multiDept)).toEqual([
      'Accounting',
      'Documentation',
      'Operations',
    ]);
    expect(hasDepartment(multiDept, 'Accounting')).toBe(true);
    expect(hasDepartment(multiDept, 'Documentation')).toBe(true);
    expect(hasDepartment(multiDept, 'Operations')).toBe(true);
  });

  it('distinguishes single-department Documentation-only vs multi-department Doc+Ops', () => {
    expect(isDocumentationOnlyUser({ role: 'Documentation', departments: [] })).toBe(true);
    expect(isDocumentationOnlyUser({ role: 'Staff', departments: ['documentation'] })).toBe(true);
    expect(
      isDocumentationOnlyUser({ role: 'Documentation', departments: ['Documentation', 'Operations'] })
    ).toBe(false);
    expect(
      isDocumentationOnlyUser({
        role: 'Accounting',
        departments: ['Accounting', 'Documentation', 'Operations'],
      })
    ).toBe(false);
    expect(isDocumentationOnlyUser({ role: 'Admin', departments: ['Documentation'] })).toBe(false);
  });

  it('unifies all department permissions for Accounting + Documentation + Operations without subtracting', () => {
    const unified = buildPermissionSet({
      role: 'Accounting',
      departments: ['Accounting', 'Documentation', 'Operations'],
    });
    const acctOnly = buildPermissionSet({ role: 'Accounting', departments: ['Accounting'] });
    const docOnly = buildPermissionSet({ role: 'Documentation', departments: ['Documentation'] });
    const opsOnly = buildPermissionSet({ role: 'Operations', departments: ['Operations'] });

    for (const p of [...acctOnly, ...docOnly, ...opsOnly]) {
      expect(unified.has(p)).toBe(true);
    }
    expect(hasPermission(unified, 'billing:edit')).toBe(true);
    expect(hasPermission(unified, 'billing:request')).toBe(true);
    expect(hasPermission(unified, 'transmittal:create')).toBe(true);
    expect(hasPermission(unified, 'disbursement:create')).toBe(true);
    expect(hasPermission(unified, 'dms:edit')).toBe(true);
    // Still does NOT leak Admin-only keys
    expect(hasPermission(unified, 'users:manage')).toBe(false);
    expect(hasPermission(unified, 'disbursement:approve')).toBe(false);
  });

  it('requirePermission and requireAdmin allow Admin unconditionally (case-insensitive)', async () => {
    const req = { user: { id: 'adm-1', role: 'admin', departments: [] } };
    const next = jest.fn();
    await requirePermission('some:future_permission')(req, {}, next);
    expect(next).toHaveBeenCalledWith();
    expect(req.userPermissions instanceof Set).toBe(true);

    const nextAdmin = jest.fn();
    requireAdmin(req, {}, nextAdmin);
    expect(nextAdmin).toHaveBeenCalledWith();
  });

  it('entityScope allows unrestricted Admin (entities: []) for ATA, LTA, ALL, and omitted header', async () => {
    for (const header of ['ATA', 'LTA', 'ALL', '']) {
      const req = {
        user: { id: 'adm-1', role: 'Admin', entities: [] },
        headers: header ? { 'x-active-entity': header } : {},
      };
      const next = jest.fn();
      await entityScope(req, {}, next);
      expect(next).toHaveBeenCalledWith();
      expect(req.activeEntity).toBe(header || 'ALL');
    }
  });

  it('entityScope preserves explicit restricted Admin scoping (entities: ["ATA"])', async () => {
    const req = {
      user: { id: 'adm-ata', role: 'Admin', entities: ['ATA'] },
      headers: { 'x-active-entity': 'LTA' },
    };
    const next = jest.fn();
    await entityScope(req, {}, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
  });

  it('resolveEntity falls back to ATA for unrestricted Admin when activeEntity is ALL', async () => {
    jest.resetModules();
    jest.doMock('../../../src/lib/entityResolver', () => ({
      resolveEntityId: jest.fn().mockResolvedValue('ent-ata-uuid'),
      resolveEntityCode: jest.fn().mockResolvedValue('ATA'),
    }));
    const { resolveEntity: freshResolveEntity } = require('../../../src/middleware/resolveEntity');
    const req = {
      activeEntity: 'ALL',
      user: { id: 'adm-1', role: 'Admin', entities: [] },
      body: {},
      params: {},
      path: '/v1/invoices',
      originalUrl: '/v1/invoices',
    };
    const next = jest.fn();
    await freshResolveEntity()(req, {}, next);
    expect(next).toHaveBeenCalledWith();
    expect(req.entityCode).toBe('ATA');
    expect(req.entityUUID).toBe('ent-ata-uuid');
    jest.dontMock('../../../src/lib/entityResolver');
  });
});

describe('Billing service work_requests query & enrichment regression', () => {
  const WR_ID = '2ac73d8c-35c9-4f16-acdc-2a789fa07f5e';
  const TASK_ID = '5dcadfcc-93c6-4b8e-a59f-002f96c1f807';
  const INV_ID = 'b2e38c05-1111-4111-8111-111111111111';
  const ENT_ATA = '6faeec1c-05e8-4a84-a33b-7f5b562c6dc0';
  const ADMIN_ID = 'e39dc99b-2222-4222-8222-222222222222';
  const MULTI_USER_ID = '0d526e7a-3333-4333-8333-333333333333';

  const makeMockSupabase = ({ failWorkRequests = false } = {}) => {
    const selectedColumns = [];
    const buildChain = (table, cols = '') => {
      const state = { table, cols };
      const resolveData = () => {
        if (table === 'invoices') {
          return {
            data: [
              {
                id: INV_ID,
                entity_id: ENT_ATA,
                invoice_number: 'ATA-SI-2026-0002',
                work_request_id: WR_ID,
                task_id: TASK_ID,
                linked_task_id: TASK_ID,
                status: 'Draft',
                archived: false,
                deleted_at: null,
                total: 10000,
                balance: 10000,
                clients: { name: 'Acme Corp', client_number: 'CL-001', tin: null, trade_name: null },
              },
            ],
            error: null,
          };
        }
        if (table === 'entities') {
          return { data: [{ id: ENT_ATA, code: 'ATA' }], error: null };
        }
        if (table === 'tasks') {
          return { data: [{ id: TASK_ID, work_request_id: WR_ID, deleted_at: null }], error: null };
        }
        if (table === 'task_assignees') {
          return { data: [{ task_id: TASK_ID }], error: null };
        }
        if (table === 'work_requests') {
          if (state.cols.includes('work_order_number')) {
            return {
              data: null,
              error: { code: '42703', message: 'column work_requests.work_order_number does not exist' },
            };
          }
          if (failWorkRequests) {
            return { data: null, error: { code: '500', message: 'simulated relation failure' } };
          }
          return {
            data: [
              {
                id: WR_ID,
                entity_id: ENT_ATA,
                title: 'Onboarding',
                work_request_number: 'WR-ATA-2026-0002',
                created_by: ADMIN_ID,
                assigned_to: ADMIN_ID,
                co_assignees: [MULTI_USER_ID],
                deleted_at: null,
                creation_approval_status: 'approved',
              },
            ],
            error: null,
          };
        }
        if (table === 'users') {
          return {
            data: [{ id: ADMIN_ID, name: 'Admin Creator', email: 'admin@ata-lta.ph' }],
            error: null,
          };
        }
        if (table === 'invoice_line_items' || table === 'invoice_payments' || table === 'disbursements') {
          return { data: [], error: null };
        }
        return { data: [], error: null };
      };

      const chain = {
        select: jest.fn((c) => {
          state.cols = String(c || '');
          selectedColumns.push({ table, cols: state.cols });
          return chain;
        }),
        eq: jest.fn(() => chain),
        neq: jest.fn(() => chain),
        not: jest.fn(() => chain),
        is: jest.fn(() => chain),
        in: jest.fn(() => chain),
        or: jest.fn(() => chain),
        order: jest.fn(() => chain),
        range: jest.fn(() => Promise.resolve(resolveData())),
        single: jest.fn(() => {
          const res = resolveData();
          return Promise.resolve({ data: Array.isArray(res.data) ? res.data[0] || null : res.data, error: res.error });
        }),
        maybeSingle: jest.fn(() => {
          const res = resolveData();
          return Promise.resolve({ data: Array.isArray(res.data) ? res.data[0] || null : res.data, error: res.error });
        }),
        then: (onFulfilled, onRejected) => Promise.resolve(resolveData()).then(onFulfilled, onRejected),
      };
      return chain;
    };

    return {
      selectedColumns,
      supabaseAdmin: { from: jest.fn((table) => buildChain(table)) },
    };
  };

  afterEach(() => {
    jest.resetModules();
  });

  it('listInvoices and getInvoiceById never select work_order_number and enrich WR data for Admin and Accounting+Doc+Ops', async () => {
    const { supabaseAdmin, selectedColumns } = makeMockSupabase();
    jest.resetModules();
    jest.doMock('../../../src/services/supabaseClient', () => ({ supabaseAdmin }));
    jest.doMock('../../../src/lib/entityResolver', () => ({
      resolveEntityCode: jest.fn().mockResolvedValue('ATA'),
      resolveEntityId: jest.fn().mockResolvedValue(ENT_ATA),
    }));

    const billingService = require('../../../src/modules/billing/service');

    const adminUser = { id: ADMIN_ID, role: 'Admin', entities: ['ATA', 'LTA'], departments: ['Management'] };
    const multiUser = {
      id: MULTI_USER_ID,
      role: 'Accounting',
      entities: ['ATA', 'LTA'],
      departments: ['Accounting', 'Documentation', 'Operations'],
    };

    const adminList = await billingService.listInvoices({ entityId: 'ALL', filters: { archived: false }, user: adminUser });
    expect(adminList.count).toBe(1);
    expect(adminList.data[0].work_request_number).toBe('WR-ATA-2026-0002');
    expect(adminList.data[0].work_request_title).toBe('Onboarding');
    expect(adminList.data[0].work_request.workOrderNumber).toBe('WR-ATA-2026-0002');
    expect(adminList.data[0].work_request_creator_name).toBe('Admin Creator');

    const multiList = await billingService.listInvoices({ entityId: 'ALL', filters: { archived: false }, user: multiUser });
    expect(multiList.count).toBe(1);
    expect(multiList.data[0].invoice_number).toBe('ATA-SI-2026-0002');

    const detail = await billingService.getInvoiceById({ entityId: 'ALL', id: INV_ID, user: multiUser });
    expect(detail.work_request_number).toBe('WR-ATA-2026-0002');
    expect(detail.work_request.title).toBe('Onboarding');

    const wrSelects = selectedColumns.filter((s) => s.table === 'work_requests');
    expect(wrSelects.length).toBeGreaterThan(0);
    for (const s of wrSelects) {
      expect(s.cols).not.toContain('work_order_number');
    }
  });

  it('listInvoices fails closed with 500 when relation enrichment hits a real DB error', async () => {
    const { supabaseAdmin } = makeMockSupabase({ failWorkRequests: true });
    jest.resetModules();
    jest.doMock('../../../src/services/supabaseClient', () => ({ supabaseAdmin }));
    jest.doMock('../../../src/lib/projectLinkage', () => ({
      filterValidProjectRecords: jest.fn(async (rows) => rows),
      validateRecordProjectLinkage: jest.fn(async () => true),
    }));

    const billingService = require('../../../src/modules/billing/service');
    const adminUser = { id: ADMIN_ID, role: 'Admin', entities: ['ATA', 'LTA'], departments: ['Management'] };

    await expect(
      billingService.listInvoices({ entityId: 'ALL', filters: {}, user: adminUser })
    ).rejects.toMatchObject({ statusCode: 500, detail: 'Unable to load invoice relations' });
  });
});

describe('Disbursements & Time Logs multi-department union behavior', () => {
  const WR_ID = '2ac73d8c-35c9-4f16-acdc-2a789fa07f5e';
  const TASK_ID = '5dcadfcc-93c6-4b8e-a59f-002f96c1f807';
  const DISB_ID = 'ca48d777-4444-4444-8444-444444444444';
  const ENT_ATA = '6faeec1c-05e8-4a84-a33b-7f5b562c6dc0';
  const CREATOR_ID = '23726312-5555-4555-8555-555555555555';
  const MULTI_USER_ID = '0d526e7a-3333-4333-8333-333333333333';
  const ACCT_ONLY_ID = 'a46b7b66-6666-4666-8666-666666666666';
  const ADMIN_ID = 'e39dc99b-2222-4222-8222-222222222222';

  afterEach(() => {
    jest.resetModules();
  });

  it('allows Accounting+Doc+Ops to view teammate Draft disbursements while preserving Accounting-only restriction and unrestricted Admin ALL-entity', async () => {
    const draftDisb = {
      id: DISB_ID,
      entity_id: ENT_ATA,
      disbursement_number: 'DISB-ATA-20261127-0001',
      status: 'Draft',
      archived: false,
      lifecycle_version: 2,
      review_ready: true,
      created_by: CREATOR_ID,
      requested_by: CREATOR_ID,
      employee_id: CREATOR_ID,
      linked_work_request_id: WR_ID,
      task_id: TASK_ID,
      deleted_at: null,
    };

    const makeChain = (table) => {
      const resolveData = () => {
        if (table === 'entities') return { data: [{ id: ENT_ATA, code: 'ATA' }], error: null };
        if (table === 'disbursements') return { data: [draftDisb], error: null };
        return { data: [], error: null };
      };
      const chain = {
        select: jest.fn(() => chain),
        eq: jest.fn(() => chain),
        is: jest.fn(() => chain),
        in: jest.fn(() => chain),
        or: jest.fn(() => chain),
        order: jest.fn(() => chain),
        range: jest.fn(() => Promise.resolve(resolveData())),
        maybeSingle: jest.fn(() => {
          const r = resolveData();
          return Promise.resolve({ data: r.data[0] || null, error: null });
        }),
        then: (res, rej) => Promise.resolve(resolveData()).then(res, rej),
      };
      return chain;
    };

    jest.resetModules();
    jest.doMock('../../../src/services/supabaseClient', () => ({
      supabaseAdmin: { from: jest.fn((t) => makeChain(t)) },
    }));
    jest.doMock('../../../src/lib/userScope', () => ({
      getUserConcernedWorkRequestIds: jest.fn(async () => [WR_ID]),
      fetchInPages: jest.fn(async () => [draftDisb]),
    }));
    jest.doMock('../../../src/lib/projectLinkage', () => ({
      filterValidProjectRecords: jest.fn(async (rows) => rows),
      validateRecordProjectLinkage: jest.fn(async () => true),
    }));
    jest.doMock('../../../src/lib/entityResolver', () => ({
      resolveEntityCode: jest.fn(async () => 'ATA'),
    }));

    const disbursementsService = require('../../../src/modules/disbursements/service');

    const multiUser = {
      id: MULTI_USER_ID,
      role: 'Accounting',
      entities: ['ATA', 'LTA'],
      departments: ['Accounting', 'Documentation', 'Operations'],
    };
    const acctOnlyUser = {
      id: ACCT_ONLY_ID,
      role: 'Accounting',
      entities: ['ATA', 'LTA'],
      departments: ['Accounting'],
    };
    const unrestrictedAdmin = {
      id: ADMIN_ID,
      role: 'Admin',
      entities: [],
      departments: [],
    };

    const multiRes = await disbursementsService.listDisbursements({
      entityId: 'ALL',
      filters: {},
      user: multiUser,
    });
    expect(multiRes.count).toBe(1);
    expect(multiRes.data[0].id).toBe(DISB_ID);

    const acctOnlyRes = await disbursementsService.listDisbursements({
      entityId: 'ALL',
      filters: {},
      user: acctOnlyUser,
    });
    expect(acctOnlyRes.count).toBe(0);

    const adminRes = await disbursementsService.listDisbursements({
      entityId: 'ALL',
      filters: {},
      user: unrestrictedAdmin,
    });
    expect(adminRes.count).toBe(1);
  });

  it('operationsRequests controller unifies Documentation+Operations billing requests while keeping Documentation-only blocked', async () => {
    jest.resetModules();
    const createRequestMock = jest.fn(async () => ({ id: 'req-1', type: 'billing', status: 'pending' }));
    jest.doMock('../../../src/modules/operationsRequests/service', () => ({
      createRequest: createRequestMock,
    }));
    const { operationsRequestsController } = require('../../../src/modules/operationsRequests/controller');

    const runCreate = async (user) => {
      const req = {
        user,
        userPermissions: buildPermissionSet(user),
        activeEntity: ENT_ATA,
        body: {
          type: 'billing',
          workRequestId: WR_ID,
          linkedTaskId: TASK_ID,
          amount: 5000,
        },
      };
      const res = {
        statusCode: null,
        body: null,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(payload) {
          this.body = payload;
          return this;
        },
      };
      const next = jest.fn();
      await operationsRequestsController.createRequest(req, res, next);
      return { res, next };
    };

    // Documentation-only -> 403
    const docOnly = await runCreate({ id: 'u-doc', role: 'Documentation', departments: ['Documentation'] });
    expect(docOnly.next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 403, detail: 'Documentation users cannot request invoice billing' })
    );

    // Documentation + Operations -> 201 (union!)
    const docOps = await runCreate({
      id: 'u-doc-ops',
      role: 'Operations',
      departments: ['Documentation', 'Operations'],
    });
    expect(docOps.next).not.toHaveBeenCalled();
    expect(docOps.res.statusCode).toBe(201);

    // Accounting + Documentation + Operations -> 201 (union!)
    const acctDocOps = await runCreate({
      id: 'u-multi',
      role: 'Accounting',
      departments: ['Accounting', 'Documentation', 'Operations'],
    });
    expect(acctDocOps.next).not.toHaveBeenCalled();
    expect(acctDocOps.res.statusCode).toBe(201);

    // Admin -> 201
    const adminRes = await runCreate({ id: 'u-adm', role: 'admin', departments: [] });
    expect(adminRes.next).not.toHaveBeenCalled();
    expect(adminRes.res.statusCode).toBe(201);
  });
});

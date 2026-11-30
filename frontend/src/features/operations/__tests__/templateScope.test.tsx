import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { RetainerTemplateModal } from '../components/RetainerTemplateModal';
import { OtherTemplateModal } from '../components/OtherTemplateModal';
import { useBlockingModalStore } from '../components/BlockingActionModal';
import { useSessionStore } from '@/lib/session';
import type { RetainerTemplate } from '../api/types';
import type { TeamMember } from '../api/useTeam';
import type { ClientSummary } from '../api/useClients';

function createHarness() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, staleTime: Infinity },
      mutations: { retry: false },
    },
  });

  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(
      QueryClientProvider,
      { client: queryClient },
      React.createElement(MemoryRouter, null, children)
    );

  return { queryClient, wrapper };
}

const mockClients: ClientSummary[] = [
  {
    id: 'client-ata-1',
    name: 'Acme Advisory Group',
    tin: '111-222-333-000',
    entity: 'ATA',
    status: 'Active',
  },
  {
    id: 'client-lta-1',
    name: 'BioHealth Pharma Corp',
    tin: '444-555-666-000',
    entity: 'LTA',
    status: 'Active',
  },
];

const mockTeam: TeamMember[] = [
  { id: 'u-admin-1', name: 'Alice Admin', email: 'alice@ata-lta.ph', role: 'Admin' },
  { id: 'u-mgr-1', name: 'Maria Santos', email: 'maria@ata-lta.ph', role: 'Manager', departments: ['Operations'] },
];

const sharedTemplate: RetainerTemplate = {
  id: 'tpl-shared-1',
  entity: 'ATA',
  entity_id: 'ent-ata',
  is_shared: true,
  isShared: true,
  name: 'Shared Retainer Blueprint',
  title: 'Shared Retainer Blueprint',
  description: 'Available to both entities',
  template_type: 'retainer',
  client_id: null,
  clientId: null,
  schedule: 'monthly',
  priority: 'Normal',
  pf_amount: 0,
  recurrence: 'none',
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
  tasks: [
    {
      local_id: 'task_1',
      title: 'Review Books of Accounts',
      phase: 'pre_processing',
      assignees: [],
    },
  ],
};

const sharedOtherTemplate: RetainerTemplate = {
  ...sharedTemplate,
  id: 'tpl-shared-other-1',
  name: 'Shared Other Blueprint',
  title: 'Shared Other Blueprint',
  template_type: 'other',
};

function setSession(entities: string[], activeEntity: string) {
  useSessionStore.getState().setSession({
    user: {
      id: 'u-mgr-1',
      email: 'maria@ata-lta.ph',
      name: 'Maria Santos',
      role: 'Manager',
      departments: ['Operations'],
      entities,
    },
    permissions: ['workflow:view', 'workflow:edit', 'retainers:use', 'retainers:edit'],
    activeEntity,
  });
}

function installFetchMock() {
  global.fetch = vi.fn().mockImplementation((url: string, opts?: RequestInit) => {
    const u = String(url);

    if (u.includes('/operations/templates')) {
      if (opts?.method === 'POST') {
        const body = JSON.parse(opts.body as string);
        return Promise.resolve({
          ok: true,
          status: 201,
          json: () => Promise.resolve({ data: { id: 'tpl-new-1', ...body } }),
        });
      }
      if (opts?.method === 'PUT') {
        const body = JSON.parse(opts.body as string);
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({ data: { ...sharedTemplate, ...body } }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ data: [] }),
      });
    }

    if (u.includes('/clients')) {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ data: mockClients }),
      });
    }

    if (u.includes('/users') || u.includes('/team')) {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ data: mockTeam }),
      });
    }

    return Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ data: [] }),
    });
  });
}

function findPostCall() {
  return vi
    .mocked(global.fetch)
    .mock.calls.find(
      ([url, opts]) =>
        String(url).includes('/operations/templates') && opts?.method === 'POST'
    );
}

function findPutCall() {
  return vi
    .mocked(global.fetch)
    .mock.calls.find(
      ([url, opts]) =>
        String(url).includes('/operations/templates') && opts?.method === 'PUT'
    );
}

describe('Template entity scope (Both / ATA / LTA)', () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    window.HTMLElement.prototype.hasPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    useBlockingModalStore.getState().reset();
    installFetchMock();
  });

  it('defaults a new retainer template to Both for a dual-entity user and submits isShared: true without entity', async () => {
    setSession(['ATA', 'LTA'], 'ATA');
    const { wrapper } = createHarness();

    render(
      <RetainerTemplateModal template={null} isOpen={true} onClose={vi.fn()} />,
      { wrapper }
    );

    expect(screen.getByTestId('retainer-template-entity-toggle')).toBeInTheDocument();
    expect(screen.getByTestId('retainer-template-entity-both')).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    fireEvent.change(screen.getByTestId('template-name-input'), {
      target: { value: 'Shared Retainer' },
    });
    fireEvent.change(screen.getByTestId('task-title-input-0'), {
      target: { value: 'Review books' },
    });
    fireEvent.click(screen.getByTestId('template-modal-submit-btn'));

    await waitFor(() => expect(findPostCall()).toBeDefined());
    const body = JSON.parse(findPostCall()![1]!.body as string);
    expect(body.isShared).toBe(true);
    expect('entity' in body).toBe(false);
    expect(body.name).toBe('Shared Retainer');
  });

  it('sends isShared: false and entity: ATA when switcher selects ATA', async () => {
    setSession(['ATA', 'LTA'], 'ATA');
    const { wrapper } = createHarness();

    render(
      <RetainerTemplateModal template={null} isOpen={true} onClose={vi.fn()} />,
      { wrapper }
    );

    fireEvent.click(screen.getByTestId('retainer-template-entity-ata'));
    expect(screen.getByTestId('retainer-template-entity-ata')).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    fireEvent.change(screen.getByTestId('template-name-input'), {
      target: { value: 'ATA-only Retainer' },
    });
    fireEvent.change(screen.getByTestId('task-title-input-0'), {
      target: { value: 'Review books' },
    });
    fireEvent.click(screen.getByTestId('template-modal-submit-btn'));

    await waitFor(() => expect(findPostCall()).toBeDefined());
    const body = JSON.parse(findPostCall()![1]!.body as string);
    expect(body.isShared).toBe(false);
    expect(body.entity).toBe('ATA');
  });

  it('editing a shared retainer template shows Both selected and stays saveable for a dual-entity user', async () => {
    setSession(['ATA', 'LTA'], 'ATA');
    const { wrapper } = createHarness();

    render(
      <RetainerTemplateModal
        template={sharedTemplate}
        isOpen={true}
        onClose={vi.fn()}
      />,
      { wrapper }
    );

    expect(screen.getByTestId('retainer-template-entity-both')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByTestId('retainer-template-entity-ata')).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    expect(screen.getByTestId('template-modal-submit-btn')).not.toBeDisabled();
    expect(
      screen.queryByTestId('retainer-template-shared-scope-notice')
    ).not.toBeInTheDocument();
  });

  it('editing a non-shared template derives its entity scope', async () => {
    setSession(['ATA', 'LTA'], 'ATA');
    const { wrapper } = createHarness();

    render(
      <RetainerTemplateModal
        template={{
          ...sharedTemplate,
          id: 'tpl-scoped-lta-1',
          is_shared: false,
          isShared: false,
          entity: 'LTA',
        }}
        isOpen={true}
        onClose={vi.fn()}
      />,
      { wrapper }
    );

    expect(screen.getByTestId('retainer-template-entity-lta')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByTestId('retainer-template-entity-both')).toHaveAttribute(
      'aria-pressed',
      'false'
    );
  });

  it('defaults an LTA-only user in the ALL workspace to LTA and submits entity: LTA', async () => {
    setSession(['LTA'], 'ALL');
    const { wrapper } = createHarness();

    render(
      <RetainerTemplateModal template={null} isOpen={true} onClose={vi.fn()} />,
      { wrapper }
    );

    expect(screen.queryByTestId('retainer-template-entity-both')).toBeNull();
    expect(screen.queryByTestId('retainer-template-entity-ata')).toBeNull();
    expect(screen.getByTestId('retainer-template-entity-lta')).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    fireEvent.change(screen.getByTestId('template-name-input'), {
      target: { value: 'LTA Workspace Retainer' },
    });
    fireEvent.change(screen.getByTestId('task-title-input-0'), {
      target: { value: 'Review books' },
    });
    fireEvent.click(screen.getByTestId('template-modal-submit-btn'));

    await waitFor(() => expect(findPostCall()).toBeDefined());
    const body = JSON.parse(findPostCall()![1]!.body as string);
    expect(body.isShared).toBe(false);
    expect(body.entity).toBe('LTA');
  });

  it('defaults an ATA-only user in the ALL workspace to ATA', async () => {
    setSession(['ATA'], 'ALL');
    const { wrapper } = createHarness();

    render(
      <OtherTemplateModal template={null} isOpen={true} onClose={vi.fn()} />,
      { wrapper }
    );

    expect(screen.queryByTestId('other-template-entity-both')).toBeNull();
    expect(screen.queryByTestId('other-template-entity-lta')).toBeNull();
    expect(screen.getByTestId('other-template-entity-ata')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  it('disables Save and shows a notice when a single-entity user edits a shared retainer template', async () => {
    setSession(['ATA'], 'ATA');
    const { wrapper } = createHarness();

    render(
      <RetainerTemplateModal
        template={sharedTemplate}
        isOpen={true}
        onClose={vi.fn()}
      />,
      { wrapper }
    );

    expect(screen.queryByTestId('retainer-template-entity-both')).toBeNull();
    expect(
      screen.getByTestId('retainer-template-shared-scope-notice')
    ).toBeInTheDocument();
    expect(screen.getByTestId('template-modal-submit-btn')).toBeDisabled();

    // Enter-key submission must also be blocked.
    fireEvent.submit(screen.getByTestId('template-modal-submit-btn').closest('form')!);

    // The blocked submit must surface visible feedback...
    expect(
      await screen.findByTestId('retainer-template-form-error')
    ).toHaveTextContent('Editing a shared template requires access to both entities.');

    // ...and issue no write. Edits go out as PUT, so assert both verbs.
    expect(findPostCall()).toBeUndefined();
    expect(findPutCall()).toBeUndefined();
  });

  it('disables Save and shows a notice when a single-entity user edits a shared other template', async () => {
    setSession(['ATA'], 'ATA');
    const { wrapper } = createHarness();

    render(
      <OtherTemplateModal
        template={sharedOtherTemplate}
        isOpen={true}
        onClose={vi.fn()}
      />,
      { wrapper }
    );

    expect(screen.queryByTestId('other-template-entity-both')).toBeNull();
    expect(
      screen.getByTestId('other-template-shared-scope-notice')
    ).toBeInTheDocument();
    expect(screen.getByTestId('other-template-submit-btn')).toBeDisabled();
  });

  it('restores an old retainer draft that stores entity instead of scope', async () => {
    setSession(['ATA', 'LTA'], 'ATA');
    window.localStorage.setItem(
      'erp_retainer_template_draft_new',
      JSON.stringify({
        name: 'Drafted LTA Template',
        description: '',
        entity: 'LTA',
        clientId: null,
        schedule: 'monthly',
        priority: 'Normal',
        pfAmount: '',
        recurrence: 'none',
        tasks: [
          {
            local_id: 'task_1',
            title: 'Drafted task',
            description: '',
            phase: 'pre_processing',
            default_assignees: [],
            depends_on_local_id: null,
            requiredLinkType: null,
            checklist: [],
          },
        ],
        updatedAt: new Date().toISOString(),
      })
    );

    const { wrapper } = createHarness();
    render(
      <RetainerTemplateModal template={null} isOpen={true} onClose={vi.fn()} />,
      { wrapper }
    );

    fireEvent.click(await screen.findByTestId('restore-draft-btn'));

    expect(screen.getByTestId('retainer-template-entity-lta')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  it('restores an old other-template draft that stores entity instead of scope', async () => {
    setSession(['ATA', 'LTA'], 'ATA');
    window.localStorage.setItem(
      'erp_other_template_draft_new',
      JSON.stringify({
        title: 'Drafted LTA Other Blueprint',
        description: '',
        entity: 'LTA',
        tasks: [
          {
            local_id: 'task_1',
            title: 'Drafted task',
            description: '',
            phase: 'pre_processing',
            depends_on_local_id: null,
            checklist: [],
          },
        ],
        updatedAt: new Date().toISOString(),
      })
    );

    const { wrapper } = createHarness();
    render(
      <OtherTemplateModal template={null} isOpen={true} onClose={vi.fn()} />,
      { wrapper }
    );

    fireEvent.click(await screen.findByTestId('restore-draft-btn'));

    expect(screen.getByTestId('other-template-entity-lta')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  it('editing a shared other template shows Both selected', async () => {
    setSession(['ATA', 'LTA'], 'ATA');
    const { wrapper } = createHarness();

    render(
      <OtherTemplateModal
        template={sharedOtherTemplate}
        isOpen={true}
        onClose={vi.fn()}
      />,
      { wrapper }
    );

    expect(screen.getByTestId('other-template-entity-both')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  it('a shared retainer template client picker lists clients from both entities', async () => {
    setSession(['ATA', 'LTA'], 'ATA');
    const { wrapper } = createHarness();

    render(
      <RetainerTemplateModal
        template={sharedTemplate}
        isOpen={true}
        onClose={vi.fn()}
      />,
      { wrapper }
    );

    const trigger = screen.getByTestId('template-client-select');
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.keyDown(trigger, { key: 'ArrowDown', code: 'ArrowDown' });

    expect(
      await screen.findByRole('option', { name: /Acme Advisory Group/ })
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('option', { name: /BioHealth Pharma Corp/ })
    ).toBeInTheDocument();

    const clientCalls = vi
      .mocked(global.fetch)
      .mock.calls.map(([url]) => String(url))
      .filter((url) => url.includes('/clients'));
    expect(clientCalls.length).toBeGreaterThan(0);
    expect(clientCalls.every((url) => !/entity=ATA/.test(url))).toBe(true);
  });

  it('defaults a new other template to Both for a dual-entity user and submits isShared: true without entity', async () => {
    setSession(['ATA', 'LTA'], 'ATA');
    const { wrapper } = createHarness();

    render(
      <OtherTemplateModal template={null} isOpen={true} onClose={vi.fn()} />,
      { wrapper }
    );

    expect(screen.getByTestId('other-template-entity-both')).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    fireEvent.change(screen.getByTestId('other-template-title-input'), {
      target: { value: 'Shared Other Blueprint' },
    });
    fireEvent.change(screen.getByTestId('task-title-input-0'), {
      target: { value: 'Do the thing' },
    });
    fireEvent.click(screen.getByTestId('other-template-submit-btn'));

    await waitFor(() => expect(findPostCall()).toBeDefined());
    const body = JSON.parse(findPostCall()![1]!.body as string);
    expect(body.isShared).toBe(true);
    expect('entity' in body).toBe(false);
  });

  it('does not offer Both to a single-entity user and defaults to that entity', async () => {
    setSession(['ATA'], 'ATA');
    const { wrapper } = createHarness();

    render(
      <OtherTemplateModal template={null} isOpen={true} onClose={vi.fn()} />,
      { wrapper }
    );

    expect(screen.queryByTestId('other-template-entity-both')).toBeNull();
    expect(screen.getByTestId('other-template-entity-ata')).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    fireEvent.change(screen.getByTestId('other-template-title-input'), {
      target: { value: 'ATA Only Blueprint' },
    });
    fireEvent.change(screen.getByTestId('task-title-input-0'), {
      target: { value: 'Do the thing' },
    });
    fireEvent.click(screen.getByTestId('other-template-submit-btn'));

    await waitFor(() => expect(findPostCall()).toBeDefined());
    const body = JSON.parse(findPostCall()![1]!.body as string);
    expect(body.isShared).toBe(false);
    expect(body.entity).toBe('ATA');
  });

  it('normalizes lowercase entity entitlements case-insensitively and resolves UUID-only scoped retainer templates', async () => {
    setSession(['ata', 'lta'], 'ATA');
    const { wrapper } = createHarness();

    const uuidOnlyLtaTemplate: RetainerTemplate = {
      ...sharedTemplate,
      id: 'tpl-scoped-lta-uuid-only',
      entity: undefined,
      entities: null,
      entity_id: '16749820-0129-44a8-9435-a6013d07a370',
      is_shared: false,
      isShared: false,
    };

    render(
      <RetainerTemplateModal
        template={uuidOnlyLtaTemplate}
        isOpen={true}
        onClose={vi.fn()}
      />,
      { wrapper }
    );

    expect(screen.getByTestId('retainer-template-entity-both')).toBeInTheDocument();
    expect(screen.getByTestId('retainer-template-entity-lta')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByTestId('retainer-template-entity-ata')).toHaveAttribute(
      'aria-pressed',
      'false'
    );
  });
});

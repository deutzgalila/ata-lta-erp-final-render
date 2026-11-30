import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { RetainerGenerateModal } from '../components/RetainerGenerateModal';
import { OtherTemplateGenerateModal } from '../components/OtherTemplateGenerateModal';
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

async function openAndSelect(trigger: HTMLElement, optionMatcher: string | RegExp) {
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  fireEvent.keyDown(trigger, { key: 'ArrowDown', code: 'ArrowDown' });
  const option = await screen.findByRole('option', { name: optionMatcher });
  fireEvent.click(option);
}

const mockTeam: TeamMember[] = [
  { id: 'u-admin-1', name: 'Alice Admin', email: 'alice@ata-lta.ph', role: 'Admin' },
  { id: 'u-mgr-1', name: 'Maria Santos', email: 'maria@ata-lta.ph', role: 'Manager', departments: ['Operations'] },
  { id: 'u-staff-1', name: 'Juan dela Cruz', email: 'juan@ata-lta.ph', role: 'Staff', departments: ['Operations'] },
];

const mockClients: ClientSummary[] = [
  {
    id: 'c-ata',
    name: 'Acme Advisory Group',
    tin: '111-222-333-000',
    entity: 'ATA',
    status: 'Active',
  },
  {
    id: 'c-lta',
    name: 'BioHealth Pharma Corp',
    tin: '444-555-666-000',
    entity: 'LTA',
    status: 'Active',
  },
];

/**
 * Shared retainer template that still carries an ATA default client. Its client
 * default must not leak into an LTA workspace.
 */
const sharedRetainerWithAtaClient: RetainerTemplate = {
  id: 'tpl-shared-ata-client',
  entity: 'ATA',
  entity_id: 'e83dc90b-d9b5-4854-8adf-7fe21c2e6822',
  is_shared: true,
  isShared: true,
  name: 'Shared Retainer With ATA Client',
  description: 'Shared annual compliance retainer',
  client_id: 'c-ata',
  clientId: 'c-ata',
  priority: 'Normal',
  schedule: 'Annual',
  pf_amount: 50000,
  pfAmount: 50000,
  recurrence: 'none',
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
  tasks: [
    {
      local_id: 'task_1',
      title: 'Prepare Annual Filing',
      phase: 'pre_processing',
      assignees: [],
    },
  ],
};

/** Shared retainer template with no client: the target entity must be explicit. */
const sharedRetainerNoClient: RetainerTemplate = {
  id: 'tpl-shared-no-client',
  entity: 'LTA',
  entity_id: '16749820-0129-44a8-9435-a6013d07a370',
  is_shared: true,
  isShared: true,
  name: 'Shared Retainer Without Client',
  description: 'Shared procedure with no client default',
  client_id: null,
  clientId: null,
  priority: 'Normal',
  schedule: 'Annual',
  pf_amount: 50000,
  pfAmount: 50000,
  recurrence: 'none',
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
  tasks: [
    {
      local_id: 'task_1',
      title: 'Prepare Shared Filing',
      phase: 'pre_processing',
      assignees: [],
    },
  ],
};

/** Shared retainer template with annual recurrence: dropdown keeps recurrence, omits entity. */
const sharedAnnualRetainer: RetainerTemplate = {
  id: 'tpl-shared-annual',
  entity: 'ATA',
  entity_id: 'e83dc90b-d9b5-4854-8adf-7fe21c2e6822',
  is_shared: true,
  isShared: true,
  name: 'Shared Annual Retainer',
  description: 'Shared annual procedure',
  client_id: null,
  clientId: null,
  priority: 'Normal',
  schedule: 'Annual',
  pf_amount: 50000,
  pfAmount: 50000,
  recurrence: 'annual',
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
  tasks: [
    {
      local_id: 'task_1',
      title: 'Prepare Shared Annual Filing',
      phase: 'pre_processing',
      assignees: [],
    },
  ],
};

/** Scoped retainer template bound strictly to ATA with annual recurrence. */
const scopedAtaRetainer: RetainerTemplate = {
  id: 'tpl-scoped-ata-retainer',
  entity: 'ATA',
  entity_id: 'e83dc90b-d9b5-4854-8adf-7fe21c2e6822',
  is_shared: false,
  isShared: false,
  name: 'ATA Scoped Retainer',
  description: 'ATA-only annual retainer',
  client_id: null,
  clientId: null,
  priority: 'Normal',
  schedule: 'Annual',
  pf_amount: 50000,
  pfAmount: 50000,
  recurrence: 'annual',
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
  tasks: [
    {
      local_id: 'task_1',
      title: 'Prepare ATA Retainer Filing',
      phase: 'pre_processing',
      assignees: [],
    },
  ],
};

/** Shared "other" template whose provenance entity is ATA. */
const sharedOtherTemplate: RetainerTemplate = {
  id: 'tpl-other-shared',
  entity: 'ATA',
  entity_id: 'e83dc90b-d9b5-4854-8adf-7fe21c2e6822',
  is_shared: true,
  isShared: true,
  name: 'Shared Other Template',
  title: 'Shared Other Template',
  description: 'Shared ad-hoc procedure',
  template_type: 'other',
  client_id: null,
  clientId: null,
  schedule: null,
  priority: 'Normal',
  pf_amount: 0,
  pfAmount: 0,
  recurrence: 'none',
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
  tasks: [
    {
      local_id: 'task_1',
      title: 'Prepare Ad-hoc Filing',
      phase: 'pre_processing',
      assignees: [],
    },
  ],
};

/** Scoped "other" template bound strictly to ATA. */
const scopedAtaOtherTemplate: RetainerTemplate = {
  id: 'tpl-other-ata-scoped',
  entity: 'ATA',
  entity_id: 'e83dc90b-d9b5-4854-8adf-7fe21c2e6822',
  is_shared: false,
  isShared: false,
  name: 'ATA Scoped Other Template',
  title: 'ATA Scoped Other Template',
  description: 'ATA-only ad-hoc procedure',
  template_type: 'other',
  client_id: null,
  clientId: null,
  schedule: null,
  priority: 'Normal',
  pf_amount: 0,
  pfAmount: 0,
  recurrence: 'none',
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
  tasks: [
    {
      local_id: 'task_1',
      title: 'Prepare ATA Filing',
      phase: 'pre_processing',
      assignees: [],
    },
  ],
};

describe('Generate modals target entity', () => {
  const originalFetch = global.fetch;
  let generateBodies: Array<Record<string, unknown>> = [];

  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    window.HTMLElement.prototype.hasPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
  });

  function setWorkspace(entity: 'ATA' | 'LTA' | 'ALL') {
    useSessionStore.getState().setSession({
      user: {
        id: 'u-mgr-1',
        email: 'maria@ata-lta.ph',
        name: 'Maria Santos',
        role: 'Manager',
        departments: ['Operations'],
        entities: ['ATA', 'LTA'],
      },
      permissions: ['retainers:use', 'retainers:edit'],
      activeEntity: entity,
    });
  }

  beforeEach(() => {
    localStorage.clear();
    generateBodies = [];
    useBlockingModalStore.getState().reset();
    setWorkspace('LTA');

    global.fetch = vi.fn().mockImplementation((url: string, opts?: RequestInit) => {
      const u = String(url);

      if (u.includes('/operations/templates') && !u.includes('/generate')) {
        const isOther = u.includes('type=other');
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              data: isOther
                ? [sharedOtherTemplate, scopedAtaOtherTemplate]
                : [
                    sharedRetainerWithAtaClient,
                    sharedRetainerNoClient,
                    sharedAnnualRetainer,
                    scopedAtaRetainer,
                  ],
            }),
        });
      }

      if (u.includes('/generate')) {
        const body = JSON.parse((opts?.body as string) || '{}');
        generateBodies.push(body);
        return Promise.resolve({
          ok: true,
          status: 201,
          json: () =>
            Promise.resolve({
              data: {
                id: 'wr-generated-1',
                title: 'Generated Work Request',
                status: 'Draft',
                phase: 'pre_processing',
                entity: body.entity,
                clientId: body.overrides?.clientId,
              },
            }),
        });
      }

      if (u.includes('/clients')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ data: mockClients }),
        });
      }

      if (u.includes('/me/team') || u.includes('/admin/users')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ data: mockTeam }),
        });
      }

      if (u.includes('/counts')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ data: { pending: 0, archived: 0 } }),
        });
      }

      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ data: [] }),
      });
    });
  });

  afterEach(() => {
    localStorage.clear();
    global.fetch = originalFetch;
    useBlockingModalStore.getState().reset();
  });

  it('(a) clears an out-of-entity default client on a shared template and blocks submit', async () => {
    const { wrapper } = createHarness();
    render(<RetainerGenerateModal isOpen={true} onClose={vi.fn()} />, { wrapper });

    await waitFor(() => expect(screen.getByTestId('template-select')).not.toBeDisabled());
    await openAndSelect(screen.getByTestId('template-select'), /Shared Retainer With ATA Client/);

    // Workspace is LTA, so the template's ATA default client is rejected.
    expect(await screen.findByTestId('client-error')).toHaveTextContent(
      'Select a client for this entity.'
    );
    expect(screen.getByTestId('target-entity-label')).toHaveTextContent('LTA');

    await openAndSelect(screen.getByTestId('assigner-primary-select'), /Maria Santos/);
    fireEvent.change(screen.getByTestId('due-date-input'), {
      target: { value: '2026-12-31' },
    });
    fireEvent.click(screen.getByTestId('generate-submit-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('generate-error')).toHaveTextContent(
        'Select a client for this entity.'
      );
    });
    expect(generateBodies).toHaveLength(0);
  });

  it('(b) submits an LTA client selected for the shared template without an explicit entity', async () => {
    const { wrapper } = createHarness();
    render(<RetainerGenerateModal isOpen={true} onClose={vi.fn()} />, { wrapper });

    await waitFor(() => expect(screen.getByTestId('template-select')).not.toBeDisabled());
    await openAndSelect(screen.getByTestId('template-select'), /Shared Retainer With ATA Client/);
    await screen.findByTestId('client-error');

    await openAndSelect(screen.getByTestId('client-select'), /BioHealth Pharma Corp/);
    await waitFor(() => expect(screen.queryByTestId('client-error')).not.toBeInTheDocument());

    await openAndSelect(screen.getByTestId('assigner-primary-select'), /Maria Santos/);
    fireEvent.change(screen.getByTestId('due-date-input'), {
      target: { value: '2026-12-31' },
    });
    fireEvent.click(screen.getByTestId('generate-submit-btn'));

    await waitFor(() => expect(generateBodies).toHaveLength(1));
    expect(generateBodies[0]?.overrides).toMatchObject({ clientId: 'c-lta' });
    expect(generateBodies[0]?.entity).toBeUndefined();
  });

  it('(c) requires and submits an explicit target entity for a client-less shared template', async () => {
    setWorkspace('ALL');
    const { wrapper } = createHarness();
    render(<RetainerGenerateModal isOpen={true} onClose={vi.fn()} />, { wrapper });

    await waitFor(() => expect(screen.getByTestId('template-select')).not.toBeDisabled());
    await openAndSelect(screen.getByTestId('template-select'), /Shared Retainer Without Client/);

    expect(await screen.findByTestId('target-entity-select')).toBeInTheDocument();

    await openAndSelect(screen.getByTestId('assigner-primary-select'), /Maria Santos/);
    fireEvent.change(screen.getByTestId('due-date-input'), {
      target: { value: '2026-12-31' },
    });

    // Submitting without a chosen entity is blocked.
    fireEvent.click(screen.getByTestId('generate-submit-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('generate-error')).toHaveTextContent(
        'Select a target entity (ATA or LTA).'
      );
    });
    expect(generateBodies).toHaveLength(0);

    // Choose LTA and submit; the chosen entity is sent at the top level.
    await openAndSelect(screen.getByTestId('target-entity-select'), /^LTA$/);
    expect(screen.getByTestId('target-entity-label')).toHaveTextContent('LTA');
    fireEvent.click(screen.getByTestId('generate-submit-btn'));

    await waitFor(() => expect(generateBodies).toHaveLength(1));
    expect(generateBodies[0]?.entity).toBe('LTA');
    expect(generateBodies[0]?.overrides).not.toHaveProperty('clientId');
  });

  it('(d) lists the active workspace entity client for a shared other template', async () => {
    const { wrapper } = createHarness();
    render(
      <OtherTemplateGenerateModal
        isOpen={true}
        preselectedTemplateId="tpl-other-shared"
        onClose={vi.fn()}
      />,
      { wrapper }
    );

    const clientSelect = await screen.findByTestId('other-template-client-select');
    fireEvent.pointerDown(clientSelect, { button: 0, ctrlKey: false });
    fireEvent.keyDown(clientSelect, { key: 'ArrowDown', code: 'ArrowDown' });

    expect(
      await screen.findByRole('option', { name: /BioHealth Pharma Corp/ })
    ).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Acme Advisory Group/ })).toBeNull();
    expect(screen.getByTestId('target-entity-label')).toHaveTextContent('LTA');
  });

  it('(e) restricts clients to the template entity for a scoped other template under ALL workspace', async () => {
    setWorkspace('ALL');
    const { wrapper } = createHarness();
    render(
      <OtherTemplateGenerateModal
        isOpen={true}
        preselectedTemplateId="tpl-other-ata-scoped"
        onClose={vi.fn()}
      />,
      { wrapper }
    );

    const clientSelect = await screen.findByTestId('other-template-client-select');
    fireEvent.pointerDown(clientSelect, { button: 0, ctrlKey: false });
    fireEvent.keyDown(clientSelect, { key: 'ArrowDown', code: 'ArrowDown' });

    expect(
      await screen.findByRole('option', { name: /Acme Advisory Group/ })
    ).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /BioHealth Pharma Corp/ })).toBeNull();
    expect(screen.getByTestId('target-entity-label')).toHaveTextContent('ATA');
  });

  it('(f) lists both entities for a shared other template under ALL workspace and derives target from selected client', async () => {
    setWorkspace('ALL');
    const { wrapper } = createHarness();
    render(
      <OtherTemplateGenerateModal
        isOpen={true}
        preselectedTemplateId="tpl-other-shared"
        onClose={vi.fn()}
      />,
      { wrapper }
    );

    const clientSelect = await screen.findByTestId('other-template-client-select');
    expect(screen.getByTestId('target-entity-label')).toHaveTextContent('Not selected');

    fireEvent.pointerDown(clientSelect, { button: 0, ctrlKey: false });
    fireEvent.keyDown(clientSelect, { key: 'ArrowDown', code: 'ArrowDown' });

    expect(
      await screen.findByRole('option', { name: /Acme Advisory Group/ })
    ).toBeInTheDocument();
    const ltaOption = await screen.findByRole('option', { name: /BioHealth Pharma Corp/ });
    expect(ltaOption).toBeInTheDocument();

    fireEvent.click(ltaOption);
    expect(screen.getByTestId('target-entity-label')).toHaveTextContent('LTA');
  });

  it('(g) omits entity provenance suffix for shared retainer templates in the selector while preserving recurrence and scoped entity tags', async () => {
    setWorkspace('ALL');
    const { wrapper } = createHarness();
    render(<RetainerGenerateModal isOpen={true} onClose={vi.fn()} />, { wrapper });

    const selectTrigger = screen.getByTestId('template-select');
    await waitFor(() => expect(selectTrigger).not.toBeDisabled());

    fireEvent.pointerDown(selectTrigger, { button: 0, ctrlKey: false });
    fireEvent.keyDown(selectTrigger, { key: 'ArrowDown', code: 'ArrowDown' });

    // Shared template with recurrence: 'none' has no entity suffix at all
    const sharedNoneOpt = await screen.findByRole('option', {
      name: 'Shared Retainer Without Client',
    });
    expect(sharedNoneOpt).toBeInTheDocument();

    // Shared template with recurrence: 'annual' keeps recurrence but omits (ATA)
    const sharedAnnualOpt = screen.getByRole('option', {
      name: 'Shared Annual Retainer (annual)',
    });
    expect(sharedAnnualOpt).toBeInTheDocument();

    // Scoped template still displays its entity code and recurrence
    const scopedOpt = screen.getByRole('option', {
      name: 'ATA Scoped Retainer (ATA • annual)',
    });
    expect(scopedOpt).toBeInTheDocument();
  });

  it('(h) prefills preselectedTemplateId in RetainerGenerateModal while keeping the template selector editable', async () => {
    setWorkspace('ALL');
    const { wrapper } = createHarness();
    render(
      <RetainerGenerateModal
        isOpen={true}
        preselectedTemplateId="tpl-shared-no-client"
        onClose={vi.fn()}
      />,
      { wrapper }
    );

    const selectTrigger = screen.getByTestId('template-select');
    await waitFor(() => {
      expect(selectTrigger).toHaveTextContent('Shared Retainer Without Client');
    });
    expect(selectTrigger.textContent).not.toContain('(LTA)');
    expect(selectTrigger.textContent).not.toContain('(ATA)');

    // Switching to another template must persist
    await openAndSelect(selectTrigger, 'ATA Scoped Retainer (ATA • annual)');
    await waitFor(() => {
      expect(selectTrigger).toHaveTextContent('ATA Scoped Retainer (ATA • annual)');
    });
  });
});

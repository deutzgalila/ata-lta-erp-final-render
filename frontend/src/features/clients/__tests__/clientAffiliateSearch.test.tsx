import { describe, it, expect, vi, beforeEach, beforeAll, afterEach, afterAll } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ClientModal } from '../components/ClientModal';
import { useSessionStore, type SessionState } from '@/lib/session';
import type { Client } from '../api/types';

// Isolate the session store so suites running in the same process cannot leak state.
vi.mock('@/lib/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/session')>();
  const { create } = await import('zustand');
  const isolatedStore = create<SessionState>((set) => ({
    user: null,
    permissions: new Set<string>(),
    activeEntity: 'ATA',
    unreadCount: 0,
    isAuthenticated: true,
    isLoading: false,

    setSession: ({ user, permissions, activeEntity, unreadCount }) => {
      const permSet = permissions instanceof Set ? permissions : new Set(permissions);
      set({
        user,
        permissions: permSet,
        activeEntity: activeEntity || 'ATA',
        unreadCount: unreadCount ?? 0,
        isAuthenticated: true,
        isLoading: false,
      });
    },
    setActiveEntity: (entity) => set({ activeEntity: entity }),
    setUnreadCount: (count) => set({ unreadCount: count }),
    clearSession: () =>
      set({
        user: null,
        permissions: new Set<string>(),
        activeEntity: null,
        unreadCount: 0,
        isAuthenticated: false,
        isLoading: false,
      }),
    setLoading: (isLoading) => set({ isLoading }),
  }));

  return {
    ...actual,
    useSessionStore: isolatedStore,
  };
});

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
});

const SEED_CLIENT_ID = 'aaaaaaaa-1111-4111-8111-111111111111';
const RELATED_CLIENT_ID = 'bbbbbbbb-2222-4222-8222-222222222222';
const SEARCH_HIT_ID = 'cccccccc-3333-4333-8333-333333333333';
const DIRECTORY_CLIENT_ID = 'dddddddd-4444-4444-8444-444444444444';

const baseTimestamps = {
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  version: 1,
};

function makeListClient(overrides: Partial<Client> & Pick<Client, 'id' | 'name'>): Client {
  return {
    entity: 'ATA',
    tin: '000-000-000-00000',
    status: 'Active',
    retainer: false,
    retainerFee: null,
    ...baseTimestamps,
    ...overrides,
  } as Client;
}

const directoryClient = makeListClient({
  id: DIRECTORY_CLIENT_ID,
  clientNumber: 'CLI-ATA-0002',
  name: 'Directory Client Inc.',
  tin: '222-333-444-00000',
});

const searchHitClient = makeListClient({
  id: SEARCH_HIT_ID,
  clientNumber: 'CLI-ATA-0100',
  name: 'New Client Corp',
  tin: '999-888-777-00000',
});

const editingClient: Client = {
  ...makeListClient({
    id: SEED_CLIENT_ID,
    clientNumber: 'CLI-ATA-0001',
    name: 'Seed Parent Corp',
    tin: '111-222-333-00000',
  }),
  contactDetails: [],
  relatedCompanies: [
    {
      id: 'rel-1',
      relatedClientId: RELATED_CLIENT_ID,
      relationship: 'Affiliate',
      // Task 1 enriches related companies with the summary; this must be used
      // for the trigger label even though the client is not on the current page.
      relatedClient: {
        id: RELATED_CLIENT_ID,
        name: 'Seed Affiliate Inc.',
        clientNumber: 'CLI-ATA-0099',
        entity: 'ATA',
        status: 'Active',
      },
    },
  ],
};

let activeQueryClients: QueryClient[] = [];

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0, staleTime: Infinity },
      mutations: { retry: false },
    },
  });
  activeQueryClients.push(queryClient);

  return {
    queryClient,
    wrapper: ({ children }: { children: React.ReactNode }) =>
      React.createElement(QueryClientProvider, { client: queryClient }, children),
  };
}

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: true,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => body,
  };
}

function affiliateSearchFromCall(url: string): string | null {
  const parsed = new URL(url);
  return parsed.searchParams.get('search');
}

async function openAffiliateDropdown() {
  const trigger = await screen.findByTestId('related-client-id-0');
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  fireEvent.keyDown(trigger, { key: 'ArrowDown', code: 'ArrowDown' });
  return trigger;
}

describe('ClientModal affiliate picker: server-side search', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    useSessionStore.getState().setSession({
      user: {
        id: 'u-admin-1',
        email: 'admin@ata-lta.ph',
        name: 'Admin User',
        role: 'Admin',
        departments: ['Administration'],
        entities: ['ATA'],
      },
      permissions: ['clients:view', 'clients:edit', 'users:view'],
      activeEntity: 'ATA',
    });

    global.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/admin/users') || url.includes('/me/team')) {
        return jsonResponse({ data: [] });
      }
      if (url.includes('/clients')) {
        const search = affiliateSearchFromCall(url);
        if (search === 'new client') {
          // Small artificial latency so the in-flight indicator is observable.
          await new Promise((resolve) => setTimeout(resolve, 100));
          return jsonResponse({
            data: [searchHitClient],
            meta: { total: 57, page: 1, limit: 50, totalPages: 2 },
          });
        }
        return jsonResponse({
          data: [directoryClient],
          meta: { total: 1, page: 1, limit: 50, totalPages: 1 },
        });
      }
      return jsonResponse({ data: [] });
    });
  });

  afterEach(() => {
    activeQueryClients.forEach((qc) => {
      qc.cancelQueries();
      qc.clear();
    });
    activeQueryClients = [];
    vi.restoreAllMocks();
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  function renderEditModal() {
    const { wrapper } = createWrapper();
    render(<ClientModal isOpen onClose={vi.fn()} client={editingClient} />, { wrapper });
  }

  it('debounces the affiliate search and queries the full directory on the server', async () => {
    renderEditModal();

    await openAffiliateDropdown();
    const searchInput = await screen.findByTestId('client-select-search-input');

    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    const searchCalls = () =>
      fetchMock.mock.calls.filter(([url]) => affiliateSearchFromCall(String(url)) === 'new client');

    fireEvent.change(searchInput, { target: { value: 'new client' } });

    // Still inside the 300 ms window — no server request yet.
    expect(searchCalls()).toHaveLength(0);

    await waitFor(() => expect(searchCalls()).toHaveLength(1), { timeout: 2000 });

    const url = String(searchCalls()[0]![0]);
    const parsed = new URL(url);
    expect(parsed.pathname.endsWith('/clients')).toBe(true);
    expect(parsed.searchParams.get('search')).toBe('new client');
    expect(parsed.searchParams.get('limit')).toBe('50');
    expect(parsed.searchParams.get('sortBy')).toBe('client_number');
    expect(parsed.searchParams.get('sortOrder')).toBe('asc');

    // The matching client from the server is rendered as a selectable option.
    const option = await screen.findByTestId(`related-client-option-${SEARCH_HIT_ID}`);
    expect(option).toHaveTextContent('New Client Corp');

    fireEvent.click(option);

    const trigger = screen.getByTestId('related-client-id-0');
    await waitFor(() => expect(trigger).toHaveTextContent('New Client Corp'));
  });

  it('shows the in-flight indicator while the debounced search request is pending', async () => {
    renderEditModal();

    await openAffiliateDropdown();
    const searchInput = await screen.findByTestId('client-select-search-input');

    fireEvent.change(searchInput, { target: { value: 'new client' } });

    expect(
      await screen.findByTestId('affiliate-searching-indicator', undefined, { timeout: 2000 })
    ).toHaveTextContent('Searching');

    // Indicator clears once the response lands.
    await waitFor(
      () => expect(screen.queryByTestId('affiliate-searching-indicator')).not.toBeInTheDocument(),
      { timeout: 2000 }
    );
  });

  it('labels a seeded affiliate from relatedClient even when it is not on the current result page', async () => {
    renderEditModal();

    const trigger = await screen.findByTestId('related-client-id-0');

    // The seeded affiliate is not part of the fetched page, so the label must
    // come from client.relatedCompanies[].relatedClient rather than a raw UUID.
    await waitFor(() => expect(trigger).toHaveTextContent('Seed Affiliate Inc.'));
    expect(trigger).not.toHaveTextContent(RELATED_CLIENT_ID);

    await openAffiliateDropdown();
    expect(screen.queryByText(`Client ID: ${RELATED_CLIENT_ID}`)).not.toBeInTheDocument();
    expect(
      screen.getByTestId(`related-client-option-${RELATED_CLIENT_ID}`)
    ).toHaveTextContent('Seed Affiliate Inc.');
  });

  it('tells the user when the result page is only the first slice of the total', async () => {
    renderEditModal();

    await openAffiliateDropdown();
    const searchInput = await screen.findByTestId('client-select-search-input');

    fireEvent.change(searchInput, { target: { value: 'new client' } });

    const hint = await screen.findByTestId('affiliate-overflow-hint', undefined, {
      timeout: 2000,
    });
    expect(hint).toHaveTextContent('Showing first 1 of 57');
    expect(hint).toHaveTextContent('refine your search');
  });

  it('shows "No matching clients found" when the server returns no matches for a search', async () => {
    global.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/admin/users') || url.includes('/me/team')) {
        return jsonResponse({ data: [] });
      }
      if (url.includes('/clients')) {
        const search = affiliateSearchFromCall(url);
        if (search === 'zzzz') {
          return jsonResponse({
            data: [],
            meta: { total: 0, page: 1, limit: 50, totalPages: 0 },
          });
        }
        return jsonResponse({
          data: [directoryClient],
          meta: { total: 1, page: 1, limit: 50, totalPages: 1 },
        });
      }
      return jsonResponse({ data: [] });
    });

    renderEditModal();

    await openAffiliateDropdown();
    const searchInput = await screen.findByTestId('client-select-search-input');

    fireEvent.change(searchInput, { target: { value: 'zzzz' } });

    const emptyState = await screen.findByTestId('affiliate-empty-state', undefined, {
      timeout: 2000,
    });
    expect(emptyState).toHaveTextContent('No matching clients found');

    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    expect(
      fetchMock.mock.calls.some(([url]) => affiliateSearchFromCall(String(url)) === 'zzzz')
    ).toBe(true);
  });
});

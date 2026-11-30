import { describe, it, expect, vi, beforeEach, beforeAll, afterEach, afterAll } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ClientDetailModal } from '../components/ClientDetailModal';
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

const CLIENT_ID = 'aaaaaaaa-1111-4111-8111-111111111111';
const RELATED_CLIENT_ID = 'bbbbbbbb-2222-4222-8222-222222222222';

function makeClient(overrides: Partial<Client> = {}): Client {
  return {
    id: CLIENT_ID,
    clientNumber: 'CLI-ATA-0001',
    entity: 'ATA',
    name: 'Parent Holdings Corp',
    tin: '111-222-333-00000',
    rdoCode: '044',
    address: 'Uptown Mall, Taguig',
    retainer: false,
    retainerFee: null,
    status: 'Active',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    version: 1,
    contactDetails: [],
    relatedCompanies: [],
    ...overrides,
  } as Client;
}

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

function listRequests(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls.filter(([url]) =>
    String(url).includes('/clients?limit=100')
  );
}

describe('ClientDetailModal related companies', () => {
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
      permissions: ['clients:view', 'clients:edit'],
      activeEntity: 'ATA',
    });

    // The detail modal must resolve related names from the enriched summary,
    // so an empty directory response guarantees a missing name if it still
    // depends on the 100-row list query.
    global.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/admin/users') || url.includes('/me/team')) {
        return jsonResponse({ data: [] });
      }
      if (url.includes('/clients')) {
        return jsonResponse({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 0 } });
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

  it('renders name (entity) from relatedCompanies[].relatedClient without querying the client list', async () => {
    const client = makeClient({
      relatedCompanies: [
        {
          id: 'rel-1',
          relatedClientId: RELATED_CLIENT_ID,
          relationship: 'Affiliate',
          relatedClient: {
            id: RELATED_CLIENT_ID,
            name: 'Seed Affiliate Inc.',
            clientNumber: 'CLI-ATA-0099',
            entity: 'LTA',
            status: 'Active',
          },
        },
      ],
    });

    const { wrapper } = createWrapper();
    render(<ClientDetailModal client={client} isOpen onClose={vi.fn()} />, { wrapper });

    const relatedSection = await screen.findByTestId('client-detail-related-companies');

    // Name and entity come from the enriched summary attached to the row.
    expect(relatedSection).toHaveTextContent('Seed Affiliate Inc.');
    expect(relatedSection).toHaveTextContent('(LTA)');
    expect(relatedSection).not.toHaveTextContent(`Client ID: ${RELATED_CLIENT_ID}`);

    // The modal must not fetch a capped client directory to map IDs to names.
    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    expect(listRequests(fetchMock)).toHaveLength(0);
  });

  it('falls back to Client ID: <uuid> when the related summary is absent (non-entitled row)', async () => {
    const client = makeClient({
      relatedCompanies: [
        {
          id: 'rel-2',
          relatedClientId: RELATED_CLIENT_ID,
          relationship: 'Parent',
          relatedClient: null,
        },
      ],
    });

    const { wrapper } = createWrapper();
    render(<ClientDetailModal client={client} isOpen onClose={vi.fn()} />, { wrapper });

    const relatedSection = await screen.findByTestId('client-detail-related-companies');
    expect(relatedSection).toHaveTextContent(`Client ID: ${RELATED_CLIENT_ID}`);

    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    expect(listRequests(fetchMock)).toHaveLength(0);
  });
});

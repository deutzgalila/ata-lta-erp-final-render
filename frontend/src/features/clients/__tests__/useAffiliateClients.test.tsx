import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAffiliateClients } from '../api/useClients';

let activeQueryClients: QueryClient[] = [];

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0, staleTime: Infinity },
    },
  });
  activeQueryClients.push(queryClient);

  return {
    queryClient,
    wrapper: ({ children }: { children: React.ReactNode }) =>
      React.createElement(QueryClientProvider, { client: queryClient }, children),
  };
}

const emptyListResponse = {
  ok: true,
  status: 200,
  headers: new Headers({ 'content-type': 'application/json' }),
  json: async () => ({
    data: [],
    meta: { total: 0, page: 1, limit: 50, totalPages: 0 },
  }),
};

describe('useAffiliateClients', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = vi.fn().mockResolvedValue(emptyListResponse);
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

  it('queries /clients with search, limit, and sort params', async () => {
    const { wrapper } = createWrapper();
    const { result } = renderHook(
      () =>
        useAffiliateClients({
          search: 'acme',
          sortBy: 'name',
          sortOrder: 'asc',
          enabled: true,
        }),
      { wrapper }
    );

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    const fetchedUrl = fetchMock.mock.calls[0]?.[0] as string;
    expect(fetchedUrl).toContain('/clients?search=acme&limit=50&sortBy=name&sortOrder=asc');
  });

  it('does not make a request when disabled', async () => {
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useAffiliateClients({ search: 'acme', enabled: false }), {
      wrapper,
    });

    // Give the query a tick to (not) start
    await new Promise((resolve) => setTimeout(resolve, 20));

    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.isPending).toBe(true);
  });
});

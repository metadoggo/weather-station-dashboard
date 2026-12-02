<script lang="ts">
  import { onMount } from 'svelte';
  import HistoryTab from '$lib/components/HistoryTab.svelte';
  import LiveTab from '$lib/components/LiveTab.svelte';
  import LoginView from '$lib/components/LoginView.svelte';
  import StationsTab from '$lib/components/StationsTab.svelte';
  import type {
    IssuedStationKey,
    PresenceHistoryResponse,
    SseConnectionState,
    StationStatus
  } from '$lib/types';

  type TabId = 'live' | 'history' | 'stations';

  const TABS: { id: TabId; label: string }[] = [
    { id: 'live', label: 'Live' },
    { id: 'history', label: 'History' },
    { id: 'stations', label: 'Stations' }
  ];

  let authChecked = $state(false);
  let authenticated = $state(false);
  let activeTab = $state<TabId>('live');
  // One-time station key from the Stations tab, kept here so it survives tab
  // switches until the user dismisses it.
  let issuedKey = $state<IssuedStationKey | null>(null);

  let stations = $state<StationStatus[]>([]);
  let selectedStationId = $state<string | null>(null);
  let station = $state<StationStatus | null>(null);
  let history = $state<PresenceHistoryResponse | null>(null);
  let historyRange = $state<'24h' | '7d' | '30d'>('24h');
  let historyLoading = $state(false);

  let sseState = $state<SseConnectionState>('offline');
  let nowSec = $state(Math.floor(Date.now() / 1000));
  let clockOffsetSec = $state(0);
  let effectiveNowSec = $derived(nowSec + clockOffsetSec);

  let eventSource: EventSource | null = null;
  let historyRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  let sseReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let sseReconnectAttempt = 0;
  let stationsRefreshTimer: ReturnType<typeof setInterval> | null = null;
  let historyRequestId = 0;
  let historyAbort: AbortController | null = null;

  const SSE_RECONNECT_BASE_MS = 1000;
  const SSE_RECONNECT_MAX_MS = 30000;
  const STATIONS_REFRESH_MS = 60000;

  function syncClock(serverTime?: number) {
    if (typeof serverTime === 'number' && Number.isFinite(serverTime) && serverTime > 0) {
      clockOffsetSec = serverTime - Math.floor(Date.now() / 1000);
    }
  }

  function upsertStation(next: StationStatus) {
    const idx = stations.findIndex((s) => s.station_id === next.station_id);
    if (idx >= 0) {
      // Status/SSE payloads don't carry key info; keep what the list returned.
      stations = stations.map((s, i) =>
        i === idx ? { ...next, has_key: s.has_key, key_created_at: s.key_created_at } : s
      );
    } else {
      stations = [next, ...stations];
    }
  }

  function apiUrl(path: string, params?: Record<string, string>): string {
    const sp = new URLSearchParams(params);
    if (selectedStationId) {
      sp.set('station_id', selectedStationId);
    }
    const qs = sp.toString();
    return qs ? `${path}?${qs}` : path;
  }

  async function checkAuth() {
    try {
      const res = await fetch('/api/auth/me');
      if (res.ok) {
        const data = (await res.json()) as { authenticated: boolean };
        authenticated = data.authenticated;
      } else {
        authenticated = false;
      }
    } catch {
      authenticated = false;
    } finally {
      authChecked = true;
    }
  }

  async function loadStations() {
    const res = await fetch('/api/dashboard/stations');
    if (res.status === 401) {
      handleUnauthenticated();
      return;
    }
    if (res.ok) {
      const data = (await res.json()) as {
        server_time?: number;
        stations: StationStatus[];
      };
      syncClock(data.server_time);
      stations = data.stations;

      const urlParam = new URLSearchParams(window.location.search).get('station_id');
      if (!selectedStationId) {
        if (urlParam) {
          selectedStationId = urlParam;
        } else if (data.stations.length > 0) {
          selectedStationId = data.stations[0].station_id;
        }
      }
    }
  }

  async function loadInitialData() {
    await loadStations();
    if (!authenticated) return;
    await Promise.all([loadStatus(), loadHistory(historyRange)]);
    if (!authenticated) return;
    connectSse();
    startStationsRefresh();
  }

  function startStationsRefresh() {
    stopStationsRefresh();
    // The SSE stream only carries the selected station, so poll the list to
    // keep other stations' online status accurate in the dropdown.
    stationsRefreshTimer = setInterval(() => {
      if (authenticated) void loadStations().catch(() => {});
    }, STATIONS_REFRESH_MS);
  }

  function stopStationsRefresh() {
    if (stationsRefreshTimer) {
      clearInterval(stationsRefreshTimer);
      stationsRefreshTimer = null;
    }
  }

  function handleUnauthenticated() {
    authenticated = false;
    closeSse();
    stopStationsRefresh();
    if (historyRefreshTimer) {
      clearTimeout(historyRefreshTimer);
      historyRefreshTimer = null;
    }
    historyAbort?.abort();
    historyAbort = null;
  }

  async function loadStatus() {
    const res = await fetch(apiUrl('/api/dashboard/status'));
    if (res.status === 401) {
      handleUnauthenticated();
      return;
    }
    if (res.ok) {
      const data = (await res.json()) as {
        server_time?: number;
        station: StationStatus;
      };
      syncClock(data.server_time);
      station = data.station;
      upsertStation(data.station);
      if (!selectedStationId) {
        selectedStationId = data.station.station_id;
      }
    }
  }

  async function loadHistory(range: '24h' | '7d' | '30d') {
    // Only the latest request may update state; abort and ignore older ones.
    const requestId = ++historyRequestId;
    historyAbort?.abort();
    const controller = new AbortController();
    historyAbort = controller;
    historyLoading = true;
    try {
      const tzOffset = new Date().getTimezoneOffset();
      const params: Record<string, string> = {
        range,
        tz_offset: String(tzOffset)
      };
      try {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (tz) params.tz = tz;
      } catch {
        // Fall back to tz_offset only.
      }
      const res = await fetch(apiUrl('/api/dashboard/presence', params), {
        signal: controller.signal
      });
      if (requestId !== historyRequestId) return;
      if (res.status === 401) {
        handleUnauthenticated();
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as PresenceHistoryResponse;
        if (requestId !== historyRequestId) return;
        syncClock(data.server_time);
        history = data;
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      throw err;
    } finally {
      if (requestId === historyRequestId) {
        historyLoading = false;
        historyAbort = null;
      }
    }
  }

  function scheduleHistoryRefresh() {
    if (historyRefreshTimer) clearTimeout(historyRefreshTimer);
    historyRefreshTimer = setTimeout(() => {
      void loadHistory(historyRange);
    }, 600);
  }

  function connectSse() {
    closeSse();
    sseState = 'connecting';
    const es = new EventSource(apiUrl('/api/dashboard/events'));
    eventSource = es;

    es.onopen = () => {
      sseState = 'live';
      sseReconnectAttempt = 0;
    };

    es.addEventListener('snapshot', (ev) => {
      sseState = 'live';
      const payload = JSON.parse((ev as MessageEvent).data) as {
        server_time?: number;
        station: StationStatus | null;
      };
      syncClock(payload.server_time);
      if (payload.station) {
        station = payload.station;
        upsertStation(payload.station);
      }
    });

    es.addEventListener('presence', (ev) => {
      sseState = 'live';
      const payload = JSON.parse((ev as MessageEvent).data) as {
        server_time?: number;
        station: StationStatus;
      };
      syncClock(payload.server_time);
      const prevPresent = station?.is_present;
      station = payload.station;
      upsertStation(payload.station);
      if (prevPresent !== payload.station.is_present || activeTab === 'history') {
        scheduleHistoryRefresh();
      }
    });

    es.onerror = () => {
      if (es.readyState === EventSource.CLOSED) {
        // The browser gave up (non-200 or wrong content-type). Find out whether
        // the session expired; otherwise reconnect ourselves with backoff.
        sseState = 'offline';
        void handleSseClosed(es);
      } else {
        sseState = 'reconnecting';
      }
    };
  }

  async function handleSseClosed(es: EventSource) {
    let stillAuthenticated = true;
    try {
      const res = await fetch('/api/auth/me');
      if (res.status === 401) {
        stillAuthenticated = false;
      } else if (res.ok) {
        const data = (await res.json()) as { authenticated: boolean };
        stillAuthenticated = data.authenticated;
      }
    } catch {
      // Network error: assume still authenticated and retry later.
    }
    if (eventSource !== es) return; // superseded by a newer connection or closed
    if (!stillAuthenticated) {
      handleUnauthenticated();
      return;
    }
    scheduleSseReconnect();
  }

  function scheduleSseReconnect() {
    if (sseReconnectTimer) clearTimeout(sseReconnectTimer);
    const delay = Math.min(
      SSE_RECONNECT_MAX_MS,
      SSE_RECONNECT_BASE_MS * 2 ** sseReconnectAttempt
    );
    sseReconnectAttempt += 1;
    sseState = 'reconnecting';
    sseReconnectTimer = setTimeout(() => {
      sseReconnectTimer = null;
      if (!authenticated) return;
      connectSse();
    }, delay);
  }

  async function handleStationChange(nextId: string) {
    if (!nextId || nextId === selectedStationId) return;
    selectedStationId = nextId;
    history = null;
    await Promise.all([loadStatus(), loadHistory(historyRange)]);
    if (!authenticated) return;
    connectSse();
  }

  function closeSse() {
    if (sseReconnectTimer) {
      clearTimeout(sseReconnectTimer);
      sseReconnectTimer = null;
    }
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
    sseState = 'offline';
  }

  async function handleLogout() {
    handleUnauthenticated();
    sseReconnectAttempt = 0;
    await fetch('/api/auth/logout', { method: 'POST' });
    authenticated = false;
    issuedKey = null;
    stations = [];
    selectedStationId = null;
    station = null;
    history = null;
  }

  async function handleStationsChanged() {
    const hadSelection = selectedStationId !== null;
    await loadStations();
    if (!authenticated) return;
    // First station just created: start the live view for it.
    if (!hadSelection && selectedStationId) {
      await Promise.all([loadStatus(), loadHistory(historyRange)]);
      if (!authenticated) return;
      connectSse();
      startStationsRefresh();
    }
  }

  function selectTab(id: TabId) {
    activeTab = id;
    if (id === 'history') {
      void loadHistory(historyRange);
    } else if (id === 'stations') {
      void loadStations().catch(() => {});
    }
  }

  let activeTabLabel = $derived(TABS.find((t) => t.id === activeTab)?.label ?? '');
  let showStationSelect = $derived(stations.length > 1 && activeTab !== 'stations');

  function handleRangeChange(next: '24h' | '7d' | '30d') {
    historyRange = next;
    void loadHistory(next);
  }

  onMount(() => {
    const timer = setInterval(() => {
      nowSec = Math.floor(Date.now() / 1000);
    }, 1000);

    void checkAuth().then(() => {
      if (authenticated) {
        void loadInitialData();
      }
    });

    return () => {
      clearInterval(timer);
      if (historyRefreshTimer) clearTimeout(historyRefreshTimer);
      stopStationsRefresh();
      historyAbort?.abort();
      closeSse();
    };
  });
</script>

{#if !authChecked}
  <div class="min-h-dvh grid place-items-center bg-base-200">
    <span class="loading loading-spinner loading-lg text-primary"></span>
  </div>
{:else if !authenticated}
  <LoginView
    onSuccess={() => {
      authenticated = true;
      void loadInitialData();
    }}
  />
{:else}
  {#snippet tabIcon(id: TabId)}
    <svg class="size-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
      {#if id === 'live'}
        <circle cx="12" cy="12" r="3" />
        <path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14" />
      {:else if id === 'history'}
        <path d="M3 3v18h18" />
        <rect x="7" y="10" width="3" height="7" rx="1" />
        <rect x="12" y="6" width="3" height="11" rx="1" />
        <rect x="17" y="13" width="3" height="4" rx="1" />
      {:else}
        <circle cx="7.5" cy="15.5" r="4.5" />
        <path d="m10.7 12.3 9.8-9.8" />
        <path d="m15.5 7.5 3 3" />
        <path d="m18 5 2.5 2.5" />
      {/if}
    </svg>
  {/snippet}

  <div class="min-h-dvh flex flex-col bg-base-200">
    <!-- Top App Bar -->
    <header
      class="bg-base-100/95 backdrop-blur border-b border-base-300 sticky top-0 z-30 pt-[env(safe-area-inset-top)]"
    >
      <div
        class="w-full min-h-14 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:pl-[max(1.5rem,env(safe-area-inset-left))] sm:pr-[max(1.5rem,env(safe-area-inset-right))] lg:pl-[max(2rem,env(safe-area-inset-left))] lg:pr-[max(2rem,env(safe-area-inset-right))] flex items-center justify-between gap-3"
      >
        <div class="flex items-center gap-2 min-w-0">
          <span class="text-xl" aria-hidden="true">🌤️</span>
          <span class="font-bold text-base truncate">Weather Station</span>
        </div>

        <!-- Inline tab navigation (tablet and up; mobile uses the bottom dock) -->
        <nav aria-label="Primary navigation" class="hidden md:flex items-center gap-1">
          {#each TABS as tab (tab.id)}
            <button
              type="button"
              class="btn btn-sm gap-2 {activeTab === tab.id ? 'btn-primary' : 'btn-ghost'}"
              aria-current={activeTab === tab.id ? 'page' : undefined}
              onclick={() => selectTab(tab.id)}
            >
              {@render tabIcon(tab.id)}
              {tab.label}
            </button>
          {/each}
        </nav>

        <div class="flex items-center gap-1 sm:gap-2 shrink-0">
          <span
            class="badge badge-sm font-medium whitespace-nowrap {sseState === 'live'
              ? 'badge-success badge-soft'
              : sseState === 'reconnecting' || sseState === 'connecting'
                ? 'badge-warning badge-soft'
                : 'badge-error badge-soft'}"
          >
            {sseState === 'live' ? '● Live' : sseState === 'reconnecting' ? 'Reconnecting' : sseState === 'connecting' ? 'Connecting' : 'Offline'}
          </span>
          <button
            type="button"
            class="btn btn-ghost btn-sm min-h-10 px-2 sm:px-3"
            aria-label="Sign out"
            title="Sign out"
            onclick={handleLogout}
          >
            <svg class="size-5 sm:hidden" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <path d="m16 17 5-5-5-5" />
              <path d="M21 12H9" />
            </svg>
            <span class="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </div>
    </header>

    <!-- Main Scrollable Content -->
    <main
      class="flex-1 w-full pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:pl-[max(1.5rem,env(safe-area-inset-left))] sm:pr-[max(1.5rem,env(safe-area-inset-right))] lg:pl-[max(2rem,env(safe-area-inset-left))] lg:pr-[max(2rem,env(safe-area-inset-right))] pt-4 sm:pt-6 pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-8"
    >
      <div class="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 class="text-lg sm:text-xl font-bold">{activeTabLabel}</h1>
        {#if showStationSelect}
          <div class="flex items-center gap-2 w-full sm:w-auto">
            <label for="station-select" class="text-xs font-semibold text-base-content/70 shrink-0">
              Station
            </label>
            <select
              id="station-select"
              class="select select-bordered select-sm w-full sm:w-72 bg-base-100"
              value={selectedStationId ?? stations[0].station_id}
              onchange={(e) => void handleStationChange(e.currentTarget.value)}
            >
              {#each stations as st (st.station_id)}
                {@const stOnline =
                  st.online && st.last_seen_at > 0 && effectiveNowSec - st.last_seen_at <= 150}
                <option value={st.station_id}>
                  {st.station_id} ({stOnline ? 'Online' : 'Offline'})
                </option>
              {/each}
            </select>
          </div>
        {/if}
      </div>

      {#if activeTab === 'live'}
        <LiveTab
          {station}
          nowSec={effectiveNowSec}
          {sseState}
        />
      {:else if activeTab === 'stations'}
        <StationsTab
          {stations}
          nowSec={effectiveNowSec}
          onChanged={handleStationsChanged}
          onUnauthenticated={handleUnauthenticated}
          bind:issuedKey
        />
      {:else}
        <HistoryTab
          {history}
          range={historyRange}
          loading={historyLoading}
          onRangeChange={handleRangeChange}
        />
      {/if}
    </main>

    <!-- Bottom Mobile Dock -->
    <nav
      aria-label="Primary navigation"
      class="dock dock-md bg-base-100 border-t border-base-300 z-30 md:hidden"
    >
      {#each TABS as tab (tab.id)}
        <button
          type="button"
          class={activeTab === tab.id ? 'dock-active' : ''}
          aria-current={activeTab === tab.id ? 'page' : undefined}
          onclick={() => selectTab(tab.id)}
        >
          {@render tabIcon(tab.id)}
          <span class="dock-label">{tab.label}</span>
        </button>
      {/each}
    </nav>
  </div>
{/if}

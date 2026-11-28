<script lang="ts">
  import { onMount } from 'svelte';
  import HistoryTab from '$lib/components/HistoryTab.svelte';
  import LiveTab from '$lib/components/LiveTab.svelte';
  import LoginView from '$lib/components/LoginView.svelte';
  import type {
    PresenceHistoryResponse,
    SseConnectionState,
    StationStatus
  } from '$lib/types';

  type TabId = 'live' | 'history';

  let authChecked = $state(false);
  let authenticated = $state(false);
  let activeTab = $state<TabId>('live');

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

  function syncClock(serverTime?: number) {
    if (typeof serverTime === 'number' && Number.isFinite(serverTime) && serverTime > 0) {
      clockOffsetSec = serverTime - Math.floor(Date.now() / 1000);
    }
  }

  function upsertStation(next: StationStatus) {
    const idx = stations.findIndex((s) => s.station_id === next.station_id);
    if (idx >= 0) {
      stations = stations.map((s, i) => (i === idx ? next : s));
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
      authenticated = false;
      closeSse();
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
    connectSse();
  }

  async function loadStatus() {
    const res = await fetch(apiUrl('/api/dashboard/status'));
    if (res.status === 401) {
      authenticated = false;
      closeSse();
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
    historyLoading = true;
    try {
      const tzOffset = new Date().getTimezoneOffset();
      const res = await fetch(
        apiUrl('/api/dashboard/presence', {
          range,
          tz_offset: String(tzOffset)
        })
      );
      if (res.ok) {
        const data = (await res.json()) as PresenceHistoryResponse;
        syncClock(data.server_time);
        history = data;
      }
    } finally {
      historyLoading = false;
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
        sseState = 'offline';
      } else {
        sseState = 'reconnecting';
      }
    };
  }

  async function handleStationChange(nextId: string) {
    if (!nextId || nextId === selectedStationId) return;
    selectedStationId = nextId;
    history = null;
    await Promise.all([loadStatus(), loadHistory(historyRange)]);
    connectSse();
  }

  function closeSse() {
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
    sseState = 'offline';
  }

  async function handleLogout() {
    closeSse();
    await fetch('/api/auth/logout', { method: 'POST' });
    authenticated = false;
    stations = [];
    selectedStationId = null;
    station = null;
    history = null;
  }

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
  <div class="min-h-dvh flex flex-col bg-base-200">
    <!-- Top App Bar -->
    <header class="navbar bg-base-100/95 backdrop-blur border-b border-base-300 sticky top-0 z-30 px-4">
      <div class="max-w-lg mx-auto w-full flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <span class="text-xl" aria-hidden="true">🌤️</span>
          <h1 class="font-bold text-base truncate">Weather Station</h1>
        </div>
        <div class="flex items-center gap-2">
          <span
            class="badge badge-sm font-medium {sseState === 'live'
              ? 'badge-success badge-soft'
              : sseState === 'reconnecting' || sseState === 'connecting'
                ? 'badge-warning badge-soft'
                : 'badge-error badge-soft'}"
          >
            {sseState === 'live' ? '● Live' : sseState === 'reconnecting' ? 'Reconnecting' : sseState === 'connecting' ? 'Connecting' : 'Offline'}
          </span>
          <button type="button" class="btn btn-ghost btn-sm min-h-10" onclick={handleLogout}>
            Sign out
          </button>
        </div>
      </div>
    </header>

    <!-- Main Scrollable Content -->
    <main class="flex-1 w-full max-w-lg mx-auto px-3.5 pt-4 pb-24">
      {#if stations.length > 1}
        <div class="mb-3 flex items-center gap-2">
          <label for="station-select" class="text-xs font-semibold text-base-content/70 shrink-0">
            Station
          </label>
          <select
            id="station-select"
            class="select select-bordered select-sm w-full bg-base-100"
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

      {#if activeTab === 'live'}
        <LiveTab
          {station}
          nowSec={effectiveNowSec}
          {sseState}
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
      class="dock dock-md bg-base-100 border-t border-base-300 z-30"
    >
      <button
        type="button"
        class={activeTab === 'live' ? 'dock-active' : ''}
        onclick={() => (activeTab = 'live')}
      >
        <svg class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14" />
        </svg>
        <span class="dock-label">Live</span>
      </button>

      <button
        type="button"
        class={activeTab === 'history' ? 'dock-active' : ''}
        onclick={() => {
          activeTab = 'history';
          void loadHistory(historyRange);
        }}
      >
        <svg class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="M3 3v18h18" />
          <rect x="7" y="10" width="3" height="7" rx="1" />
          <rect x="12" y="6" width="3" height="11" rx="1" />
          <rect x="17" y="13" width="3" height="4" rx="1" />
        </svg>
        <span class="dock-label">History</span>
      </button>
    </nav>
  </div>
{/if}

<script lang="ts">
  import { formatRelativeTime } from '$lib/format';
  import type { SseConnectionState, StationStatus } from '$lib/types';

  interface Props {
    station: StationStatus | null;
    nowSec: number;
    sseState: SseConnectionState;
  }

  const OFFLINE_THRESHOLD_SECS = 150;

  let { station, nowSec, sseState }: Props = $props();

  let isOnline = $derived(
    Boolean(
      station &&
        station.online &&
        station.last_seen_at > 0 &&
        nowSec - station.last_seen_at <= OFFLINE_THRESHOLD_SECS
    )
  );

  let presenceLabel = $derived.by(() => {
    if (!isOnline) return 'Station Offline';
    return station?.is_present ? 'Someone Present' : 'Room Empty';
  });

  let distanceDisplay = $derived.by(() => {
    if (!isOnline || !station?.is_present || station.distance_cm <= 0) {
      return '--';
    }
    if (station.distance_cm >= 100) {
      return `${(station.distance_cm / 100).toFixed(2)} m`;
    }
    return `${station.distance_cm} cm`;
  });

  let energyPct = $derived.by(() => {
    if (!isOnline || !station?.is_present) return 0;
    return Math.min(100, Math.round((station.energy / 3000) * 100));
  });
</script>

<div class="grid grid-cols-1 gap-3 sm:gap-4">
  <!-- Hero Presence Card -->
  <section class="card bg-base-100 shadow-sm border border-base-300" aria-label="Current presence">
    <div class="card-body p-4 sm:p-6 gap-4">
      <div class="flex items-start justify-between gap-3">
        <div class="flex items-center gap-3 sm:gap-4 min-w-0">
          <div class="relative flex size-4 sm:size-5 shrink-0">
            {#if isOnline && station?.is_present}
              <span
                class="animate-ping absolute inline-flex h-full w-full rounded-full bg-success opacity-75"
              ></span>
              <span class="relative inline-flex rounded-full size-4 sm:size-5 bg-success"></span>
            {:else if isOnline}
              <span class="relative inline-flex rounded-full size-4 sm:size-5 bg-base-content/35"></span>
            {:else}
              <span class="relative inline-flex rounded-full size-4 sm:size-5 bg-error"></span>
            {/if}
          </div>
          <div class="min-w-0">
            <h2 class="text-lg sm:text-2xl lg:text-3xl font-bold leading-tight">{presenceLabel}</h2>
            <p class="text-xs sm:text-sm text-base-content/65 break-all">
              {station?.station_id ? `${station.station_id} · ` : ''}Last seen: {station?.last_seen_at ? formatRelativeTime(station.last_seen_at, nowSec) : 'Never reported'}
            </p>
          </div>
        </div>

        <div class="flex flex-col items-end gap-1 shrink-0">
          <span
            class="badge badge-sm sm:badge-md font-medium {isOnline ? 'badge-success badge-soft' : 'badge-error badge-soft'}"
          >
            {isOnline ? 'Online' : 'Offline'}
          </span>
          <span class="text-[11px] sm:text-xs text-base-content/55 whitespace-nowrap">
            SSE: {sseState}
          </span>
        </div>
      </div>
    </div>
  </section>

  <!-- Metric tiles: 2 columns on phones, 4 across on wide screens -->
  <section class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4" aria-label="Station readings">
    <div class="card bg-base-100 border border-base-300 shadow-xs p-3.5 sm:p-5">
      <div class="text-xs sm:text-sm text-base-content/65">Target Distance</div>
      <div class="text-xl sm:text-3xl font-bold tabular-nums mt-0.5 sm:mt-1">{distanceDisplay}</div>
    </div>

    <div class="card bg-base-100 border border-base-300 shadow-xs p-3.5 sm:p-5">
      <div class="flex items-center justify-between gap-2 text-xs sm:text-sm text-base-content/65">
        <span>Radar Energy</span>
        <span class="tabular-nums font-medium">{isOnline && station ? station.energy : 0}</span>
      </div>
      <div class="text-xl sm:text-3xl font-bold tabular-nums mt-0.5 sm:mt-1">{energyPct}%</div>
      <progress
        class="progress progress-primary w-full mt-2"
        value={energyPct}
        max="100"
        aria-label="Radar energy"
      ></progress>
    </div>

    <div class="card bg-base-100 border border-base-300 shadow-xs p-3.5 sm:p-5">
      <div class="text-xs sm:text-sm text-base-content/65">LED Display</div>
      <div class="text-sm sm:text-xl font-semibold mt-1">
        {#if !isOnline}
          Unknown
        {:else if station?.display_power}
          <span class="text-success">Active (ON)</span>
        {:else}
          <span class="text-base-content/60">Standby (OFF)</span>
        {/if}
      </div>
    </div>

    <div class="card bg-base-100 border border-base-300 shadow-xs p-3.5 sm:p-5">
      <div class="text-xs sm:text-sm text-base-content/65">Matrix Panel</div>
      <div class="text-sm sm:text-xl font-semibold tabular-nums mt-1">
        {station?.matrix_width ?? 96} × {station?.matrix_height ?? 32}
      </div>
    </div>
  </section>
</div>

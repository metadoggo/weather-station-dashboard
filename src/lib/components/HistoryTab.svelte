<script lang="ts">
  import { formatDuration, formatLocalDateTime, formatLocalTime } from '$lib/format';
  import type { PresenceHistoryResponse } from '$lib/types';

  interface Props {
    history: PresenceHistoryResponse | null;
    range: '24h' | '7d' | '30d';
    loading: boolean;
    onRangeChange: (next: '24h' | '7d' | '30d') => void;
  }

  let { history, range, loading, onRangeChange }: Props = $props();

  // Selection is keyed by bucket start so it survives periodic data refreshes.
  let selectedBucketStart = $state<number | null>(null);

  // Render from the range the data was actually fetched for, not the
  // requested range, so labels never mismatch while a new range is loading.
  let viewRange = $derived(history?.range ?? range);

  let selectedBucket = $derived(
    selectedBucketStart === null || !history
      ? null
      : (history.buckets.find((b) => b.start === selectedBucketStart) ?? null)
  );

  let maxBucketSecs = $derived.by(() => {
    if (!history || history.buckets.length === 0) return 60;
    return Math.max(60, ...history.buckets.map((b) => b.occupied_secs));
  });

  function formatBucketLabel(start: number): string {
    const d = new Date(start * 1000);
    if (viewRange === '24h') {
      return d.toLocaleTimeString(undefined, { hour: '2-digit', hour12: false });
    }
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  // The chart is drawn in real pixels (not a fixed viewBox) so it fills the
  // available width on any screen without distorting bars or text.
  let chartWidth = $state(0);
  let chartHeight = $state(0);
  const LABEL_AREA = 18;
  const MIN_LABEL_SPACING = 44;
  const LABEL_STEPS: Record<'24h' | '7d' | '30d', number[]> = {
    '24h': [1, 2, 3, 4, 6, 12],
    '7d': [1, 2, 7],
    '30d': [1, 2, 3, 5, 7, 10, 15]
  };

  let labelStep = $derived.by(() => {
    const count = history?.buckets.length ?? 0;
    if (count === 0 || chartWidth === 0) return 1;
    const needed = Math.ceil((count * MIN_LABEL_SPACING) / chartWidth);
    const steps = LABEL_STEPS[viewRange];
    return steps.find((s) => s >= needed) ?? steps[steps.length - 1];
  });

  let selectionKey = $derived(history ? `${history.station_id}|${history.range}` : '');
  $effect(() => {
    // Reset selection only when the station or range changes, not on refresh
    void selectionKey;
    selectedBucketStart = null;
  });
</script>

<div class="grid grid-cols-1 gap-3 sm:gap-4">
  <!-- Range Switcher -->
  <div class="flex items-center gap-2">
  <div
    role="tablist"
    aria-label="History time range"
    class="grid grid-cols-3 gap-2 flex-1 sm:flex-none sm:flex"
  >
    {#each (['24h', '7d', '30d'] as const) as r (r)}
      <button
        type="button"
        role="tab"
        aria-selected={range === r}
        class="btn min-h-12 sm:min-h-10 sm:px-6 {range === r ? 'btn-primary' : 'btn-outline bg-base-100 border-base-300'}"
        onclick={() => onRangeChange(r)}
      >
        {r === '24h' ? '24 Hours' : r === '7d' ? '7 Days' : '30 Days'}
      </button>
    {/each}
  </div>
    {#if loading && history}
      <span role="status" class="hidden sm:inline-flex items-center ml-2">
        <span class="loading loading-spinner loading-sm text-primary" aria-hidden="true"></span>
        <span class="visually-hidden">Loading</span>
      </span>
    {/if}
  </div>

  {#if loading && !history}
    <div class="flex justify-center py-12">
      <span class="loading loading-spinner loading-md text-primary"></span>
    </div>
  {:else if history}
    <!-- KPI Grid: 2x2 on phones, 4 across on wide screens -->
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
      <div class="card bg-base-100 border border-base-300 shadow-xs p-3.5 sm:p-5">
        <div class="text-xs sm:text-sm text-base-content/65">Occupied Time</div>
        <div class="text-xl sm:text-3xl font-bold tabular-nums mt-0.5 sm:mt-1">
          {formatDuration(history.kpis.total_occupied_secs)}
        </div>
      </div>

      <div class="card bg-base-100 border border-base-300 shadow-xs p-3.5 sm:p-5">
        <div class="text-xs sm:text-sm text-base-content/65">Occupancy</div>
        <div class="text-xl sm:text-3xl font-bold tabular-nums mt-0.5 sm:mt-1">
          {history.kpis.occupancy_pct.toFixed(1)}%
        </div>
      </div>

      <div class="card bg-base-100 border border-base-300 shadow-xs p-3.5 sm:p-5">
        <div class="text-xs sm:text-sm text-base-content/65">Presence Visits</div>
        <div class="text-xl sm:text-3xl font-bold tabular-nums mt-0.5 sm:mt-1">
          {history.kpis.session_count}
        </div>
      </div>

      <div class="card bg-base-100 border border-base-300 shadow-xs p-3.5 sm:p-5">
        <div class="text-xs sm:text-sm text-base-content/65">Avg / Longest</div>
        <div class="text-base sm:text-2xl font-bold tabular-nums mt-1">
          {formatDuration(history.kpis.avg_session_secs)}
          <span class="text-xs sm:text-base font-normal text-base-content/60">
            / {formatDuration(history.kpis.longest_session_secs)}
          </span>
        </div>
      </div>
    </div>

    <!-- Chart + sessions: stacked on small screens, side by side on very wide ones -->
    <div class="grid grid-cols-1 min-w-0 gap-3 sm:gap-4 xl:grid-cols-3 xl:items-start">
      <!-- Presence Chart -->
      <section
        class="card bg-base-100 border border-base-300 shadow-sm min-w-0 xl:col-span-2"
        aria-label="Presence chart"
      >
        <div class="card-body p-4 sm:p-6 gap-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="font-bold text-base sm:text-lg">
              {viewRange === '24h' ? '24-Hour Presence Activity' : `${viewRange === '7d' ? '7-Day' : '30-Day'} Daily Activity`}
            </h2>
            {#if selectedBucket}
              {@const b = selectedBucket}
              <span class="badge badge-primary badge-soft badge-sm sm:badge-md tabular-nums">
                {formatBucketLabel(b.start)}: {formatDuration(b.occupied_secs)} ({b.sessions})
              </span>
            {:else}
              <span class="text-xs text-base-content/60">
                Select a bar for details
              </span>
            {/if}
          </div>

          {#if viewRange === '24h'}
            <!-- Exact 24h presence ribbon (stretched to the full width) -->
            <div>
              <div class="text-[11px] sm:text-xs text-base-content/60 mb-1 flex justify-between">
                <span>{formatLocalTime(history.window_start)}</span>
                <span>Presence Ribbon</span>
                <span>Now</span>
              </div>
              <svg
                viewBox="0 0 360 18"
                preserveAspectRatio="none"
                class="block w-full h-5 sm:h-6 rounded-md bg-base-200 overflow-hidden"
                role="img"
                aria-label="24 hour continuous presence timeline"
              >
                {#each history.intervals as interval (interval.start)}
                  {@const span = Math.max(1, history.window_end - history.window_start)}
                  {@const x = ((interval.start - history.window_start) / span) * 360}
                  {@const w = Math.max(0.5, ((interval.end - interval.start) / span) * 360)}
                  <rect x={x} y="0" width={w} height="18" class="fill-success" />
                {/each}
              </svg>
            </div>
          {/if}

          <!-- Bar Chart -->
          <div
            class="w-full h-40 sm:h-56 lg:h-72"
            bind:clientWidth={chartWidth}
            bind:clientHeight={chartHeight}
          >
            {#if chartWidth > 0 && chartHeight > 0}
              {@const count = Math.max(1, history.buckets.length)}
              {@const slotW = chartWidth / count}
              {@const gap = Math.min(6, Math.max(1, slotW * 0.2))}
              {@const barW = Math.max(2, slotW - gap)}
              {@const plotH = Math.max(10, chartHeight - LABEL_AREA - 4)}
              <svg
                width={chartWidth}
                height={chartHeight}
                class="block select-none overflow-visible"
                role="group"
                aria-label="Presence duration bar chart"
              >
                {#each history.buckets as bucket, i (bucket.start)}
                  {@const h = bucket.occupied_secs > 0 ? Math.max(4, (bucket.occupied_secs / maxBucketSecs) * (plotH - 4)) : 2}
                  {@const x = i * slotW + (slotW - barW) / 2}
                  {@const y = plotH - h}
                  <g
                    role="button"
                    tabindex="0"
                    aria-label="{formatBucketLabel(bucket.start)}: {formatDuration(bucket.occupied_secs)}, {bucket.sessions} sessions"
                    onclick={() => (selectedBucketStart = bucket.start)}
                    onkeydown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        selectedBucketStart = bucket.start;
                      }
                    }}
                    class="cursor-pointer outline-none group"
                  >
                    <title>{formatBucketLabel(bucket.start)}: {formatDuration(bucket.occupied_secs)} ({bucket.sessions})</title>
                    <rect x={i * slotW} y="0" width={slotW} height={plotH + 4} fill="transparent" />
                    <rect
                      x={x}
                      y={y}
                      width={barW}
                      height={h}
                      rx={Math.min(3, barW / 3)}
                      class="transition-opacity group-hover:opacity-80 group-focus-visible:opacity-70 {selectedBucketStart === bucket.start
                        ? 'fill-accent'
                        : bucket.occupied_secs > 0
                          ? 'fill-primary'
                          : 'fill-base-300'}"
                    />
                    {#if i % labelStep === 0}
                      <text
                        x={i * slotW + slotW / 2}
                        y={chartHeight - 4}
                        text-anchor="middle"
                        class="fill-base-content/60 text-[10px] sm:text-[11px]"
                      >
                        {formatBucketLabel(bucket.start)}
                      </text>
                    {/if}
                  </g>
                {/each}
              </svg>
            {/if}
          </div>
        </div>
      </section>

      <!-- Recent Sessions List -->
      <section class="space-y-2 min-w-0" aria-label="Recent presence sessions">
        <div class="flex items-center justify-between px-1">
          <h2 class="font-bold text-base sm:text-lg">Recent Sessions</h2>
          <span class="text-xs text-base-content/60">Latest {history.sessions.length}</span>
        </div>

        {#if history.sessions.length === 0}
          <div class="card bg-base-100 border border-base-300 p-6 text-center text-sm text-base-content/65">
            No presence sessions recorded in this window yet.
          </div>
        {:else}
          <!-- Focusable so keyboard users can scroll it when it becomes a scroll container on xl. -->
          <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
          <div
            role="region"
            aria-label="Recent sessions list"
            tabindex="0"
            class="grid gap-2 sm:gap-3 outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-box sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-1 xl:max-h-[40rem] xl:overflow-y-auto xl:pr-1"
          >
            {#each history.sessions as sess (sess.id)}
              <div class="card bg-base-100 border border-base-300 shadow-xs p-3.5">
                <div class="flex items-center justify-between gap-2">
                  <div class="min-w-0">
                    <div class="text-sm font-semibold truncate">
                      {formatLocalDateTime(sess.started_at)}
                    </div>
                    <div class="text-xs text-base-content/65">
                      {#if sess.ongoing}
                        Ongoing now
                      {:else if sess.ended_at}
                        Ended {formatLocalTime(sess.ended_at)}
                      {/if}
                    </div>
                  </div>
                  <span
                    class="badge font-semibold tabular-nums shrink-0 {sess.ongoing ? 'badge-success badge-soft' : 'badge-neutral badge-soft'}"
                  >
                    {sess.ongoing ? `Live · ${formatDuration(sess.duration_secs)}` : formatDuration(sess.duration_secs)}
                  </span>
                </div>
                <div class="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2 pt-2 border-t border-base-200 text-xs text-base-content/70">
                  <span>Avg dist: <strong>{sess.avg_distance_cm > 0 ? `${sess.avg_distance_cm} cm` : '--'}</strong></span>
                  <span>Peak energy: <strong>{sess.peak_energy}</strong></span>
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </section>
    </div>
  {/if}
</div>

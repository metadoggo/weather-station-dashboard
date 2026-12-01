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

  let selectionKey = $derived(history ? `${history.station_id}|${history.range}` : '');
  $effect(() => {
    // Reset selection only when the station or range changes, not on refresh
    void selectionKey;
    selectedBucketStart = null;
  });
</script>

<div class="space-y-4">
  <!-- Range Switcher -->
  <div role="tablist" aria-label="History time range" class="grid grid-cols-3 gap-2">
    {#each (['24h', '7d', '30d'] as const) as r (r)}
      <button
        type="button"
        role="tab"
        aria-selected={range === r}
        class="btn min-h-12 {range === r ? 'btn-primary' : 'btn-outline bg-base-100 border-base-300'}"
        onclick={() => onRangeChange(r)}
      >
        {r === '24h' ? '24 Hours' : r === '7d' ? '7 Days' : '30 Days'}
      </button>
    {/each}
  </div>

  {#if loading && !history}
    <div class="flex justify-center py-12">
      <span class="loading loading-spinner loading-md text-primary"></span>
    </div>
  {:else if history}
    <!-- 2x2 KPI Grid -->
    <div class="grid grid-cols-2 gap-2.5">
      <div class="card bg-base-100 border border-base-300 shadow-xs p-3.5">
        <div class="text-xs text-base-content/65">Occupied Time</div>
        <div class="text-xl font-bold tabular-nums mt-0.5">
          {formatDuration(history.kpis.total_occupied_secs)}
        </div>
      </div>

      <div class="card bg-base-100 border border-base-300 shadow-xs p-3.5">
        <div class="text-xs text-base-content/65">Occupancy</div>
        <div class="text-xl font-bold tabular-nums mt-0.5">
          {history.kpis.occupancy_pct.toFixed(1)}%
        </div>
      </div>

      <div class="card bg-base-100 border border-base-300 shadow-xs p-3.5">
        <div class="text-xs text-base-content/65">Presence Visits</div>
        <div class="text-xl font-bold tabular-nums mt-0.5">
          {history.kpis.session_count}
        </div>
      </div>

      <div class="card bg-base-100 border border-base-300 shadow-xs p-3.5">
        <div class="text-xs text-base-content/65">Avg / Longest</div>
        <div class="text-base font-bold tabular-nums mt-1">
          {formatDuration(history.kpis.avg_session_secs)}
          <span class="text-xs font-normal text-base-content/60">
            / {formatDuration(history.kpis.longest_session_secs)}
          </span>
        </div>
      </div>
    </div>

    <!-- Presence Chart -->
    <section class="card bg-base-100 border border-base-300 shadow-sm" aria-label="Presence chart">
      <div class="card-body p-4 gap-3">
        <div class="flex items-center justify-between gap-2">
          <h2 class="font-bold text-base">
            {viewRange === '24h' ? '24-Hour Presence Activity' : `${viewRange === '7d' ? '7-Day' : '30-Day'} Daily Activity`}
          </h2>
          {#if selectedBucket}
            {@const b = selectedBucket}
            <span class="badge badge-primary badge-soft badge-sm tabular-nums">
              {formatBucketLabel(b.start)}: {formatDuration(b.occupied_secs)} ({b.sessions})
            </span>
          {:else}
            <span class="text-xs text-base-content/60">Tap bar for details</span>
          {/if}
        </div>

        {#if viewRange === '24h'}
          <!-- Exact 24h presence ribbon -->
          <div>
            <div class="text-[11px] text-base-content/60 mb-1 flex justify-between">
              <span>{formatLocalTime(history.window_start)}</span>
              <span>Presence Ribbon</span>
              <span>Now</span>
            </div>
            <svg
              viewBox="0 0 360 18"
              class="w-full h-5 rounded-md bg-base-200 overflow-hidden"
              role="img"
              aria-label="24 hour continuous presence timeline"
            >
              {#each history.intervals as interval (interval.start)}
                {@const span = Math.max(1, history.window_end - history.window_start)}
                {@const x = ((interval.start - history.window_start) / span) * 360}
                {@const w = Math.max(1.5, ((interval.end - interval.start) / span) * 360)}
                <rect x={x} y="0" width={w} height="18" class="fill-success" rx="1" />
              {/each}
            </svg>
          </div>
        {/if}

        <!-- Bar Chart -->
        <svg
          viewBox="0 0 360 120"
          class="w-full h-32 select-none"
          role="img"
          aria-label="Presence duration bar chart"
        >
          {#each history.buckets as bucket, i (bucket.start)}
            {@const count = history.buckets.length}
            {@const slotW = 360 / count}
            {@const barW = Math.max(4, slotW - 3)}
            {@const h = bucket.occupied_secs > 0 ? Math.max(4, (bucket.occupied_secs / maxBucketSecs) * 92) : 2}
            {@const x = i * slotW + (slotW - barW) / 2}
            {@const y = 96 - h}
            <g
              role="button"
              tabindex="0"
              onclick={() => (selectedBucketStart = bucket.start)}
              onkeydown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  selectedBucketStart = bucket.start;
                }
              }}
              class="cursor-pointer outline-none"
            >
              <rect x={i * slotW} y="0" width={slotW} height="100" fill="transparent" />
              <rect
                x={x}
                y={y}
                width={barW}
                height={h}
                rx="2"
                class={selectedBucketStart === bucket.start
                  ? 'fill-accent'
                  : bucket.occupied_secs > 0
                    ? 'fill-primary'
                    : 'fill-base-300'}
              />
              {#if (viewRange === '24h' && i % 6 === 0) || (viewRange === '7d') || (viewRange === '30d' && i % 7 === 0)}
                <text
                  x={i * slotW + slotW / 2}
                  y="114"
                  text-anchor="middle"
                  class="fill-base-content/60 text-[9px]"
                >
                  {formatBucketLabel(bucket.start)}
                </text>
              {/if}
            </g>
          {/each}
        </svg>
      </div>
    </section>

    <!-- Recent Sessions List -->
    <section class="space-y-2" aria-label="Recent presence sessions">
      <div class="flex items-center justify-between px-1">
        <h2 class="font-bold text-base">Recent Sessions</h2>
        <span class="text-xs text-base-content/60">Latest {history.sessions.length}</span>
      </div>

      {#if history.sessions.length === 0}
        <div class="card bg-base-100 border border-base-300 p-6 text-center text-sm text-base-content/65">
          No presence sessions recorded in this window yet.
        </div>
      {:else}
        <div class="space-y-2">
          {#each history.sessions as sess (sess.id)}
            <div class="card bg-base-100 border border-base-300 shadow-xs p-3.5">
              <div class="flex items-center justify-between gap-2">
                <div class="min-w-0">
                  <div class="text-sm font-semibold">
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
                  class="badge font-semibold tabular-nums {sess.ongoing ? 'badge-success badge-soft' : 'badge-neutral badge-soft'}"
                >
                  {sess.ongoing ? `Live · ${formatDuration(sess.duration_secs)}` : formatDuration(sess.duration_secs)}
                </span>
              </div>
              <div class="flex items-center gap-4 mt-2 pt-2 border-t border-base-200 text-xs text-base-content/70">
                <span>Avg dist: <strong>{sess.avg_distance_cm > 0 ? `${sess.avg_distance_cm} cm` : '--'}</strong></span>
                <span>Peak energy: <strong>{sess.peak_energy}</strong></span>
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </section>
  {/if}
</div>

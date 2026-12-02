<script lang="ts">
  import { formatLocalDateTime, formatRelativeTime } from '$lib/format';
  import { STATION_ID_PATTERN, type IssuedStationKey, type StationStatus } from '$lib/types';

  interface Props {
    stations: StationStatus[];
    nowSec: number;
    /** Reload the station list after a change. */
    onChanged: () => Promise<void>;
    onUnauthenticated: () => void;
    /**
     * The one-time plaintext key. Owned by the page so it survives switching
     * tabs (which unmounts this component) until the user dismisses it.
     */
    issuedKey: IssuedStationKey | null;
  }

  let {
    stations,
    nowSec,
    onChanged,
    onUnauthenticated,
    issuedKey = $bindable()
  }: Props = $props();

  type PendingAction = { kind: 'rotate' | 'revoke'; stationId: string };

  let newStationId = $state('');
  let newStationName = $state('');
  let creating = $state(false);
  let formError = $state('');
  let refreshError = $state('');
  // Stations created in this session, so the "already exists" guard still
  // works if the list refresh after creating one fails.
  let createdIds = $state<string[]>([]);

  let copyState = $state<'idle' | 'copied' | 'failed'>('idle');
  let keyInput: HTMLInputElement | undefined = $state();

  let pending = $state<PendingAction | null>(null);
  let actionBusy = $state(false);
  let actionError = $state('');
  let confirmDialog: HTMLDialogElement | undefined = $state();

  let trimmedId = $derived(newStationId.trim());
  let idInvalid = $derived(trimmedId.length > 0 && !STATION_ID_PATTERN.test(trimmedId));

  async function readError(res: Response, fallback: string): Promise<string> {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    return data.error || fallback;
  }

  async function issueKey(stationId: string, name?: string): Promise<IssuedStationKey | string> {
    const body: { station_id: string; name?: string } = { station_id: stationId };
    if (name) body.name = name;
    const res = await fetch('/api/dashboard/stations/keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (res.status === 401) {
      onUnauthenticated();
      return 'Session expired. Please sign in again.';
    }
    if (!res.ok) {
      if (res.status === 403) return await readError(res, 'Station limit reached.');
      return await readError(res, `Request failed (${res.status}).`);
    }
    return (await res.json()) as IssuedStationKey;
  }

  function showIssuedKey(key: IssuedStationKey) {
    issuedKey = key;
    copyState = 'idle';
  }

  /** Reload the list after a successful change. Never throws: the change
   * itself already succeeded, so a refresh failure is reported separately. */
  async function refreshAfterChange() {
    refreshError = '';
    try {
      await onChanged();
    } catch {
      refreshError = 'The change was saved, but the station list could not be refreshed.';
    }
  }

  async function handleCreate(e: SubmitEvent) {
    e.preventDefault();
    formError = '';
    if (!STATION_ID_PATTERN.test(trimmedId)) {
      formError = 'Station ID must be 1-48 characters: letters, digits, "_" or "-".';
      return;
    }
    if (stations.some((s) => s.station_id === trimmedId) || createdIds.includes(trimmedId)) {
      formError = 'That station already exists. Use "Rotate key" on it instead.';
      return;
    }
    creating = true;
    try {
      const result = await issueKey(trimmedId, newStationName.trim() || undefined);
      if (typeof result === 'string') {
        formError = result;
        return;
      }
      showIssuedKey(result);
      createdIds = [...createdIds, result.station_id];
      newStationId = '';
      newStationName = '';
    } catch {
      formError = 'Could not reach server. Check your connection.';
      return;
    } finally {
      creating = false;
    }
    await refreshAfterChange();
  }

  function askConfirm(action: PendingAction) {
    pending = action;
    actionError = '';
    confirmDialog?.showModal();
  }

  function closeConfirm() {
    confirmDialog?.close();
    pending = null;
  }

  async function runPending() {
    if (!pending) return;
    const { kind, stationId } = pending;
    actionBusy = true;
    actionError = '';
    try {
      if (kind === 'rotate') {
        const result = await issueKey(stationId);
        if (typeof result === 'string') {
          actionError = result;
          return;
        }
        showIssuedKey(result);
      } else {
        const res = await fetch(
          `/api/dashboard/stations/${encodeURIComponent(stationId)}/key`,
          { method: 'DELETE' }
        );
        if (res.status === 401) {
          onUnauthenticated();
          return;
        }
        if (!res.ok && res.status !== 404) {
          actionError = await readError(res, `Request failed (${res.status}).`);
          return;
        }
      }
    } catch {
      actionError = 'Could not reach server. Check your connection.';
      return;
    } finally {
      actionBusy = false;
    }
    closeConfirm();
    await refreshAfterChange();
  }

  async function copyKey() {
    if (!issuedKey) return;
    try {
      await navigator.clipboard.writeText(issuedKey.api_key);
      copyState = 'copied';
    } catch {
      // Clipboard API unavailable (e.g. non-secure context): select the text
      // so the user can copy it manually.
      keyInput?.select();
      copyState = 'failed';
    }
  }
</script>

<div class="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-3 lg:items-start">
  {#if issuedKey}
    <section
      class="card bg-base-100 shadow-sm border-2 border-warning min-w-0 lg:col-span-3"
      aria-label="New station key"
      role="alert"
    >
      <div class="card-body p-4 sm:p-6 gap-3">
        <h2 class="font-semibold text-sm sm:text-base">
          API key for <span class="font-mono break-all">{issuedKey.station_id}</span>
        </h2>
        <div class="alert alert-warning text-sm py-2.5">
          <span>
            Copy this key now. You won't see it again. If you lose it, rotate the key and
            set the new one on the station.
          </span>
        </div>
        <div class="join w-full">
          <input
            bind:this={keyInput}
            type="text"
            readonly
            value={issuedKey.api_key}
            aria-label="Station API key"
            class="input input-bordered join-item w-full min-w-0 font-mono text-xs sm:text-sm"
            onfocus={(e) => e.currentTarget.select()}
          />
          <button type="button" class="btn btn-primary join-item" onclick={copyKey}>
            {copyState === 'copied' ? 'Copied' : 'Copy'}
          </button>
        </div>
        {#if copyState === 'failed'}
          <p class="text-xs text-base-content/70">
            Couldn't copy automatically. The key is selected; copy it manually.
          </p>
        {/if}
        <button
          type="button"
          class="btn btn-ghost btn-sm self-end"
          onclick={() => {
            issuedKey = null;
            copyState = 'idle';
          }}
        >
          I've saved it
        </button>
      </div>
    </section>
  {/if}

  <section
    class="card bg-base-100 shadow-sm border border-base-300 min-w-0 lg:col-span-2"
    aria-label="Stations"
  >
    <div class="card-body p-4 sm:p-6 gap-3">
      <div class="flex items-center justify-between gap-2">
        <h2 class="font-semibold text-sm sm:text-base">Stations</h2>
        {#if stations.length > 0}
          <span class="text-xs text-base-content/60">{stations.length} total</span>
        {/if}
      </div>
      {#if refreshError}
        <div role="alert" class="alert alert-warning text-sm py-2.5">
          <span>{refreshError}</span>
        </div>
      {/if}
      {#if stations.length === 0}
        <p class="text-sm text-base-content/70">No stations yet. Add one below.</p>
      {:else}
        <ul class="divide-y divide-base-300">
          {#each stations as st (st.station_id)}
            {@const stOnline =
              st.online && st.last_seen_at > 0 && nowSec - st.last_seen_at <= 150}
            <li class="py-3 flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
              <div class="min-w-0 flex-1 basis-48">
                <div class="font-mono text-sm truncate">{st.station_id}</div>
                {#if st.name && st.name !== st.station_id}
                  <div class="text-xs text-base-content/70 truncate">{st.name}</div>
                {/if}
                <div class="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                  <span class="badge badge-sm badge-soft {stOnline ? 'badge-success' : 'badge-ghost'}">
                    {stOnline ? 'Online' : 'Offline'}
                  </span>
                  {#if st.has_key}
                    <span class="badge badge-sm badge-success badge-soft">Key active</span>
                    {#if st.key_created_at}
                      <span
                        class="text-base-content/60"
                        title={formatLocalDateTime(st.key_created_at)}
                      >
                        issued {formatRelativeTime(st.key_created_at, nowSec)}
                      </span>
                    {/if}
                  {:else}
                    <span class="badge badge-sm badge-error badge-soft">No key</span>
                  {/if}
                </div>
              </div>
              <div class="flex gap-1.5 shrink-0">
                <button
                  type="button"
                  class="btn btn-outline btn-sm"
                  onclick={() => askConfirm({ kind: 'rotate', stationId: st.station_id })}
                >
                  {st.has_key ? 'Rotate key' : 'Issue key'}
                </button>
                {#if st.has_key}
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm text-error"
                    onclick={() => askConfirm({ kind: 'revoke', stationId: st.station_id })}
                  >
                    Revoke
                  </button>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  </section>

  <section
    class="card bg-base-100 shadow-sm border border-base-300 min-w-0 lg:sticky lg:top-20"
    aria-label="Add station"
  >
    <div class="card-body p-4 sm:p-6 gap-3">
      <h2 class="font-semibold text-sm sm:text-base">Add station</h2>
      <form onsubmit={handleCreate} class="space-y-3" novalidate>
        <div class="flex flex-col gap-1.5">
          <label for="new-station-id" class="text-sm font-medium">
            Station ID <span aria-hidden="true" class="text-error">*</span>
          </label>
          <input
            id="new-station-id"
            type="text"
            bind:value={newStationId}
            required
            maxlength="48"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            placeholder="e.g. living-room"
            aria-invalid={idInvalid ? 'true' : 'false'}
            aria-describedby="new-station-id-hint"
            class="input input-bordered w-full font-mono {idInvalid ? 'input-error' : ''}"
          />
          <p id="new-station-id-hint" class="text-xs text-base-content/60">
            1-48 characters: letters, digits, "_" or "-". Must match the ID set on the station.
          </p>
        </div>
        <div class="flex flex-col gap-1.5">
          <label for="new-station-name" class="text-sm font-medium">Name (optional)</label>
          <input
            id="new-station-name"
            type="text"
            bind:value={newStationName}
            maxlength="64"
            autocomplete="off"
            placeholder="Living room"
            class="input input-bordered w-full"
          />
        </div>

        {#if formError}
          <div role="alert" class="alert alert-error text-sm py-2.5">
            <span>{formError}</span>
          </div>
        {/if}

        <button
          type="submit"
          class="btn btn-primary w-full"
          disabled={creating || !trimmedId || idInvalid}
        >
          {#if creating}
            <span class="loading loading-spinner loading-sm" aria-hidden="true"></span>
            Creating...
          {:else}
            Create station and key
          {/if}
        </button>
      </form>
    </div>
  </section>
</div>

<dialog bind:this={confirmDialog} class="modal modal-bottom sm:modal-middle" onclose={() => (pending = null)}>
  <div class="modal-box sm:max-w-md pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:pb-6">
    {#if pending}
      <h3 class="font-bold text-base">
        {pending.kind === 'rotate' ? 'Issue a new key?' : 'Revoke key?'}
      </h3>
      <p class="py-3 text-sm">
        {#if pending.kind === 'rotate'}
          Any existing key for <span class="font-mono">{pending.stationId}</span> stops working
          immediately. The station stays offline until you set the new key on it.
        {:else}
          <span class="font-mono">{pending.stationId}</span> will be unable to send data until you
          issue a new key. Its history is kept.
        {/if}
      </p>
      {#if actionError}
        <div role="alert" class="alert alert-error text-sm py-2.5">
          <span>{actionError}</span>
        </div>
      {/if}
      <div class="modal-action">
        <button type="button" class="btn btn-ghost" onclick={closeConfirm} disabled={actionBusy}>
          Cancel
        </button>
        <button
          type="button"
          class="btn {pending.kind === 'revoke' ? 'btn-error' : 'btn-warning'}"
          onclick={runPending}
          disabled={actionBusy}
        >
          {#if actionBusy}
            <span class="loading loading-spinner loading-sm" aria-hidden="true"></span>
          {/if}
          {pending.kind === 'rotate' ? 'Issue new key' : 'Revoke'}
        </button>
      </div>
    {/if}
  </div>
  <form method="dialog" class="modal-backdrop">
    <button aria-label="Close">close</button>
  </form>
</dialog>

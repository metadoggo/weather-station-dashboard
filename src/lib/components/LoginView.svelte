<script lang="ts">
  interface Props {
    onSuccess: () => void;
  }

  let { onSuccess }: Props = $props();

  let password = $state('');
  let showPassword = $state(false);
  let loading = $state(false);
  let errorMsg = $state('');
  let passwordInput: HTMLInputElement | undefined = $state();

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    errorMsg = '';

    if (!password) {
      errorMsg = 'Please enter the dashboard password.';
      passwordInput?.focus();
      return;
    }

    loading = true;
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password })
      });

      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        errorMsg = data.error || 'Incorrect password. Please try again.';
        passwordInput?.focus();
        return;
      }

      password = '';
      onSuccess();
    } catch {
      errorMsg = 'Could not reach server. Check your connection.';
    } finally {
      loading = false;
    }
  }
</script>

<main class="min-h-dvh flex flex-col items-center justify-center p-4 bg-base-200">
  <div class="card w-full max-w-sm bg-base-100 shadow-xl border border-base-300">
    <div class="card-body gap-5">
      <div class="text-center space-y-1">
        <div class="text-4xl" aria-hidden="true">🌤️</div>
        <h1 class="text-xl font-bold tracking-tight">Weather Station</h1>
        <p class="text-sm text-base-content/70">Sign in to view presence and schedule LED messages</p>
      </div>

      <form onsubmit={handleSubmit} class="space-y-4">
        <div class="flex flex-col gap-1.5">
          <label for="dashboard-password" class="text-sm font-medium">
            Dashboard Password <span aria-hidden="true" class="text-error">*</span>
          </label>
          <div class="join w-full">
            <input
              bind:this={passwordInput}
              id="dashboard-password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              bind:value={password}
              autocomplete="current-password"
              required
              aria-invalid={errorMsg ? 'true' : 'false'}
              aria-describedby={errorMsg ? 'login-error' : undefined}
              placeholder="Enter password"
              class="input input-bordered join-item w-full min-h-12"
            />
            <button
              type="button"
              class="btn btn-outline join-item min-h-12 px-3"
              aria-pressed={showPassword}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              onclick={() => (showPassword = !showPassword)}
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
        </div>

        {#if errorMsg}
          <div id="login-error" role="alert" class="alert alert-error text-sm py-2.5">
            <span>{errorMsg}</span>
          </div>
        {/if}

        <button type="submit" class="btn btn-primary w-full min-h-12 text-base" disabled={loading}>
          {#if loading}
            <span class="loading loading-spinner loading-sm" aria-hidden="true"></span>
            Signing in...
          {:else}
            Sign In
          {/if}
        </button>
      </form>
    </div>
  </div>
</main>

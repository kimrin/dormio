<script lang="ts">
	import { onMount } from 'svelte';
	import {
		GOOGLE_CLIENT_ID, authorizeSleep, prepareGoogleAuthorization, type GoogleSession
	} from '$lib/auth.js';
	import { dateKey, shiftDay, wallTime } from '$lib/calendar.js';
	import { fetchSleep, SessionExpired } from '$lib/google-health.js';
	import type { SleepLog, SleepStage, TimeRange } from '$lib/types.js';

	const JP_DOW = ['日', '月', '火', '水', '木', '金', '土'];

	// Japanese national holidays 2025–2027
	const JP_HOLIDAYS = new Set([
		// 2025
		'2025-01-01','2025-01-13',
		'2025-02-11','2025-02-24',
		'2025-03-20',
		'2025-04-29',
		'2025-05-03','2025-05-04','2025-05-05','2025-05-06',
		'2025-07-21',
		'2025-08-11',
		'2025-09-15','2025-09-23',
		'2025-10-13',
		'2025-11-03','2025-11-24',
		// 2026
		'2026-01-01','2026-01-12',
		'2026-02-11','2026-02-23',
		'2026-03-20',
		'2026-04-29',
		'2026-05-03','2026-05-04','2026-05-05','2026-05-06',
		'2026-07-20',
		'2026-08-11',
		'2026-09-21','2026-09-23',
		'2026-10-12',
		'2026-11-03','2026-11-23',
		// 2027
		'2027-01-01','2027-01-11',
		'2027-02-11','2027-02-23',
		'2027-03-21',
		'2027-04-29',
		'2027-05-03','2027-05-04','2027-05-05',
		'2027-07-19',
		'2027-08-11',
		'2027-09-20','2027-09-23',
		'2027-10-11',
		'2027-11-03','2027-11-23',
	]);

	// Timeline window: fixed 24h per row, [(D-1) 21:00 → D 21:00]
	const WIN_MS = 24 * 3600 * 1000;
	const H = (h: number) => h / 24 * 100; // hours-from-21:00 → %
	const HOUR_MARKERS = [
		{ label: '21', pct: H(0) },
		{ label: '00', pct: H(3) },
		{ label: '03', pct: H(6) },
		{ label: '06', pct: H(9) },
		{ label: '09', pct: H(12) },
		{ label: '12', pct: H(15) },
		{ label: '15', pct: H(18) },
		{ label: '18', pct: H(21) },
		{ label: '21', pct: H(24) },
	];
	const MIDNIGHT_PCT = H(3); // 00:00 is 3h from 21:00

	let today = $state(dateKey(new Date()));
	let period = $state<14 | 28>(14);
	let pageOffset = $state(0);
	let days = $state.raw(new Map<string, SleepLog[]>());
	let loading = $state(false);
	let loadError = $state('');
	let selectedDate = $state<string | null>(null);
	let darkMode = $state(true);
	let session = $state.raw<GoogleSession | null>(null);
	let authReady = $state(false);
	let preparing = $state(Boolean(GOOGLE_CLIENT_ID));
	let connecting = $state(false);
	let authError = $state('');
	let activeRequest: AbortController | undefined;
	let disposed = false;

	const stageStyles: Record<SleepStage, { label: string; color: string }> = {
		deep: { label: 'Deep', color: '#2563eb' },
		light: { label: 'Light', color: '#60a5fa' },
		rem: { label: 'REM', color: '#a855f7' },
		awake: { label: 'Awake', color: '#ef4444' },
		asleep: { label: 'Asleep', color: '#0d9488' },
		restless: { label: 'Restless', color: '#d97706' },
		unknown: { label: 'Stage unavailable', color: '#94a3b8' }
	};

	const firstDay = $derived(shiftDay(today, 1 - pageOffset - period));
	const lastDay = $derived(shiftDay(today, -pageOffset));
	const gridDays = $derived(Array.from({ length: period }, (_, index) => shiftDay(firstDay, index)));
	const gridData = $derived.by(() => {
		const logs = [shiftDay(firstDay, -1), ...gridDays, shiftDay(lastDay, 1)]
			.flatMap((date) => days.get(date) ?? [])
			.sort((a, b) => a.start - b.start);

		return gridDays.map((date) => {
			const start = new Date(`${shiftDay(date, -1)}T21:00:00`).getTime();
			const end = new Date(`${date}T21:00:00`).getTime();
			const sessions = logs.filter((log) => log.start < end && log.end > start);
			return {
				date,
				sessions,
				// A sleep that crosses 21:00 is drawn on both rows and counted on the row it ends on.
				minutesAsleep: sleepTotal(sessions.filter((log) => log.end <= end)),
				segments: sessions.flatMap((log) => {
					const stages = log.segments.length
						? log.segments
						: [{ start: log.start, end: log.end, stage: 'unknown' as const }];
					return stages.flatMap((segment) => position(segment, start, end, segment.stage));
				}),
				awakenings: sessions.flatMap((log) => log.shortAwakenings)
					.flatMap((span) => position(span, start, end, 'awake')),
				outOfBed: sessions.flatMap((log) => log.outOfBed)
					.flatMap((span) => position(span, start, end, 'out-of-bed'))
			};
		});
	});
	const selection = $derived(gridData.find((row) => row.date === selectedDate));

	function position<T>(span: TimeRange, start: number, end: number, kind: T) {
		const from = Math.max(span.start, start);
		const until = Math.min(span.end, end);
		if (until <= from) return [];
		const origin = wallTime(start);
		const left = wallTime(from) - origin;
		const width = wallTime(until) - origin - left;
		return width > 0 ? [{ left: left / WIN_MS * 100, width: width / WIN_MS * 100, kind }] : [];
	}

	function sleepTotal(logs: SleepLog[]): number | null {
		if (!logs.length) return null;
		let total = 0;
		let end = -Infinity;
		for (const log of logs) {
			if (log.minutesAsleep === null || log.start < end) return null;
			total += log.minutesAsleep;
			end = log.end;
		}
		return total;
	}

	function dateLabel(date: string): string {
		const day = new Date(`${date}T12:00:00`).getDay();
		return `${date.slice(5)}（${JP_DOW[day]}）`;
	}

	function dateLabelClass(date: string, hasLog: boolean): string {
		if (date === today) return 'text-indigo-500 dark:text-indigo-400 font-medium';
		if (JP_HOLIDAYS.has(date)) return 'text-red-500 dark:text-red-400';
		const dow = new Date(date + 'T12:00:00').getDay();
		if (dow === 0) return 'text-red-500 dark:text-red-400';
		if (dow === 6) return 'text-blue-500 dark:text-blue-400';
		return hasLog ? 'text-gray-700 dark:text-slate-300' : 'text-gray-400 dark:text-slate-600';
	}

	function formatDuration(minutes: number | null): string {
		if (minutes === null) return '—';
		const h = Math.floor(minutes / 60);
		const m = minutes % 60;
		return h > 0 ? `${h}h ${m}m` : `${m}m`;
	}

	function formatTime(instant: number): string {
		return new Date(instant).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
	}

	function toggleTheme() {
		darkMode = !darkMode;
		document.documentElement.classList.toggle('dark', darkMode);
		try {
			localStorage.setItem('dormio_theme', darkMode ? 'dark' : 'light');
		} catch {
			// Theme still works for the current page when storage is unavailable.
		}
	}

	async function prepareAuth() {
		if (!GOOGLE_CLIENT_ID) return;
		preparing = true;
		authError = '';
		try {
			await prepareGoogleAuthorization();
			authReady = true;
		} catch (error) {
			authError = errorMessage(error);
		} finally {
			preparing = false;
		}
	}

	function errorMessage(error: unknown) {
		return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
	}

	async function connect() {
		connecting = true;
		authError = '';
		try {
			const authorized = await authorizeSleep();
			if (disposed) return;
			today = dateKey(new Date());
			session = authorized;
			await loadData();
		} catch (error) {
			authError = errorMessage(error);
		} finally {
			connecting = false;
		}
	}

	async function loadData(refresh = false) {
		if (!session) return;
		if (session.expiresAt <= Date.now()) {
			expireSession();
			return;
		}

		// Include the neighboring midnights so sessions crossing the 21:00 boundary can be drawn.
		const range = [shiftDay(firstDay, -1), ...gridDays, shiftDay(lastDay, 1)];
		const needed = range.filter((day) => refresh || !days.has(day));
		if (!needed.length) return;
		const from = needed[0];
		const until = shiftDay(needed[needed.length - 1], 1);
		const request = new AbortController();
		activeRequest?.abort();
		activeRequest = request;
		loading = true;
		loadError = '';

		try {
			const logs = await fetchSleep(session, from, until, request.signal);
			if (request.signal.aborted) return;
			const nextDays = new Map(days);
			for (const day of range) {
				if (day >= from && day < until) nextDays.set(day, []);
			}
			for (const log of logs) {
				const day = dateKey(new Date(log.end));
				if (day >= from && day < until) nextDays.get(day)?.push(log);
			}
			days = nextDays;
		} catch (error) {
			if (request.signal.aborted) return;
			if (error instanceof SessionExpired) expireSession();
			else loadError = errorMessage(error);
		} finally {
			if (activeRequest === request) {
				loading = false;
				activeRequest = undefined;
			}
		}
	}

	function showPeriod(nextOffset: number, nextPeriod = period) {
		pageOffset = nextOffset;
		period = nextPeriod;
		selectedDate = null;
		loadError = '';
		void loadData();
	}

	function disconnect() {
		activeRequest?.abort();
		activeRequest = undefined;
		session = null;
		days = new Map();
		selectedDate = null;
		pageOffset = 0;
		loading = false;
		loadError = '';
	}

	function expireSession() {
		disconnect();
		authError = 'Your Google session expired. Connect again to continue.';
	}

	onMount(() => {
		try {
			localStorage.removeItem('dormio_token');
			localStorage.removeItem('dormio_pkce_verifier');
			darkMode = localStorage.getItem('dormio_theme') !== 'light';
		} catch {
			// A storage restriction does not prevent Google authorization.
		}
		document.documentElement.classList.toggle('dark', darkMode);
		void prepareAuth();
		return () => {
			disposed = true;
			activeRequest?.abort();
		};
	});
</script>

<div class="mx-auto max-w-5xl px-4 py-6">
	<!-- Header -->
	<header class="mb-6 flex items-center justify-between">
		<h1 class="text-2xl font-bold tracking-tight text-gray-900 dark:text-slate-100">dormio</h1>
		<div class="flex items-center gap-2">
			<button
				onclick={toggleTheme}
				class="rounded-lg bg-gray-200 dark:bg-slate-800 px-3 py-1.5 text-sm text-gray-600 dark:text-slate-400 hover:bg-gray-300 dark:hover:bg-slate-700"
				aria-label="Toggle theme"
			>
				{#if darkMode}☀️{:else}🌙{/if}
			</button>
			{#if session}
				<button onclick={disconnect} class="rounded-lg bg-gray-200 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-300 dark:bg-slate-800 dark:text-slate-300">
					Disconnect
				</button>
			{/if}
		</div>
	</header>

	{#if !session}
		<div class="flex min-h-[60vh] flex-col items-center justify-center text-center">
			<div class="mb-6 text-6xl">🌙</div>
			<h2 class="mb-2 text-xl font-semibold text-gray-800 dark:text-slate-200">Sleep Calendar</h2>
			<p class="mb-6 max-w-sm text-gray-600 dark:text-slate-400">
				Connect Google Health to see your sleep sessions and stages.
			</p>
			{#if !GOOGLE_CLIENT_ID}
				<p class="text-sm text-gray-600 dark:text-slate-400">Google Health is not configured for this site.</p>
			{:else}
				{#if authError}
					<p role="alert" class="mb-4 text-sm text-red-600 dark:text-red-400">{authError}</p>
				{/if}
				<button
					onclick={authReady ? connect : prepareAuth}
					disabled={preparing || connecting}
					class="rounded-xl bg-indigo-600 px-6 py-3 font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
				>
					{preparing ? 'Loading Google authorization…' : connecting ? 'Connecting…' : authReady ? 'Connect Google Health' : 'Retry Google authorization'}
				</button>
			{/if}
		</div>
	{:else}
		<div class="grid grid-cols-1 gap-6 lg:grid-cols-3">
			<!-- Timeline panel -->
			<div class="lg:col-span-2">
				<!-- Controls -->
				<div class="mb-4 flex items-center gap-2">
					<button
						onclick={() => showPeriod(0, 14)}
						disabled={loading}
						class="rounded-lg px-4 py-1.5 text-sm font-medium transition-colors
							{period === 14 ? 'bg-indigo-600 text-white' : 'bg-gray-200 dark:bg-slate-800 text-gray-600 dark:text-slate-400 hover:bg-gray-300 dark:hover:bg-slate-700'}"
					>
						2 weeks
					</button>
					<button
						onclick={() => showPeriod(0, 28)}
						disabled={loading}
						class="rounded-lg px-4 py-1.5 text-sm font-medium transition-colors
							{period === 28 ? 'bg-indigo-600 text-white' : 'bg-gray-200 dark:bg-slate-800 text-gray-600 dark:text-slate-400 hover:bg-gray-300 dark:hover:bg-slate-700'}"
					>
						4 weeks
					</button>
					<div class="ml-auto flex items-center gap-1">
						<button onclick={() => loadData(true)} disabled={loading} class="rounded-lg bg-gray-200 px-3 py-1.5 text-sm text-gray-600 dark:bg-slate-800 dark:text-slate-400">
							Refresh
						</button>
						<button
							onclick={() => showPeriod(pageOffset + period)}
							disabled={loading}
							aria-label="Previous period"
							class="rounded-lg bg-gray-200 dark:bg-slate-800 px-3 py-1.5 text-sm text-gray-600 dark:text-slate-400 hover:bg-gray-300 dark:hover:bg-slate-700"
						>
							◀
						</button>
						<button
							onclick={() => showPeriod(Math.max(0, pageOffset - period))}
							disabled={loading || pageOffset === 0}
							aria-label="Next period"
							class="rounded-lg bg-gray-200 dark:bg-slate-800 px-3 py-1.5 text-sm text-gray-600 dark:text-slate-400 hover:bg-gray-300 dark:hover:bg-slate-700 disabled:opacity-30"
						>
							▶
						</button>
					</div>
				</div>

				{#if loading}
					<div role="status" class="flex h-64 items-center justify-center">
						<span class="sr-only">Loading sleep data</span>
						<div class="h-8 w-8 animate-spin rounded-full border-4 border-indigo-500 border-t-transparent"></div>
					</div>
				{:else if loadError}
					<div role="alert" class="rounded-xl bg-red-50 dark:bg-red-900/30 p-4 text-center text-sm text-red-600 dark:text-red-400">
						{loadError}
						<button onclick={() => loadData(true)} class="ml-2 underline">Retry</button>
					</div>
				{:else}
					<!-- Hour axis header -->
					<div class="mb-1 flex items-end gap-2">
						<div class="w-28 shrink-0"></div>
						<div class="relative h-4 flex-1">
							{#each HOUR_MARKERS as { label, pct }}
								<span
									class="absolute -translate-x-1/2 text-[10px] text-gray-400 dark:text-slate-500"
									style="left:{pct}%">{label}</span
								>
							{/each}
						</div>
						<div class="w-14 shrink-0"></div>
					</div>

					<!-- Day rows -->
					<div class="space-y-0.5">
						{#each gridData as { date, sessions, minutesAsleep, segments, awakenings, outOfBed } (date)}
							{@const isSelected = selectedDate === date}
							{@const hasSleep = sessions.length > 0}

							<button
								onclick={() => { selectedDate = isSelected ? null : date; }}
								disabled={!hasSleep}
								aria-pressed={isSelected}
								class="flex w-full items-center gap-2 rounded-lg px-1 py-1 transition-colors
									{isSelected ? 'bg-indigo-100 dark:bg-indigo-900/40 ring-1 ring-indigo-400 dark:ring-indigo-600' : hasSleep ? 'hover:bg-gray-100 dark:hover:bg-slate-800/60' : ''}
									{hasSleep ? 'cursor-pointer' : 'cursor-default'}"
							>
								<span class="w-28 shrink-0 text-left text-sm tabular-nums {dateLabelClass(date, hasSleep)}">
									{dateLabel(date)}
								</span>

								<div class="relative h-7 flex-1 overflow-hidden rounded bg-gray-200 dark:bg-slate-800/60">
									{#each HOUR_MARKERS as { pct }}
										<div class="absolute inset-y-0 w-px bg-gray-300/80 dark:bg-slate-700/60" style="left:{pct}%"></div>
									{/each}
									<div class="absolute inset-y-0 w-px bg-gray-400 dark:bg-slate-500" style="left:{MIDNIGHT_PCT}%"></div>
									{#each segments as segment}
										<span class="absolute inset-y-0" style:left={`${segment.left}%`} style:width={`${segment.width}%`} style:background={stageStyles[segment.kind].color}></span>
									{/each}
									{#each awakenings as segment}
										<span title="Short awakening" class="absolute top-0 h-1.5 min-w-px bg-rose-400" style:left={`${segment.left}%`} style:width={`${segment.width}%`}></span>
									{/each}
									{#each outOfBed as segment}
										<span title="Out of bed" class="absolute bottom-0 h-1.5 min-w-px bg-amber-300" style:left={`${segment.left}%`} style:width={`${segment.width}%`}></span>
									{/each}
								</div>

								<span class="w-14 shrink-0 text-right text-sm tabular-nums {hasSleep ? 'text-gray-700 dark:text-slate-300' : 'text-gray-300 dark:text-slate-700'}">
									{formatDuration(minutesAsleep)}
								</span>
							</button>
						{/each}
					</div>

					<!-- Legend -->
					<div class="mt-4 flex flex-wrap gap-4">
						{#each Object.values(stageStyles) as { label, color }}
							<div class="flex items-center gap-1.5">
								<div class="h-3 w-3 rounded-sm" style:background={color}></div>
								<span class="text-xs text-gray-500 dark:text-slate-400">{label}</span>
							</div>
						{/each}
						<div class="flex items-center gap-1.5 text-xs text-gray-500 dark:text-slate-400">
							<span class="h-1.5 w-3 rounded-sm bg-rose-400"></span>Short awakening
						</div>
						<div class="flex items-center gap-1.5 text-xs text-gray-500 dark:text-slate-400">
							<span class="h-1.5 w-3 rounded-sm bg-amber-300"></span>Out of bed
						</div>
					</div>
				{/if}
			</div>

			<div class="lg:col-span-1">
				{#if selection?.sessions.length}
					<div class="rounded-xl bg-gray-100 p-5 dark:bg-slate-800">
						<h3 class="mb-4 font-semibold text-gray-800 dark:text-slate-200">
							{new Date(selection.date + 'T12:00:00').toLocaleDateString([], {
								weekday: 'long', month: 'short', day: 'numeric'
							})}
						</h3>
						{#each selection.sessions as log (log.id)}
							{@const stageTotal = log.stageMinutes.reduce((sum, entry) => sum + entry.minutes, 0)}
							<div class="border-t border-gray-200 py-3 first:border-0 dark:border-slate-700">
								<h4 class="text-sm font-semibold text-gray-800 dark:text-slate-200">
									{log.main ? 'Main sleep' : log.nap ? 'Nap' : 'Sleep session'}
								</h4>
								<p class="mb-3 text-sm text-gray-600 dark:text-slate-400">
									{formatTime(log.start)} → {formatTime(log.end)}
								</p>
								{#if log.processing}
									<p class="mb-3 text-sm text-gray-600 dark:text-slate-400">Sleep stages are still processing.</p>
								{:else if stageTotal > 0}
									<div class="mb-3 space-y-2">
										{#each log.stageMinutes as { stage, minutes }}
											<div>
												<div class="flex justify-between text-xs text-gray-600 dark:text-slate-400">
													<span>{stageStyles[stage].label}</span><span>{formatDuration(minutes)}</span>
												</div>
												<div class="mt-1 h-1.5 overflow-hidden rounded-full bg-gray-200 dark:bg-slate-700">
													<div class="h-full rounded-full" style:width={`${minutes / stageTotal * 100}%`} style:background={stageStyles[stage].color}></div>
												</div>
											</div>
										{/each}
									</div>
								{:else if !log.segments.length}
									<p class="mb-3 text-sm text-gray-600 dark:text-slate-400">Sleep stages are unavailable.</p>
								{/if}
								<dl class="grid grid-cols-2 gap-2 text-sm text-gray-800 dark:text-slate-200">
									<div>
										<dt class="text-xs text-gray-500 dark:text-slate-400">Total sleep</dt>
										<dd>{formatDuration(log.minutesAsleep)}</dd>
									</div>
									<div>
										<dt class="text-xs text-gray-500 dark:text-slate-400">Sleep period</dt>
										<dd>{formatDuration(log.minutesInSleepPeriod)}</dd>
									</div>
									<div>
										<dt class="text-xs text-gray-500 dark:text-slate-400">Awake</dt>
										<dd>{formatDuration(log.minutesAwake)}</dd>
									</div>
									{#if log.shortAwakenings.length}
										<div>
											<dt class="text-xs text-gray-500 dark:text-slate-400">Short awakenings</dt>
											<dd>{log.shortAwakenings.length}</dd>
										</div>
									{/if}
									{#if log.outOfBed.length}
										<div>
											<dt class="text-xs text-gray-500 dark:text-slate-400">Out of bed segments</dt>
											<dd>{log.outOfBed.length}</dd>
										</div>
									{/if}
								</dl>
							</div>
						{/each}
					</div>
				{:else}
					<div class="rounded-xl bg-gray-50 p-5 text-center text-sm text-gray-500 dark:bg-slate-800/40 dark:text-slate-400">
						Select a day to see details.
					</div>
				{/if}
			</div>
		</div>
	{/if}
</div>

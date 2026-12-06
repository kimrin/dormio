import type { GoogleSession } from './auth.js';
import type { SleepLog, SleepStage, TimeRange } from './types.js';

const SLEEP_ENDPOINT = 'https://health.googleapis.com/v4/users/me/dataTypes/sleep/dataPoints';

interface ApiInterval {
	startTime?: string;
	endTime?: string;
}

interface ApiStage extends ApiInterval {
	type?: string;
}

interface ApiSleep {
	interval?: ApiInterval;
	metadata?: {
		mainSleep?: boolean;
		nap?: boolean;
		processed?: boolean;
	};
	stages?: ApiStage[];
	shortAwakenings?: ApiInterval[];
	outOfBedSegments?: ApiInterval[];
	summary?: {
		minutesAsleep?: string;
		minutesAwake?: string;
		minutesInSleepPeriod?: string;
		stagesSummary?: { type?: string; minutes?: string }[];
	};
}

interface ApiDataPoint {
	name?: string;
	sleep?: ApiSleep;
}

interface SleepPage {
	dataPoints?: ApiDataPoint[];
	nextPageToken?: string;
}

export class SessionExpired extends Error {}

function interval(value?: ApiInterval): TimeRange | null {
	if (!value?.startTime || !value.endTime) return null;
	const start = Date.parse(value.startTime);
	const end = Date.parse(value.endTime);
	return Number.isFinite(start) && Number.isFinite(end) && end > start ? { start, end } : null;
}

function minutes(value: string | undefined): number | null {
	if (value === undefined || !/^\d+$/.test(value)) return null;
	const parsed = Number(value);
	return Number.isSafeInteger(parsed) ? parsed : null;
}

function stage(type: string | undefined): SleepStage {
	switch (type) {
		case 'DEEP': return 'deep';
		case 'LIGHT': return 'light';
		case 'REM': return 'rem';
		case 'AWAKE': return 'awake';
		case 'ASLEEP': return 'asleep';
		case 'RESTLESS': return 'restless';
		default: return 'unknown';
	}
}

function normalize({ name, sleep }: ApiDataPoint): SleepLog | null {
	if (!sleep) return null;
	const range = interval(sleep.interval);
	if (!range) return null;
	const summary = sleep.summary;
	const segments = (sleep.stages ?? []).flatMap((value) => {
		const span = interval(value);
		return span ? [{ ...span, stage: stage(value.type) }] : [];
	});

	return {
		...range,
		id: name || `${range.start}/${range.end}`,
		main: sleep.metadata?.mainSleep === true,
		nap: sleep.metadata?.nap === true,
		processing: sleep.metadata?.processed === false,
		segments,
		shortAwakenings: (sleep.shortAwakenings ?? []).map(interval).filter((v) => v !== null),
		outOfBed: (sleep.outOfBedSegments ?? []).map(interval).filter((v) => v !== null),
		stageMinutes: (summary?.stagesSummary ?? []).flatMap((value) => {
			const amount = minutes(value.minutes);
			return amount === null ? [] : [{ stage: stage(value.type), minutes: amount }];
		}),
		minutesAsleep: minutes(summary?.minutesAsleep),
		minutesAwake: minutes(summary?.minutesAwake),
		minutesInSleepPeriod: minutes(summary?.minutesInSleepPeriod)
	};
}

export async function fetchSleep(
	session: GoogleSession,
	fromDay: string,
	untilDay: string,
	signal: AbortSignal
): Promise<SleepLog[]> {
	// Filter by absolute instants at the calendar's local midnight boundaries.
	const from = new Date(`${fromDay}T00:00:00`).toISOString();
	const until = new Date(`${untilDay}T00:00:00`).toISOString();
	const url = new URL(SLEEP_ENDPOINT);
	url.searchParams.set('filter', `sleep.interval.end_time >= "${from}" AND sleep.interval.end_time < "${until}"`);
	url.searchParams.set('pageSize', '25');

	const logs = new Map<string, SleepLog>();
	const seenTokens = new Set<string>();

	while (true) {
		if (session.expiresAt <= Date.now()) throw new SessionExpired();
		let result: Response;
		try {
			result = await fetch(url, {
				headers: { Authorization: `Bearer ${session.accessToken}` },
				cache: 'no-store',
				signal
			});
		} catch (error) {
			if (signal.aborted) throw error;
			throw new Error('Could not reach Google Health. Please try again.');
		}

		if (result.status === 401) throw new SessionExpired();
		if (result.status === 403) throw new Error('Google Health denied access. Check the account and app permissions.');
		if (result.status === 429) throw new Error('Google Health is receiving too many requests. Try again in a moment.');
		if (!result.ok) throw new Error(`Google Health could not load sleep data (${result.status}).`);

		const page: SleepPage = await result.json();
		for (const point of page.dataPoints ?? []) {
			const log = normalize(point);
			if (log) logs.set(log.id, log);
		}

		const next = page.nextPageToken;
		if (!next) return [...logs.values()].sort((a, b) => a.start - b.start);
		if (seenTokens.has(next)) throw new Error('Google Health returned a repeated page token.');
		seenTokens.add(next);
		url.searchParams.set('pageToken', next);
	}
}

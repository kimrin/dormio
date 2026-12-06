export type SleepStage = 'deep' | 'light' | 'rem' | 'awake' | 'asleep' | 'restless' | 'unknown';

export interface TimeRange {
	start: number;
	end: number;
}

export interface SleepSegment extends TimeRange {
	stage: SleepStage;
}

export interface SleepLog extends TimeRange {
	id: string;
	main: boolean;
	nap: boolean;
	processing: boolean;
	segments: SleepSegment[];
	shortAwakenings: TimeRange[];
	outOfBed: TimeRange[];
	stageMinutes: { stage: SleepStage; minutes: number }[];
	minutesAsleep: number | null;
	minutesAwake: number | null;
	minutesInSleepPeriod: number | null;
}

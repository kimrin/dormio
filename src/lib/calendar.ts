// Date keys and the timeline use the browser's local time zone.
export function dateKey(date: Date): string {
	const month = String(date.getMonth() + 1).padStart(2, '0');
	const day = String(date.getDate()).padStart(2, '0');
	return `${date.getFullYear()}-${month}-${day}`;
}

export function shiftDay(day: string, offset: number): string {
	const date = new Date(`${day}T12:00:00`);
	date.setDate(date.getDate() + offset);
	return dateKey(date);
}

// Put local wall times on a uniform 24-hour axis; elapsed durations come from the API.
export function wallTime(instant: number): number {
	return instant - new Date(instant).getTimezoneOffset() * 60_000;
}

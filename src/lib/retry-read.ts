/** Reads that fill a form's choices (the services' settings, the fleet's GPUs) failed once and stayed failed: the
 *  catch set an empty list, so New experiment / Add versions showed only AMD 8060S and no memory-share setting until
 *  the page was reloaded (round 16, Xinyi 4). A failed read now tries again, a little later each time. */
export const RETRY_DELAYS_MS: readonly number[] = [1500, 4000, 9000];

/** How long to wait before try number `failed + 1`, or null once the delays run out. `failed` = reads that failed so far. */
export function nextDelay(failed: number, delays: readonly number[] = RETRY_DELAYS_MS): number | null {
	return failed >= 1 && failed <= delays.length ? delays[failed - 1] : null;
}

/** `read()`, again after each failure on the schedule; the last error is thrown when the schedule is spent or `live()`
 *  says nobody is waiting any more (the form closed). */
export async function retryRead<T>(read: () => Promise<T>, live: () => boolean = () => true, delays: readonly number[] = RETRY_DELAYS_MS): Promise<T> {
	for (let failed = 0; ; ) {
		try { return await read(); } catch (e) {
			failed += 1;
			const wait = nextDelay(failed, delays);
			if (wait == null || !live()) throw e;
			await new Promise((r) => setTimeout(r, wait));
			if (!live()) throw e;
		}
	}
}

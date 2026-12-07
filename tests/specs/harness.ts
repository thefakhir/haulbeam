// A very small spec harness. Specs call describe/it/expect; tests/lune/runner.luau reads the
// results after the spec module has run and exits non-zero if anything failed.

interface Result {
	name: string;
	ok: boolean;
	message?: string;
}

const results = new Array<Result>();

export function describe(group: string, body: (it: (name: string, fn: () => void) => void) => void) {
	body((name, fn) => {
		const [ok, err] = pcall(fn);
		results.push({ name: `${group} > ${name}`, ok, message: ok ? undefined : tostring(err) });
	});
}

export function expect<T>(actual: T) {
	return {
		toBe(expected: T) {
			if (actual !== expected) {
				error(`expected ${tostring(expected)}, got ${tostring(actual)}`, 2);
			}
		},
	};
}

/** Called by the Lune runner: returns every result recorded so far. */
export function getResults(): ReadonlyArray<Result> {
	return results;
}

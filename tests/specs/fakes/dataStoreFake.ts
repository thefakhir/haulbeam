// An in-memory DataStore for specs (PLAN 3.2): GetAsync, SetAsync and UpdateAsync with a
// transform that may run more than once, plus two failure modes:
// - failNext: the next call throws without writing (a throttle or outage);
// - writeThenThrowNext: the next write lands, then the call throws (the write may still have
//   landed [DOC]), so callers must treat an error as UNKNOWN, not as failure.
import { deepCopy } from "shared/profile/schema";

export class DataStoreFake {
	private readonly values = new Map<string, unknown>();
	failNext = false;
	writeThenThrowNext = false;
	/** How many times UpdateAsync ran a transform (it may re-run them). */
	transformRuns = 0;
	writes = 0;

	GetAsync(key: string): unknown {
		this.maybeFail();
		return deepCopy(this.values.get(key));
	}

	SetAsync(key: string, value: unknown): void {
		this.maybeFail();
		this.write(key, value);
	}

	/** Runs transform on a copy of the current value; undefined from transform cancels the write. */
	UpdateAsync(key: string, transform: (old: unknown) => unknown): unknown {
		this.maybeFail();
		this.transformRuns += 1;
		const result = transform(deepCopy(this.values.get(key)));
		if (result === undefined) return deepCopy(this.values.get(key));
		this.write(key, result);
		return deepCopy(result);
	}

	/** Reads the stored value directly, for assertions. */
	peek(key: string): unknown {
		return deepCopy(this.values.get(key));
	}

	private write(key: string, value: unknown): void {
		this.values.set(key, deepCopy(value));
		this.writes += 1;
		if (this.writeThenThrowNext) {
			this.writeThenThrowNext = false;
			error("DataStoreFake: write landed, then the call failed");
		}
	}

	private maybeFail(): void {
		if (this.failNext) {
			this.failNext = false;
			error("DataStoreFake: request failed");
		}
	}
}

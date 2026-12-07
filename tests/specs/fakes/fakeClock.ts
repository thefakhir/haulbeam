// A Clock that only moves when a spec moves it.
import { Clock } from "shared/clock";

export class FakeClock implements Clock {
	constructor(private t = 0) {}

	now(): number {
		return this.t;
	}

	advance(seconds: number): void {
		this.t += seconds;
	}

	set(t: number): void {
		this.t = t;
	}
}

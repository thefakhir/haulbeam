// PolicyGate fails closed (slice 13): with PolicyService stubbed to throw, to return nothing,
// to leave out a field or to give it a non-boolean, every capability is false; while the fetch
// is pending it is false too. A good answer grants exactly what its fields say. The fetch tries
// once and retries 3 times with backoff, and stops when the player has left.
// Slice 16b: contentSharing (IsContentSharingAllowed) follows the same rules, and each field grants
// only its own capability.
// Run: scripts/test-file.sh tests/specs/policyGate.spec.ts
import {
	FAILED,
	GateState,
	PENDING,
	POLICY_CAPABILITIES,
	POLICY_RETRY_DELAYS,
	allows,
	capsFromPolicy,
	denyAll,
	fetchGateState,
} from "shared/policy/gate";
import { describe, expect } from "./harness";

function fetchWith(fetch: () => unknown, stillWanted: () => boolean = () => true) {
	const waits = new Array<number>();
	let calls = 0;
	const state = fetchGateState({
		fetch: () => {
			calls += 1;
			return fetch();
		},
		wait: (s) => {
			waits.push(s);
		},
		stillWanted,
	});
	return { state, waits, calls: () => calls };
}

describe("PolicyGate fails closed", (it) => {
	it("denies everything while pending, after a failure and with no state", () => {
		for (const cap of POLICY_CAPABILITIES) {
			expect(allows(PENDING, cap)).toBe(false);
			expect(allows(FAILED, cap)).toBe(false);
			expect(allows(undefined, cap)).toBe(false);
		}
	});
	it("a service that always throws: 4 tries (3 retries with backoff), then deny all", () => {
		const r = fetchWith(() => error("PolicyService is down"));
		expect(r.state.kind).toBe("failed");
		expect(r.calls()).toBe(4);
		expect(r.waits.size()).toBe(POLICY_RETRY_DELAYS.size());
		expect(r.waits[0]).toBe(1);
		expect(r.waits[2]).toBe(4);
		expect(allows(r.state, "endlessFeed")).toBe(false);
	});
	it("a service that returns nothing or a non-table: deny all", () => {
		expect(fetchWith(() => undefined).state.kind).toBe("failed");
		expect(fetchWith(() => "yes").state.kind).toBe("failed");
		expect(fetchWith(() => true).state.kind).toBe("failed");
	});
	it("a missing or non-boolean field grants nothing", () => {
		expect(allows(fetchWith(() => ({})).state, "endlessFeed")).toBe(false);
		expect(allows(fetchWith(() => ({ IsEndlessContentLoadAllowed: "true" })).state, "endlessFeed")).toBe(false);
		expect(allows(fetchWith(() => ({ IsEndlessContentLoadAllowed: 1 })).state, "endlessFeed")).toBe(false);
	});
	it("a field that says no denies", () => {
		const r = fetchWith(() => ({ IsEndlessContentLoadAllowed: false }));
		expect(r.state.kind).toBe("ready");
		expect(allows(r.state, "endlessFeed")).toBe(false);
	});
	it("a field that says yes allows, and only that capability", () => {
		const r = fetchWith(() => ({ IsEndlessContentLoadAllowed: true, IsPaidItemTradingAllowed: true }));
		expect(allows(r.state, "endlessFeed")).toBe(true);
		expect(r.calls()).toBe(1);
		expect(r.waits.size()).toBe(0);
	});
	it("recovers on a retry", () => {
		let n = 0;
		const r = fetchWith(() => {
			n += 1;
			if (n < 3) error("busy");
			return { IsEndlessContentLoadAllowed: true };
		});
		expect(allows(r.state, "endlessFeed")).toBe(true);
		expect(r.calls()).toBe(3);
	});
	it("stops retrying once the player has left, and denies", () => {
		let tries = 0;
		const r = fetchWith(
			() => error("down"),
			() => {
				tries += 1;
				return tries <= 1;
			},
		);
		expect(r.state.kind).toBe("failed");
		expect(r.calls()).toBe(1);
	});
	it("denyAll and capsFromPolicy of garbage are all false", () => {
		const caps = [denyAll(), capsFromPolicy(undefined), capsFromPolicy(5), capsFromPolicy({ IsEndlessContentLoadAllowed: undefined })];
		for (const c of caps) for (const cap of POLICY_CAPABILITIES) expect(c[cap]).toBe(false);
	});
	it("a ready state built by hand still needs the field to be exactly true", () => {
		const s: GateState = { kind: "ready", caps: denyAll() };
		expect(allows(s, "endlessFeed")).toBe(false);
	});
	it("contentSharing: pending, failed, missing and non-boolean deny; true allows", () => {
		expect(allows(PENDING, "contentSharing")).toBe(false);
		expect(allows(FAILED, "contentSharing")).toBe(false);
		expect(allows(fetchWith(() => ({})).state, "contentSharing")).toBe(false);
		expect(allows(fetchWith(() => ({ IsContentSharingAllowed: "true" })).state, "contentSharing")).toBe(false);
		expect(allows(fetchWith(() => ({ IsContentSharingAllowed: false })).state, "contentSharing")).toBe(false);
		expect(allows(fetchWith(() => ({ IsContentSharingAllowed: true })).state, "contentSharing")).toBe(true);
		expect(allows(fetchWith(() => error("down")).state, "contentSharing")).toBe(false);
	});
	it("each field grants only its own capability", () => {
		const share = fetchWith(() => ({ IsContentSharingAllowed: true })).state;
		expect(allows(share, "contentSharing")).toBe(true);
		expect(allows(share, "endlessFeed")).toBe(false);
		const feed = fetchWith(() => ({ IsEndlessContentLoadAllowed: true })).state;
		expect(allows(feed, "endlessFeed")).toBe(true);
		expect(allows(feed, "contentSharing")).toBe(false);
	});
});

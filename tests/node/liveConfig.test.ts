// The edit step of scripts/ops-config.sh (tools/liveConfig.ts): each change, the checks that keep
// a malformed or dangerous value out of Config_v1, and the unfreeze tickets.
// Run: scripts/test-file.sh tests/node/liveConfig.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	UNFREEZE_TICKET_MAX_AGE_SECONDS,
	applyEdit,
	describeConfig,
	parseEditArgs,
	readCurrent,
	validateStored,
} from "../../tools/liveConfig";

const OPTS = { now: 1_800_000_000, contentVersion: 3, flagNames: ["debug.grant", "debug.resetme"] };

describe("liveConfig edit", () => {
	it("starts from an empty config when the entry is absent", () => {
		const next = applyEdit(undefined, { kind: "flag", name: "debug.grant", value: false }, OPTS);
		assert.deepEqual(next.flags, { "debug.grant": false });
		assert.equal(next.minContentVersion, 0);
		assert.deepEqual(next.unfreeze, []);
		assert.equal(next.rev, 1);
		assert.equal(next.updatedAt, new Date(OPTS.now * 1000).toISOString());
	});
	it("sets, then clears a flag override, bumping rev each time", () => {
		const a = applyEdit(undefined, { kind: "flag", name: "debug.grant", value: true }, OPTS);
		const b = applyEdit(a, { kind: "flag", name: "debug.grant", value: "default" }, OPTS);
		assert.deepEqual(b.flags, {});
		assert.equal(b.rev, 2);
	});
	it("refuses an unknown flag", () => {
		assert.throws(() => applyEdit(undefined, { kind: "flag", name: "nope", value: true }, OPTS), /unknown flag/);
	});
	it("keeps unknown keys and flags another checkout wrote", () => {
		const current = { flags: { "weather.enabled": false }, antiCheat: { x: 1 }, rev: 4 };
		const next = applyEdit(current, { kind: "flag", name: "debug.grant", value: false }, OPTS);
		assert.equal(next.flags["weather.enabled"], false);
		assert.deepEqual(next["antiCheat"], { x: 1 });
		assert.equal(next.rev, 5);
	});
	it("sets minContentVersion up to this checkout's CONTENT_VERSION, never above", () => {
		const RAISE = { ...OPTS, confirmRaise: true };
		assert.equal(applyEdit(undefined, { kind: "minContentVersion", value: 3 }, RAISE).minContentVersion, 3);
		assert.throws(() => applyEdit(undefined, { kind: "minContentVersion", value: 4 }, RAISE), /above this checkout/);
	});
	it("refuses a raise without the published confirmation, but lowers freely", () => {
		assert.throws(() => applyEdit(undefined, { kind: "minContentVersion", value: 2 }, OPTS), /--published/);
		assert.throws(() => applyEdit({ minContentVersion: 1 }, { kind: "minContentVersion", value: 2 }, OPTS), /--published/);
		assert.equal(applyEdit({ minContentVersion: 2 }, { kind: "minContentVersion", value: 2 }, OPTS).minContentVersion, 2);
		assert.equal(applyEdit({ minContentVersion: 2 }, { kind: "minContentVersion", value: 0 }, OPTS).minContentVersion, 0);
	});
	it("clears a stored override this checkout does not know, but never sets one", () => {
		const current = { flags: { "weather.enabled": false } };
		assert.deepEqual(applyEdit(current, { kind: "flag", name: "weather.enabled", value: "default" }, OPTS).flags, {});
		assert.throws(() => applyEdit(current, { kind: "flag", name: "weather.enabled", value: true }, OPTS), /unknown flag/);
		assert.throws(() => applyEdit(undefined, { kind: "flag", name: "weather.enabled", value: "default" }, OPTS), /unknown flag/);
	});
	it("drops unfreeze tickets older than the game's maximum age", () => {
		const current = {
			unfreeze: [
				{ userId: 1, ticket: OPTS.now - UNFREEZE_TICKET_MAX_AGE_SECONDS - 1 },
				{ userId: 2, ticket: OPTS.now - UNFREEZE_TICKET_MAX_AGE_SECONDS },
			],
		};
		const next = applyEdit(current, { kind: "flag", name: "debug.grant", value: true }, OPTS);
		assert.deepEqual(next.unfreeze, [{ userId: 2, ticket: OPTS.now - UNFREEZE_TICKET_MAX_AGE_SECONDS }]);
	});
	it("refuses to edit when the store is ahead of this checkout", () => {
		assert.throws(
			() => applyEdit({ minContentVersion: 9 }, { kind: "flag", name: "debug.grant", value: true }, OPTS),
			/up to date/,
		);
	});
	it("issues an unfreeze ticket from the clock, always above the last one", () => {
		const a = applyEdit(undefined, { kind: "unfreeze", userId: 42 }, OPTS);
		assert.deepEqual(a.unfreeze, [{ userId: 42, ticket: OPTS.now }]);
		const b = applyEdit(a, { kind: "unfreeze", userId: 42 }, OPTS);
		assert.deepEqual(b.unfreeze, [{ userId: 42, ticket: OPTS.now + 1 }]);
		const c = applyEdit(b, { kind: "unfreezeRemove", userId: 42 }, OPTS);
		assert.deepEqual(c.unfreeze, []);
	});
	it("refuses a malformed stored value", () => {
		assert.throws(() => applyEdit({ unfreeze: "x" }, { kind: "unfreeze", userId: 1 }, OPTS), /unfreeze is not a list/);
		assert.throws(() => applyEdit([1], { kind: "unfreeze", userId: 1 }, OPTS), /not a JSON object/);
	});
	it("reads the current value without changing it", () => {
		const cur = readCurrent({ flags: { "debug.grant": true }, rev: 2 }, OPTS);
		assert.equal(cur.rev, 2);
		assert.equal(cur.flags["debug.grant"], true);
	});
});

describe("liveConfig validate", () => {
	it("accepts a well-formed value", () => {
		assert.deepEqual(
			validateStored({ flags: { "debug.grant": false }, minContentVersion: 1, unfreeze: [{ userId: 5, ticket: 9 }], rev: 1 }, OPTS),
			[],
		);
	});
	it("lists every problem", () => {
		const errors = validateStored({ flags: { "debug.grant": "no" }, minContentVersion: -1, unfreeze: [{ userId: 0, ticket: 1 }] }, OPTS);
		assert.equal(errors.length, 3);
	});
});

describe("liveConfig arguments", () => {
	it("parses each change", () => {
		assert.deepEqual(parseEditArgs(["flag", "debug.grant", "off"]), { kind: "flag", name: "debug.grant", value: false });
		assert.deepEqual(parseEditArgs(["min-content-version", "2"]), { kind: "minContentVersion", value: 2 });
		assert.deepEqual(parseEditArgs(["unfreeze", "123"]), { kind: "unfreeze", userId: 123 });
		assert.deepEqual(parseEditArgs(["unfreeze-remove", "123"]), { kind: "unfreezeRemove", userId: 123 });
	});
	it("refuses bad words", () => {
		assert.throws(() => parseEditArgs(["flag", "debug.grant", "maybe"]));
		assert.throws(() => parseEditArgs(["unfreeze", "-3"]));
		assert.throws(() => parseEditArgs(["min-content-version", "1.5"]));
		assert.throws(() => parseEditArgs(["delete-everything"]));
	});
	it("describes an absent and a set config", () => {
		assert.match(describeConfig(undefined), /not set/);
		assert.match(describeConfig({ flags: { "debug.grant": false }, rev: 3 }), /debug.grant = false/);
	});
});

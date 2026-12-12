// Guards the Daily Derelict results card's input in src/client/ui/DailyHud.ts, which the Lune
// specs cannot load (it uses Roblox services): its ScreenGui orders by sibling ZIndex like every
// other HUD gui (under Global the scrolling results view sat above the card's buttons and could
// take a tap meant for them), the view scrolls only when the card does not fit, and the touch
// share buttons keep the sizes tests/specs/dailyResultsTouch.spec.ts checks against the layout.
//
// Run: scripts/test-file.sh tests/node/dailyHudShare.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";

const source = readFileSync(join(resolve(__dirname, "../.."), "src/client/ui/DailyHud.ts"), "utf8");

describe("DailyHud results card input", () => {
	it("sets the HUD gui's ZIndexBehavior to Sibling", () => {
		assert.match(source, /gui\.ZIndexBehavior = Enum\.ZIndexBehavior\.Sibling;/);
	});
	it("lets the results view scroll only when the card does not fit", () => {
		assert.match(source, /view\.ScrollingEnabled = lay\.scroll;/);
	});
	it("keeps the touch share sizes the layout spec checks", () => {
		assert.match(source, /const SHARE_TOUCH_MIN_PX = 44;/);
		assert.match(source, /const SHARE_TOUCH_BUTTON_HEIGHT = math\.ceil\(SHARE_TOUCH_MIN_PX \/ RESULTS_LAYOUT\.minScale\);/);
		assert.match(source, /const SHARE_TOUCH_ROW_HEIGHT = SHARE_TOUCH_BUTTON_HEIGHT \+ 1;/);
		assert.match(source, /const SHARE_ROW_HEIGHT = 48;/);
		assert.match(source, /const CARD_LINES_TOP = 154;/);
		assert.match(source, /const CARD_LINE_STEP = 28;/);
		assert.match(source, /const SHARE_TOUCH_TRIM = 9;/);
		assert.match(source, /const BOARD_KEPT_HEADS_H = BOARD_MAX_HEADS \* 24 \+ 4;/);
		assert.match(source, /const BOARD_MAX_HEADS = 2;/);
		assert.match(source, /const BOARD_KEPT_LIST_H = BOARD_LIST_HEIGHT \+ 4;/);
		assert.match(source, /const BOARD_LIST_HEIGHT = 156;/);
		assert.match(source, /c\.Size = UDim2\.fromOffset\(RESULTS_W, CARD_LINES_TOP \+ lines\.size\(\) \* CARD_LINE_STEP \+ 10\);/);
	});
	it("sizes the share buttons from the height fixed when the row is built", () => {
		assert.match(source, /b\.Size = new UDim2\(1 \/ n, -gap, 0, shareButtonH\);/);
		assert.match(source, /const touch = kind === "touch" \|\| UserInputService\.TouchEnabled;/);
	});
});

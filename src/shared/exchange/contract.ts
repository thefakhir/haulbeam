// Names the server and client share for the KZ-4 Exchange: remotes, events, player attributes,
// the stall in Workspace, and the bot uid shape the Sell remote accepts.
// Pure: no Roblox services.
import { Vec3, vec } from "shared/tow/vec";

/** Client to server remotes (specs in shared/net/remotes.ts). */
export const EXCHANGE_REMOTES = {
	/** ("order", botUid, orderIndex, slot) or ("salvage", botUid). slot is the board's ExchangeView.slot. */
	sell: "Sell",
	/** (): asks for an ExchangeState event. */
	view: "ExchangeView",
} as const;

/** Server to client: (view: ExchangeView), the board as this player sees it. */
export const EXCHANGE_STATE_EVENT = "ExchangeState";
/**
 * Server to client: (kind: "order" | "salvage", ok: boolean, reason: string, scrap: number,
 * model: string). reason is "" when ok.
 */
export const EXCHANGE_RESULT_EVENT = "ExchangeResult";

/** Player attributes the server keeps up to date. */
export const EXCHANGE_ATTR = {
	/** The exchange.enabled flag as the server reads it now. */
	enabled: "ExchangeEnabled",
	/** Whole seconds of play left before KZ-4 trades; 0 once open. */
	unlockIn: "ExchangeUnlockIn",
} as const;

/** The stall Model in Workspace (built by the server) and its parts the client uses. */
export const EXCHANGE_STALL = "KZ4Exchange";
/** An invisible anchor part on the stall that holds the ProximityPrompt; it never changes. */
export const EXCHANGE_PROMPT_ANCHOR = "PromptAnchor";
/** The KZ-4 robot Model inside the stall. */
export const KZ4_MODEL = "KZ4";
/** Parts of KZ-4 tagged with this attribute make up the ticker visor the client animates. */
export const TICKER_ATTR = "Ticker";

/**
 * Where the stall stands on the Dock Ring deck: behind the Dock Platform, beside the Salvage Tug,
 * clear of the spawn, the Capacitor Rig, the Registry terminal (the rig's spot mirrored across the
 * spawn), every plot and dock bay, and the wreck lanes. Its counter faces EXCHANGE_STALL_FACES (the
 * spawn). Hand-placed; tuned by eye in the play test.
 */
export const EXCHANGE_STALL_POSITION: Vec3 = vec(-10, 0, -60);
export const EXCHANGE_STALL_FACES: Vec3 = vec(0, 0, -10);

/** The prompt anchor stands this far in front of the counter (toward EXCHANGE_STALL_FACES)... */
export const PROMPT_FORWARD_STUDS = 3.8;
/** ...and this high above the deck (chest height). */
export const PROMPT_HEIGHT_STUDS = 2.5;
/**
 * The "Trade" prompt shows only this close to its anchor. Short, so it never shows at the spawn
 * or together with the Registry terminal's prompt; a player who walks up to KZ-4 sees it, locked or
 * not (a locked board shows the countdown). The server's own range check is tradeRangeStuds.
 */
export const EXCHANGE_PROMPT_RANGE = 8;

/** Where the prompt anchor stands in the world (the server builds it here). */
export function promptAnchorPosition(): Vec3 {
	const p = EXCHANGE_STALL_POSITION;
	const dx = EXCHANGE_STALL_FACES.x - p.x;
	const dz = EXCHANGE_STALL_FACES.z - p.z;
	const len = math.sqrt(dx * dx + dz * dz);
	return vec(p.x + (dx / len) * PROMPT_FORWARD_STUDS, p.y + PROMPT_HEIGHT_STUDS, p.z + (dz / len) * PROMPT_FORWARD_STUDS);
}

/** Horizontal distance from a character to the stall, for the trade range check. */
export function distanceToStall(position: Vec3): number {
	const dx = position.x - EXCHANGE_STALL_POSITION.x;
	const dz = position.z - EXCHANGE_STALL_POSITION.z;
	return math.sqrt(dx * dx + dz * dz);
}

/** HttpService GUIDs are 36 characters; specs use short ids. */
export const BOT_UID_MAX_LENGTH = 36;

/** A bot uid as the server issues them: letters, digits and hyphens, at most 36 characters. */
export function isBotUid(value: unknown): value is string {
	return (
		typeIs(value, "string") &&
		value.size() >= 1 &&
		value.size() <= BOT_UID_MAX_LENGTH &&
		string.match(value, "^[%w%-]+$")[0] !== undefined
	);
}

export type SellRequest =
	| { readonly kind: "order"; readonly uid: string; readonly orderIndex: number; readonly slot: number }
	| { readonly kind: "salvage"; readonly uid: string };

/** Largest order index the remote accepts (the content allows at most 8 orders). */
export const MAX_ORDER_INDEX = 7;

/** Largest board slot the remote accepts (30-minute slots reach this in about 245,000 years). */
export const MAX_SLOT = 2 ** 32 - 1;

function wholeIn(value: unknown, max: number): value is number {
	return typeIs(value, "number") && value === value && value % 1 === 0 && value >= 0 && value <= max;
}

/** Parses the Sell payload; undefined when malformed. */
export function parseSell(args: ReadonlyArray<unknown>): [SellRequest] | undefined {
	const kind = args[0];
	const uid = args[1];
	if (!isBotUid(uid)) return undefined;
	if (kind === "salvage" && args.size() === 2) return [{ kind: "salvage", uid }];
	if (kind === "order" && args.size() === 4) {
		const index = args[2];
		const slot = args[3];
		if (!wholeIn(index, MAX_ORDER_INDEX) || !wholeIn(slot, MAX_SLOT)) return undefined;
		return [{ kind: "order", uid, orderIndex: index, slot }];
	}
	return undefined;
}

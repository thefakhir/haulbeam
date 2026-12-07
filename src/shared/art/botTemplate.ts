// How a loaded art mesh becomes a bot or prop template for BotBuilder (the TemplateSource contract
// in server/services/TemplateSource.ts). Pure: no Roblox services, so Lune specs run it.
//
// AssetLoader's templates already carry a "Slot" attribute per part and pivot at the base centre.
// BotBuilder and the client's reboot reveal also need:
// - a reveal order per part: the frame first, then the body, then panels and glass; glow parts
//   (the eyes) are not snapped in, they light up at 1.4 s (bible 6.6);
// - a PrimaryPart (the client waits for it before it tracks a bot, and hangs the name card on it).
import { SlotName } from "shared/generated/art";

const REVEAL_ORDER: { readonly [K in SlotName]: number } = {
	trim: 1,
	primary: 2,
	secondary: 3,
	glass: 4,
	glow: 5,
};

/** The reboot reveal order for a part in this slot (lower snaps in first). */
export function revealOrderForSlot(slot: string): number {
	const order = REVEAL_ORDER[slot as SlotName];
	return order !== undefined ? order : REVEAL_ORDER.secondary;
}

/**
 * Index of the part to use as PrimaryPart: the first primary-slot part, else the first part that
 * is not glow or glass, else the first part. Undefined for an empty list.
 */
export function primaryPartIndex(slots: ReadonlyArray<string>): number | undefined {
	if (slots.size() === 0) return undefined;
	for (let i = 0; i < slots.size(); i++) if (slots[i] === "primary") return i;
	for (let i = 0; i < slots.size(); i++) if (slots[i] !== "glow" && slots[i] !== "glass") return i;
	return 0;
}

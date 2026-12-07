// The seam between BotBuilder and wherever bot and prop templates come from.
//
// BotBuilder asks the sources in TEMPLATE_SOURCES (BotTemplates.ts), in order, for a template
// by asset name (the meshAsset of a bot row, or a prop name such as "pickup_scrap_cluster").
// The first Model returned is cloned. When every source returns undefined, BotBuilder builds the
// primitive fallback from packages/primitive-bot-grammar, so the game never waits on a mesh.
//
// A source must not yield: it returns a cached template or undefined (still loading, pending
// moderation, rejected or failed). Slice 1b's AssetLoader implements this interface over its
// LoadAssetAsync cache and is plugged in by adding it to TEMPLATE_SOURCES.

export interface TemplateSource {
	/** A short name for logs, such as "asset-loader". */
	readonly name: string;
	/**
	 * The template for `assetName`, or undefined if this source has none ready. The caller clones
	 * it and never changes the template itself. A template is a Model whose pivot is the base
	 * centre, +Y up, facing -Z, at size 1.0; each BasePart carries a "Slot" attribute
	 * (primary, secondary, trim, glow or glass) so rarity eyes and Lite mode can find its parts.
	 */
	get(assetName: string): Model | undefined;
}

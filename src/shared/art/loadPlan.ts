// What AssetLoader does for each model and image, and how it reports the outcome. Pure: the
// loader feeds in what happened, this decides the result, so Lune specs cover every branch.

/** Why an asset is on its fallback (the asset_fallback analytics field and the smoke log). */
export type FallbackReason = "no_id" | "load_failed" | "empty" | "timeout";

export const FALLBACK_REASONS: ReadonlyArray<FallbackReason> = ["no_id", "load_failed", "empty", "timeout"];

export type AssetOutcome =
	| { readonly kind: "loaded"; readonly key: string; readonly assetId: number; readonly parts: number }
	| { readonly kind: "fallback"; readonly key: string; readonly assetId: number; readonly reason: FallbackReason };

/** First step: an asset with no id (not uploaded yet) never calls Roblox. */
export function shouldLoad(assetId: number): boolean {
	return assetId > 0 && assetId % 1 === 0;
}

/**
 * Decides the outcome of one model load.
 *   ok        whether LoadAssetAsync returned without error
 *   meshParts how many MeshParts the loaded model holds
 *   matched   how many of them matched a part name from the .glb
 */
export function modelOutcome(key: string, assetId: number, ok: boolean, meshParts: number, matched: number): AssetOutcome {
	if (!shouldLoad(assetId)) return { kind: "fallback", key, assetId, reason: "no_id" };
	if (!ok) return { kind: "fallback", key, assetId, reason: "load_failed" };
	// A moderated-away or broken model can load as an empty Model; it must fall back too.
	if (meshParts === 0 || matched === 0) return { kind: "fallback", key, assetId, reason: "empty" };
	return { kind: "loaded", key, assetId, parts: meshParts };
}

export interface LoadSummary {
	readonly total: number;
	readonly loaded: number;
	readonly fallback: number;
	readonly byReason: { readonly [K in FallbackReason]: number };
}

export function summarise(outcomes: ReadonlyArray<AssetOutcome>): LoadSummary {
	const byReason = { no_id: 0, load_failed: 0, empty: 0, timeout: 0 };
	let loaded = 0;
	for (const o of outcomes) {
		if (o.kind === "loaded") loaded += 1;
		else byReason[o.reason] += 1;
	}
	return { total: outcomes.size(), loaded, fallback: outcomes.size() - loaded, byReason };
}

/** "rbxassetid://<id>" for an uploaded image, or "" while it has no id (callers then fall back). */
export function imageUri(assetId: number): string {
	return shouldLoad(assetId) ? `rbxassetid://${assetId}` : "";
}

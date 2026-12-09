// Which Echo bots get a Highlight: Roblox draws only a few Highlights at once, so the nearest
// `max` Echo bots get one and the rest get a SelectionBox. Lite mode uses SelectionBoxes only.
// Pure: no Roblox services; distances come in as numbers.

export type EchoOutline = "highlight" | "box";

/** Outline per bot, in the order given: the `max` nearest get "highlight" (ties keep input order). */
export function echoOutlines(distances: ReadonlyArray<number>, max: number, lite: boolean): Array<EchoOutline> {
	const order = distances.map((_, i) => i);
	order.sort((a, b) => (distances[a] !== distances[b] ? distances[a] < distances[b] : a < b));
	const out = distances.map((): EchoOutline => "box");
	if (lite) return out;
	for (let k = 0; k < math.min(max, order.size()); k++) out[order[k]] = "highlight";
	return out;
}

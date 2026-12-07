// The Scrap icon: the pickup_scrap_cluster prop (the uploaded mesh once loaded, else the
// primitive grammar's fallback spec; see propIcon.ts).
import { buildScrapClusterSpec } from "@haulbeam/primitive-bot-grammar";
import { propIcon } from "./propIcon";

export function scrapIcon(): ViewportFrame {
	return propIcon("ScrapIcon", "pickup_scrap_cluster", buildScrapClusterSpec);
}

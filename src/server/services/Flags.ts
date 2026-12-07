// The minimal flag reader of slice 2: content/flags.json5 defaults only. Slice 9a adds the
// Config_v1 overrides and the 5-minute refresh behind this same function.
import { FLAG_DEFAULTS, FlagName } from "shared/content/generated";

export function flag(name: FlagName): boolean {
	return FLAG_DEFAULTS[name];
}

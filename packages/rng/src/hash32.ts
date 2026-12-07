// hash32: 32-bit FNV-1a over the bytes of a string.
// Luau strings are byte strings, so a string holding UTF-8 text hashes its UTF-8 bytes. The
// Python reference (tools/py/ref_rng.py) hashes `s.encode("utf-8")` and must agree.

import { mul32 } from "./u32";

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/** FNV-1a 32-bit hash of the string's bytes. Returns an unsigned integer in [0, 2^32). */
export function hash32(input: string): number {
	let h = FNV_OFFSET_BASIS;
	const size = input.size();
	for (let i = 1; i <= size; i++) {
		const [byte] = string.byte(input, i);
		h = mul32(bit32.bxor(h, byte), FNV_PRIME);
	}
	return h;
}

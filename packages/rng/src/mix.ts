// Placeholder helper, kept in its own module so the test harness proves relative imports.

export function mixBits(a: number, b: number): number {
	return bit32.bxor(bit32.band(a, 0xffffffff), b);
}

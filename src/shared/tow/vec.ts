// Plain 3D vectors for pure tow logic. Lune has no Vector3, so the pure modules (drift,
// targeting) use { x, y, z } tables. Roblox-side code converts at the edge.

export interface Vec3 {
	readonly x: number;
	readonly y: number;
	readonly z: number;
}

export function vec(x: number, y: number, z: number): Vec3 {
	return { x, y, z };
}

export function add(a: Vec3, b: Vec3): Vec3 {
	return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function sub(a: Vec3, b: Vec3): Vec3 {
	return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scale(a: Vec3, k: number): Vec3 {
	return { x: a.x * k, y: a.y * k, z: a.z * k };
}

export function lerp(a: Vec3, b: Vec3, t: number): Vec3 {
	return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
}

export function length(a: Vec3): number {
	return math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
}

export function distance(a: Vec3, b: Vec3): number {
	return length(sub(a, b));
}

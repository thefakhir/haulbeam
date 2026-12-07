// Slice 4's collection logic: content lookups, spawn rolls, income terms, reveal payload, odds
// viewer data and rarity looks. Pure: no Roblox services, so every module runs in Lune specs.
// The seams (interfaces with defaults) that later slices plug into are listed in
// INTEGRATION-slice4.md at the repo root.
export * from "./catalog";
export * from "./tables";
export * from "./roll";
export * from "./rollBook";
export * from "./income";
export * from "./bot";
export * from "./reveal";
export * from "./odds";
export * from "./looks";
export * from "./analytics";

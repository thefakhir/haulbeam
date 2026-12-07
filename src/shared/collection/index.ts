// Slice 4's collection logic: content lookups, spawn rolls, income terms, reveal payload, odds
// viewer data and rarity looks. Pure: no Roblox services, so every module runs in Lune specs.
// Seams (interfaces with a default) that later slices plug into:
// - RollTableSource (tables.ts): base tables now; more zones (slice 5), effective-dated and boosted
//   tables (slice 6), the tutorial roll (slice 8). The odds viewer reads the same source.
// - RollSeedSource (roll.ts): fresh draws of a long-lived Random on the server; a fixed stream in specs.
// - LiteModeSource and PulseBudget (looks.ts): one budget per client, shared with slice 6 pulses.
// - CollectionAnalytics (analytics.ts): the server's Analytics service logs funnel steps 4 and 6.
// - RevealCardProps.portrait (client/ui/RevealCard.ts): the family emblem now, a bot portrait later.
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
export * from "./padFit";

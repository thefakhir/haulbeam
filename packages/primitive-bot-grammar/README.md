# @haulbeam/primitive-bot-grammar

Turns a bot data row (family, height, counted feature, slot colours) into a list of part specs:
shape, size, offset from the base centre, rotation, material slot, colour and the order the
reboot reveal snaps them in. The server turns the specs into Parts. It is the fallback look
whenever a bot's restyled mesh is pending, rejected or fails to load, so the game is always
playable without a single approved mesh.

Rules it keeps (art bible 3.1 and 4.1, PLAN 1.10):
- at most 12 parts per bot (`MAX_BOT_PARTS`);
- only the five slots `primary`, `secondary`, `trim`, `glow`, `glass`;
- eyes are separate `glow` parts on dark `trim` plates, facing -Z;
- the origin is the base centre, +Y up; sizes are for a 1.0x bot (the builder scales the model);
- no CSG.

Pure: no Roblox services, no task library and no Instance APIs, so it runs in Lune specs.
Slice 2 has one body plan, the Scuttler wedge on legs. Slices 4 and 5 add the other families.

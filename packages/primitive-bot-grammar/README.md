# @haulbeam/primitive-bot-grammar

Turns a bot data row (family, height, counted feature, slot colours) into a list of part specs:
shape, size, offset from the base centre, rotation, material slot, colour and the order the
reboot reveal snaps them in. The server turns the specs into Parts. It is the fallback look
whenever a bot's restyled mesh is pending, rejected or fails to load, so the game is always
playable without a single approved mesh.

Rules it keeps (art bible 3.1 and 4.1, PLAN 1.10):
- at most 11 parts per bot, so with a one-part Epic shell it stays within 12 (`MAX_BOT_PARTS`);
  a mesh may have more legs than the fallback builds (`MAX_FALLBACK_LEGS`, 4);
- only the five slots `primary`, `secondary`, `trim`, `glow`, `glass`;
- eyes (a Walker's visor, an Orbiter's lens, a Hauler's cab light) are separate `glow` parts on
  or in front of a dark `trim` plate or the body, facing -Z;
- the origin is the base centre, +Y up; sizes are for a 1.0x bot (the builder scales the model);
- no CSG.

Pure: no Roblox services, no task library and no Instance APIs, so it runs in Lune specs.
Body plans: the Scuttler wedge on legs (slice 2), the Walker box torso on two legs (slice 4), and
(slice 5) the Orbiter sphere with a flat ring, the Hauler on treads with a front tool and the
Driftling dome on four tentacles. Any other family gets the Scuttler plan in its own colours.

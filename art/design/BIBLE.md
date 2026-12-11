# Haulbeam design bible (v1)

This file sets ONE look for every Haulbeam asset: bots, ship, beam, props, zones, sky and UI.
Every artist and every restyle script follows it. Numbers live in `palette.json` next to this file.
If the two files disagree, `palette.json` wins. Run `python3 -I art/tools/check_palette.py` after any change.

Status words used below:
- **RULE** means it can be checked, and section 9 says how.
- **ASSUMED** means it was not verified here. `art/design/roblox-constraints.md` decides once it exists.

## 0. What this bible changes in PLAN.md

- PLAN.md 1.10 says bots are built from primitive Parts only. The approved direction is now real meshes from open-source packs, restyled. This bible replaces the "primitives only" line.
- These parts of 1.10 still hold: at most 12 parts per bot, eyes are Neon parts (not decals), no CSG unions, the silhouette lint (IoU at most 0.75 across families), palette ΔE at least 20 inside a family, Lite mode, and the rarity and mutation effects.
- PLAN.md has five rarity tiers (Common to Legendary). The art brief asks for a tier called mythic. `palette.json` reserves a mythic colour. No mythic content ships without a plan change.
- Whether meshes can be uploaded from code (Open Cloud, no Studio) is ASSUMED. If it fails, the fallback is the primitive builder using this same palette, slots and lighting.

## 1. Mood

**Thesis: warm, toy-like salvage machines in cold violet space, tied together by one bright cyan beam.**

Three adjectives: **chunky, luminous, collectible.**

What the player should feel: the bots are friendly objects you want to own. Space is deep and calm. The beam is the star.

Avoid:
- Flat single-colour shapes with no shading, bevel or rim light (the "before" mockup).
- Gritty realism: photo textures, dirt maps, grey-brown military sci-fi.
- More than one saturated hue fighting the beam in the same frame. Cyan is the hero. Gold means reward. Magenta is a guest.
- Pure black shadows and pure white surfaces. The darkest surface is `#1B1E2B`. The lightest paint is `#F1F5FA`.
- Thin spindly parts, tiny greebles and text on models. None of it survives at 64 px.
- Rainbow UI. One accent per panel.
- Any look, name or logo taken from another game.
- The words throw, hook, harpoon and magnet (PLAN.md 1.1).

## 2. Palette

All values are sRGB hex. Blender scripts must convert to linear (formula in `palette.json` `meta.colorSpace`).

### 2.1 Space background

| Role | Hex |
|---|---|
| Zenith (gradient stop 0.00) | `#05030D` |
| Deep (stop 0.35) | `#0E0824` |
| Mid (stop 0.70) | `#1C1045` |
| Horizon glow (stop 1.00) | `#34186B` |
| Nebula wisps (at most 25% opacity) | `#8A2F9E` |
| Stars | `#EAF2FF` |
| Planet shadow side | `#1A1140` |
| Planet lit side | `#7A5BD6` |
| Planet ring | `#C9B8FF` |

### 2.2 Hull metals (station, ship, dock, neutral props)

| Role | Hex | Use |
|---|---|---|
| Shadow metal | `#1B1E2B` | Recesses, undersides, the darkest allowed surface |
| Dark metal | `#343A4E` | Joints, frames, trim |
| Mid metal | `#5C6680` | Structural plates |
| Light metal | `#8C97AF` | Top plates, worn edges |
| Bone paint | `#E6E2D6` | Painted panels, the warm counterweight to space |
| Hazard amber | `#FFB02E` | Stripes, dock numbers, at most 5% of any model |
| Deck glow | `#3FF0FF` | Emissive floor lines and pad rings |

### 2.3 Beam

| Role | Hex |
|---|---|
| Core (inner 30% of width) | `#E8FEFF` |
| Main | `#3FF0FF` |
| Glow / halo | `#18B8D8` |
| Deep (falloff, button lip) | `#0A6F80` |
| Strain (tension 0.7 to 1.0) | `#FFB02E` |
| Overload (tension above 1.0) | `#FF4A5C` |

RULE: nothing else in the 3D world uses `#3FF0FF` as a large surface. It is for the beam, deck lines, and UI accent only.

### 2.4 Rarity

| Tier | Hex | Extra |
|---|---|---|
| Common | `#B8C0CC` | |
| Uncommon | `#4ADE80` | |
| Rare | `#B46BFF` | |
| Epic | `#FF4FD8` | |
| Legendary | `#FFC23D` | |
| Mythic (RESERVED, not in plan) | `#FFFFFF` | frame uses the gradient `#3FF0FF` → `#FF4FD8` → `#FFC23D` |

RULE: any two rarity colours differ by ΔE76 of at least 20. Each has contrast of at least 4.5 on `#151027`.

### 2.5 Zones

Each zone has a key light, rim light, ambient, fog, accent, and two sky colours.

| Zone | Key | Rim | Ambient | Fog | Accent | Sky top | Sky horizon |
|---|---|---|---|---|---|---|---|
| Dock Ring | `#C9B8FF` | `#3FF0FF` | `#2A1D5E` | `#1C1045` | `#FFB02E` | `#05030D` | `#34186B` |
| Ice Belt | `#CFEBFF` | `#8FD8FF` | `#16304F` | `#12304F` | `#BFEFFF` | `#030A14` | `#1B4A73` |
| Rust Moon | `#FFC9A0` | `#FF7A1A` | `#3B1D1A` | `#3A1A14` | `#D9703A` | `#0D0507` | `#6B2A1C` |
| Neon Nebula | `#FFB8F0` | `#FF4FD8` | `#3A0F52` | `#3A0F52` | `#C8FF4A` | `#0A0318` | `#8A2F9E` |
| Derelict Fleet | `#B9D4C8` | `#7FA89A` | `#12211F` | `#0F1F1E` | `#FF6B3D` | `#030807` | `#1F3B36` |
| Void Edge | `#B79CFF` | `#8A3DFF` | `#0C0620` | `#060212` | `#F2ECFF` | `#000000` | `#1E0B4A` |
| Derelict Hull (daily) | `#9FB4C8` | `#FF6B3D` | `#0F1620` | `#0B1118` | `#3FF0FF` | `#030508` | `#17222E` |

RULE: the beam (`#3FF0FF`) has contrast of at least 7 against every zone fog. Every fog has luminance under 0.05.

### 2.6 Bot families and named characters

| Family | Primary | Secondary |
|---|---|---|
| Scuttlers | `#C8612E` rust | `#2FB8A6` teal |
| Orbiters | `#58C7F2` sky cyan | `#F1F5FA` white |
| Walkers | `#F2C230` yellow | `#2A2D38` charcoal |
| Driftlings | `#E845B8` magenta | `#8BE86A` green |
| Haulers | `#7C8A3A` olive | `#FFAA2B` amber |
| Sentinels | `#ECEFF4` white | `#E23B4E` red |

| Character | Primary | Secondary | Glow |
|---|---|---|---|
| BOLT-9 | `#FF6B2C` race orange | `#1F2A5C` navy | `#FFD23D` |
| KZ-4 | `#12241D` dark green | `#46E6A1` mint | `#B8FFD9` |

RULE: family primaries differ pairwise by ΔE76 of at least 20, and each differs from the beam by at least 20. Orbiters use `#58C7F2`, never the beam cyan.
Models inside one family (PLAN.md 1.10 asks for ΔE of at least 20 between siblings):
- `palette.json` holds one base pair per family. The robots agent adds one pair per model under `families.<family>.models`.
- A model pair is made from the base pair by moving the primary's hue (Lab hue angle) by at most ±15° and its lightness (Lab L) by at most ±18, and the secondary the same way.
- Orbiter exception (white has no hue to move and cannot get lighter): an Orbiter model's secondary may move its lightness by at most ±30 instead of ±18. On top of that, orbiter_shard's secondary is one fixed pale lilac tint of the family white, recorded in `palette.json`. No other model gets a fixed tint without a bible change.
- Two siblings pass when their primaries OR their secondaries differ by ΔE76 of at least 20. Every model primary AND secondary must be at least ΔE 20 from the beam main `#3FF0FF`, because the Inverted variant puts the secondary on the whole body.
- Every model primary and secondary, and every character primary and secondary, has Lab L from that of `#1B1E2B` (shadow metal, the darkest allowed surface) to that of `#F1F5FA` (the lightest allowed paint). Glow colours, the Glass slot, variants and mutation shells are not model colours and are exempt.
- `check_palette.py` must test every rule in this list against the per-model pairs in `families.<family>.models`, using unrounded ΔE76 and Lab values.

### 2.7 Variants, mutations, weather

Variants change slot colours only. The mesh never changes.

| Variant | Primary slot | Secondary slot | Notes |
|---|---|---|---|
| Standard | family primary | family secondary | |
| Chrome | `#D8DEE8`, roughness 0.15, metallic 1.0 | family secondary | |
| Inverted | family secondary | family primary | |
| Prototype | `#14151C` matte | `#F2ECFF` | hazard stripes `#FFB02E`, glow `#FFFFFF` |

Mutations show as an aura and overlay. Weather uses the colour of the mutation it boosts.

| Mutation | Aura hex | Weather with the same colour |
|---|---|---|
| Frosted | `#BFEFFF` | Cryo Drift |
| Rusted-Gold | `#D99A2B` | Meteor Shower |
| Ionized | `#5C8BFF` | Ion Storm |
| Solar-Flared | `#FF7A1A` | Solar Flare |
| Void-Touched | `#8A3DFF` (shell `#0B0612`) | Void Eclipse |
| Echo | `#8CFFF0` | none (daily reward) |
| (Bonus Storm) | `#7DFF6A` | Salvage Drive reward |

How colour collisions are avoided:
- **Rarity lives on the card frame, the nameplate and the eye/visor glow.** It never changes the Primary or Secondary paint.
- The whole-body rarity effects from PLAN.md 1.10 are overlays in the rarity colour, not paint: the Epic shell is a see-through shell at 25% opacity, and the Legendary pulse moves the Glow colour from the tier gold to 30% of the way to white and back, and pulses a PointLight (period 1.6 s). Never past 30%: more washes the gold toward the reserved Mythic white.
- **Mutation lives on the aura, the overlay shell and particles.** It never tints the frame.
- **Family lives on the body paint.**
- Echo is close to the beam colour on purpose. It is the beam's ghost. It is always translucent (at most 45% opacity), never solid.
- Legendary gold, Rusted-Gold, Walker yellow and warn amber are all warm. They are split by place (frame, aura, body, UI) and each mutation chip carries a glyph, so colour is never the only signal.

### 2.8 UI

| Role | Hex |
|---|---|
| Page background | `#0B0816` |
| Surface 1 (panel) | `#151027` |
| Surface 2 (raised card) | `#1D1636` |
| Surface 3 (hover, selected) | `#2A2150` |
| Glass tint (72% opacity over the 3D world) | `#150F2E` |
| Stroke | `#3A2F6B` |
| Stroke highlight (focus, selected) | `#7A6BD0` |
| Text primary | `#F3F0FF` |
| Text secondary | `#B5ADD9` |
| Text disabled | `#6E678F` |
| Text on accent | `#0A0718` |
| Accent (also Beam Power) | `#3FF0FF` |
| Accent lip (button bottom edge) | `#0A6F80` |
| Success (also Scrap) | `#7DFF6A` |
| Warn | `#FFB02E` |
| Danger | `#FF4A5C` |
| Core Shard | `#FF4FD8` |

RULE: primary text has contrast of at least 7 and secondary text at least 4.5 on every surface. Text on accent has at least 4.5 on accent, success, warn and danger.

## 3. Materials

### 3.1 Five slots, nothing else

Every restyled asset uses only these five materials, with these exact names. This is what makes variants, rarity and mutation recolouring possible at runtime.

| Slot (material name) | What it is | Roughness | Metallic | Roblox material (ASSUMED) |
|---|---|---|---|---|
| `HB_Primary` | Matte painted metal, the main body colour | 0.45–0.65 | 0.0–0.3 | SmoothPlastic or Metal |
| `HB_Secondary` | Second paint colour, panels and caps | 0.50–0.70 | 0.0–0.2 | SmoothPlastic |
| `HB_Trim` | Bare dark metal: joints, pistons, feet, frames | 0.30–0.50 | 0.7–1.0 | Metal |
| `HB_Glow` | Emissive: eyes, visor, strips, thrusters | 0.5 | 0.0, emission strength 4 | Neon |
| `HB_Glass` | Canopies, domes, lenses, 55% opacity | 0.05–0.15 | 0.0 | Glass |

RULES:
- Each mesh object in a `.glb` has exactly ONE material slot. (A Roblox MeshPart has one colour, so a two-colour piece is two objects.)
- `HB_Glow` and `HB_Glass` are always separate mesh objects. They are never a texture channel. Lite mode can then drop or simplify them.
- A bot has at most 12 mesh objects in total (PLAN.md 1.10).
- Surface share on a bot: Primary 50–65%, Secondary 15–30%, Trim 10–20%, Glow 2–6%, Glass 0–10%. Measured by surface area.
- Exception for Orbiters and Driftlings, whose core or dome is glass: Glass up to 35%, Primary at least 30%.
- The asset must still read with bloom off and no PointLight. Check the Lite render (section 9).

### 3.2 Texture policy: flat colour plus baked vertex shading

- **Bots, ship, props: no image textures at all.** Colour comes from the slot. Detail comes from geometry and bevels.
- Worn edges and depth come from **grayscale vertex colour**, baked by our Blender script: convex edges 1.00, flat faces 0.90, crevices and undersides 0.72. These are linear values (glTF `COLOR_0` is linear), the same in R, G and B. It multiplies the slot colour, so recolouring still works. (That vertex colour survives the Roblox upload path is ASSUMED. If it does not, the look falls back to flat colour plus lighting and still holds.)
- No normal maps, no roughness maps, no decals on bots and props.
- **Environment only** (station floors, moon ground, ice, hull walls): at most ONE tiling material set per surface type, at most 1024×1024, desaturated to grey and tinted by the zone palette. At most 4 such sets per zone. These map to Roblox SurfaceAppearance (ASSUMED) or fall back to a flat zone colour.
- Emissive panels are geometry in the Glow slot, not painted texture.

### 3.3 Where each finish goes

- **Matte painted metal** (Primary, Secondary): 80% of everything. It gives the toy look.
- **Worn edges**: only through the vertex bake above, plus up to 3 chipped-paint patches per bot modelled as Trim-coloured faces.
- **Emissive panels** (Glow): eyes, one chest or back strip, thrusters, dock pad rings, deck lines.
- **Glass**: Orbiter cores, Driftling domes, ship canopy, Sentinel lens. Always dark-tinted (`#0E0824`) with a Glow object inside.
- **Neon**: reserved for the beam, eyes and signage. Never a whole body, except Legendary pulse and the Echo ghost.

## 4. Shape language

### 4.1 Bots and drones

- **Big simple masses.** Each bot is 2 or 3 primary volumes (body, head or core, limbs group).
- **Solid silhouette.** In the front view, the filled area is at least 35% of the silhouette's bounding rectangle. No bot is a cloud of thin sticks.
- **Proportions:** head-or-eye zone is 30–40% of total height. Limbs are short and thick: the thinnest part is at least 8% of total height.
- **Soft chunky edges.** Every hard edge gets a bevel of 3–5% of the part's shortest side, 2 segments. Faces stay flat-shaded. Bevels are smooth-shaded. No subdivision-smooth blobs.
- **Silhouette first.** Filled black at 64×64, each family must be recognisable. The pairwise IoU rule from PLAN.md 1.10 (at most 0.75 across families) still applies to front and side masks.
- **One counted feature per family** that models vary: Scuttler legs, Orbiter rings, Walker leg style, Driftling tentacles, Hauler front tool, Sentinel segments.
- **Asymmetry budget:** one asymmetric detail per bot (antenna, dented panel, single tool arm). BOLT-9 gets two dents and a crooked antenna.
- **No human faces, no mouths.** Emotion comes from eye shape and body pose.

Family silhouettes (height at size 1.0×, in studs; the avatar is about 5):

| Family | Silhouette | Height | Eye |
|---|---|---|---|
| Scuttlers | Low wedge, wider than tall, legs splayed | 2.5 | Two small round eyes on the front slope |
| Orbiters | Sphere inside tilted rings | 3.0 | One large round lens |
| Walkers | Box torso on two thick legs, top-heavy | 4.5 | Wide horizontal visor bar |
| Driftlings | Dome with hanging tentacles, taller than wide | 3.5 | Two tall oval eyes under the dome |
| Haulers | Long low tread base with a front tool | 3.0 (5.0 long) | Small offset cab window |
| Sentinels | Stacked totem segments | 5.0 | One vertical slit eye |
| BOLT-9 | Barrel torso, short legs, chin up, one raised brow plate | 5.0 | Two half-lidded eyes (smug) |
| KZ-4 | Counter-height kiosk body, four small arms, flat head | 4.0 | Ticker-strip visor |

### 4.2 Eye and visor design

- Every bot has an eye or visor in the `HB_Glow` slot. It is the brightest thing on the bot.
- The eye zone covers at least 6% of the front silhouette area, so it reads at 64 px.
- Only four eye shapes exist: round, tall oval, horizontal bar, vertical slit. Half-lidded is BOLT-9 only.
- The eye sits on a dark backing plate (Trim or Glass), never straight on bright paint. That gives contrast without bloom.
- Eye colour: rarity colour for a docked bot. A drifting wreck has dim eyes (`#343A4E`). They light up on reboot.
- The visor faces forward (section 7.3 gives the axis).

### 4.3 Ship, dock and beam

- **What "ship" means here.** The player has no flyable ship. "Ship" covers three things: the player's dock and the ring-station modules around it, one small parked salvage tug per dock (decoration, about 8 studs long, rounded cab, bone paint and hazard stripe), and the dead hulls used as scenery in Derelict Fleet and the daily course.

- **Player dock:** a rounded-rectangle platform with a bone-paint rim, dark deck, cyan deck lines and 6–12 circular pads. Pads are 6 studs across with a Glow ring.
- **Beam emitter (held or wrist-mounted):** a short fat barrel with three prongs around a glowing core. It must read as a tool, not a weapon. No trigger guard, no stock, no scope.
- **Beam:** a tapered ribbon, 1.2 studs wide at the emitter and 0.8 at the wreck. Core `#E8FEFF` for the inner 30%, main `#3FF0FF`, halo `#18B8D8` at 40% opacity. Chevron texture scrolls toward the player at 2 tiles per second. A ring of 3 claws of light wraps the wreck at the lock point.
- **Tension:** the beam shifts to `#FFB02E` from tension 0.7 and to `#FF4A5C` above 1.0, and its width jitters ±15%.
- **Capacitor Rig:** two tall coils around a floating ring, Glow slot pulses on the charge rhythm.

### 4.4 Debris and props

- Debris is built from the same hull metals. Shapes are broken station pieces: bent panels, pipe elbows, cracked tanks, cable drums.
- Each debris piece has one torn edge (jagged, Trim colour) and otherwise clean bevels.
- Daily towables: **crate** (cube with corner guards and one hazard stripe), **battery** (short cylinder with a Glow band, `#7DFF6A` when charged). Each fills a 4-stud cell and reads from above.
- Props never use family colours. They use hull metals plus at most one accent.

### 4.5 Zone set pieces

One hero landmark per zone, visible from the entry, with a shape no other zone has:

| Zone | Landmark | Dominant shape |
|---|---|---|
| Dock Ring | The ring station arcing overhead, ringed planet behind | Circle and arc |
| Ice Belt | Giant split ice shard with a frozen wreck inside | Tall triangle |
| Rust Moon | Half-buried crawler machine and a cratered horizon | Low horizontal |
| Neon Nebula | Floating sign-towers in a gas cloud | Vertical bars |
| Derelict Fleet | Row of dead ship hulls, one broken in half | Repeating long hulls |
| Void Edge | A cracked ring gate with nothing behind it | Broken circle |
| Derelict Hull (daily) | Ribcage of a dead Colossus you walk through | Repeating arches |

## 5. Lighting and atmosphere

### 5.1 Three-light rule

Every scene and every render uses the same setup:
- **Key:** zone key colour, from upper front-left, 45° up. Soft.
- **Rim:** zone rim colour, from behind and to the right, strength 1.5× the key. Every bot shows a rim-lit edge. This is the biggest single step up from the old mockup.
- **Fill / ambient:** zone ambient colour, strength 0.25× the key. Shadows are coloured, never black.
- **Readability (visibility pass, then the visibility polish):** in Roblox the ambient is the zone ambient lifted 75% toward the key, with exposure +0.85, environment diffuse 0.8 and the key brightness at 1.5, so a normal gameplay view averages about 80-100 of 255 in luma instead of 27-44 (it read as navy-black on a phone). The light leans on the ambient, not the key: at key 1.8 near-white paint facing the key clipped to pure white. The values are `READABILITY` in `src/shared/look/zoneLook.ts`. The Daily Derelict lifts the ambient further toward the hull key while a run is on (no extra exposure), under a soft room light.
- **Highlights keep their colour:** no gameplay object clips to pure white at the normal camera. In Roblox, painted slots (Primary, Secondary, Trim) are capped at HSV value 0.72, so Bone paint `#E6E2D6` shows at about 80% of its value (hue kept), and pale Glow (saturation 0.35 or less, such as Common eyes `#B8C0CC`) is capped at value 0.62 (`PAINT_CEILING` and `PALE_GLOW_CEILING` in `src/shared/art/style.ts`). Saturated Glow and the beam keep their colour: they clip per channel and still read as their hue. Variant glow (Prototype white) is unchanged.

### 5.2 Fog, bloom and grade

- Fog: zone fog colour. Objects 300 studs away are 60% fogged. Roblox Atmosphere density 0.24 and haze 0.8 since the visibility pass (0.3 and 1.2 swallowed the mid distance).
- Bloom: affects Glow slot and the beam only. Threshold just under 1.0, so painted surfaces never bloom. three.js mockup: threshold 0.9, strength 0.6, radius 0.5.
- Grade: slight contrast lift (+0.08 in Roblox; +0.16 pushed lit near-white over the top), saturation +16% (raised from +10% so the brighter look keeps its colour), a soft vignette of 15% at the corners. Tone mapping in three.js and Blender: filmic (ACES in three.js, Filmic or AgX in Blender).
- Mockup page (`mockups/haulbeam-v2.html`), as built: bloom is threshold 0.92, strength 0.3, radius 0.3, and tone mapping is Khronos Neutral, not ACES. Kept as built: the page code notes that Neutral keeps the gold gold; the bloom values were tuned by eye on the page. Add `?tone=aces` to the page URL to compare. Blender renders keep Filmic. In Roblox, tune Bloom and ColorCorrection against the page, not against the 0.9 / 0.6 / 0.5 numbers above.
- Permanent night. There is no sun disc. The planet's lit edge acts as the visual sun.

### 5.3 Sky concept per zone

Skies are generated by our own script from the two zone sky colours, plus stars and one feature. No photo skyboxes.

| Zone | Sky feature |
|---|---|
| Dock Ring | Ringed planet low on the horizon, filling 30% of the view width, violet nebula wisps |
| Ice Belt | Pale blue band of ice particles across the sky, small cold star |
| Rust Moon | Huge rust moon surface below, dust haze at the horizon |
| Neon Nebula | Magenta gas clouds with acid-lime edges, few stars |
| Derelict Fleet | Dim green-grey haze, distant hull silhouettes |
| Void Edge | Stars stop at a hard edge. The lower half of the sky is pure black |
| Derelict Hull | Interior. No sky. Hull breaches show the Dock Ring sky. Dark slate walls (`#3A4152`) on a light steel floor (`#868A90`); each room has one accent (amber, magenta, rust, cyan in turn, `ROOM_ACCENTS` in `src/shared/daily/lighting.ts`) on its wall-top strips and a painted band round its walls (the wall tops stay dark), so rooms read apart at small size and only one accent shows per room |

### 5.4 Weather and mutations on screen

| Thing | Look |
|---|---|
| Cryo Drift | Slow ice motes, `#BFEFFF`, fog brightens 10% |
| Ion Storm | Thin blue arcs between debris every 2–4 s, `#5C8BFF`. In Roblox: arcs in view every 1-2.5 s, each held about 0.6 s and faded out so a still frame catches it, with a quick blue screen flash |
| Meteor Shower | Gold meteors with trails crossing the player's view at 30°, in its upper half, 90-150 studs out, `#D99A2B` |
| Solar Flare | Orange wash over the whole view, strongest from the upper left (the key side), flare and lens ghosts, a slight warm grade that pulses slowly (held plus pulse at most 12% off white) and stronger bloom, `#FF7A1A` |
| Void Eclipse | Key light drops to 40%, purple rim on everything, `#8A3DFF` |
| Bonus Storm | Green upward sparks from the beacon, `#7DFF6A` |
| Frosted bot | Ice crust on top faces, 3–5 motes |
| Rusted-Gold bot | Gold foil patches on 30% of Primary |
| Ionized bot | Blue edge strips and one arc |
| Solar-Flared bot | Orange pulse, 1.2 s period |
| Void-Touched bot | Black glass shell (`#0B0612`) with purple underglow |
| Echo bot | Translucent `#8CFFF0` ghost outline, at most 45% opacity |

RULE: weather tints the rim and fog only. It never changes the key colour by more than 20%, so bot colours stay readable.
RULE: at most 12 particles per bot aura and 40 pulse tweens per client. Bot auras and weather particles are off in Lite mode. Weather keeps a cheap signature in Lite so it never goes invisible: the screen overlay (one frame), Ion Storm's flash and at most two meteors. A low saved graphics quality (1-3) halves the weather particles and meteors (`shared/weather/weatherFx.ts`).

## 6. UI language

### 6.1 Type

Two families, both SIL Open Font License 1.1 on Google Fonts (licence files read on 2026-12-05):
- **Michroma** (Regular 400 only): the wordmark, zone titles, screen titles. Always uppercase, tracking +4%, at most 16 characters per line.
- **Titillium Web** (400, 600, 700, 900): everything else, including all numbers.

That both ship as built-in Roblox fonts is ASSUMED. Fallback if not: Titillium Web → the Roblox default sans; Michroma → Titillium Web 900 uppercase with +8% tracking.

Sizes at a 1920×1080 reference (scale with screen height; minimum 14 px on phones):

| Role | Font | Size | Weight |
|---|---|---|---|
| Wordmark | Michroma | 96 | 400 |
| Screen title | Michroma | 32 | 400 |
| Big number (Scrap, timer) | Titillium Web | 44 | 900 |
| Card title | Titillium Web | 24 | 700 |
| Body | Titillium Web | 18 | 400 |
| Label (uppercase, +6% tracking) | Titillium Web | 14 | 700 |
| Button | Titillium Web | 22 | 900 |

Numbers sit in fixed-width boxes so they do not jitter when they tick. Short forms above 9,999: 12.4K, 3.21M, 1.05B.

### 6.2 Panels

- Corner radius: 20 px for panels, 14 px for cards, 10 px for chips and inputs, full pill for bars. Scale with screen height.
- **Glass panels** over the 3D world: `#150F2E` at 72% opacity, 1.5 px stroke `#3A2F6B`. Blur is a mockup nicety only (Roblox has no per-panel blur), so the panel must look right without blur.
- **Bevel:** a 1 px inner highlight on the top edge (white at 14%) and a soft shadow below (black at 35%, 8 px offset, 24 px blur).
- A panel has one accent colour. KZ-4 panels use mint `#46E6A1`. Daily panels use the beam cyan. Rarity popups use the rarity colour.
- One notched corner (top-right, 14 px cut) marks a "station terminal" panel: KZ-4, Registry, Daily results. Plain panels do not have it.
- Spacing grid: 4 px. Panel padding 20. Gap between cards 12.

### 6.3 Icons

- Drawn as filled shapes with rounded corners (2 px radius at 24 px), no outlines thinner than 2 px.
- Two tones at most: the icon colour and a 40% lighter highlight on the top-left.
- Base grid 24×24. Sizes used: 24, 32, 48.
- Each mutation, weather and currency has its own glyph. Colour is never the only signal.

### 6.4 Buttons

Chunky, with a bottom lip so they look pressable.

| State | Look |
|---|---|
| Rest | Fill `#3FF0FF`, text `#0A0718`, 5 px lip `#0A6F80`, radius 14 |
| Hover | Fill 8% lighter, scale 1.03, 120 ms |
| Pressed | Moves down 4 px, lip shrinks to 1 px, scale 0.98, 60 ms |
| Disabled | Fill `#2A2150`, text `#6E678F`, no lip |
| Secondary | Fill `#1D1636`, stroke `#3A2F6B`, text `#F3F0FF` |
| Danger | Fill `#FF4A5C`, text `#0A0718` |

The mobile BEAM button is a 120 px circle, bottom-right, with a radial cyan fill, a slow 2 s glow pulse at rest, and a ring that fills while held. Touch targets are at least 48 px.

### 6.5 Rarity frames

Card with a 3 px stroke in the rarity colour, a 12% tint of that colour fading up from the bottom, and a corner tab with the tier letter.

| Tier | Frame extra |
|---|---|
| Common | Plain stroke |
| Uncommon | Stroke plus one corner bracket |
| Rare | Two corner brackets, soft outer glow 8 px |
| Epic | Four brackets, glow 12 px, slow shimmer sweep every 4 s |
| Legendary | Double stroke, glow 16 px, shimmer every 2.5 s, 4 drifting sparks |
| Mythic (reserved) | Gradient stroke, rotating |

### 6.6 Motion

- Standard ease: cubic-bezier(0.2, 0.8, 0.2, 1) ("ease-out, quick start"). Pop ease: back-out with overshoot 1.4.
- Durations: micro 120 ms (hover, press), standard 220 ms (panels, tabs), emphasis 420 ms (reward popups). Nothing in the UI takes longer than 600 ms except the reboot reveal (2 s, PLAN.md 1.3).
- **Number pop:** a "+12" label spawns at the source, scale 0.6 → 1.15 → 1.0 in 220 ms, rises 40 px over 700 ms, fades in the last 250 ms. Scrap is `#7DFF6A`, Beam Power is `#3FF0FF`. The counter it feeds ticks up over 400 ms and its number scales to 1.08 and back.
- **Panel open:** scale 0.94 → 1.0 and opacity 0 → 1 in 220 ms. Close is 150 ms.
- **Reboot reveal** (one timeline, `REBOOT_TIMELINE` in `src/shared/fleet/rebootLook.ts`, seconds after the dock lands): the wreck flies over its pad and settles onto it (0-0.85 s), then fades while the bot's parts fly in from above and around it and click together in reveal order (0.85-1.88 s), the eyes light at 1.9 s with a burst of the rarity colour (a swelling sphere and a light flash; no light in Lite), and the name card slides up at 2.1 s and holds 5 s. The reboot itself runs 1.5 s. The owner's card is 420 x 168 with a 30 px name; other players see a 28 px name over the bot. A wreck docked far from its pad drops onto the deck under it and lifts away as it fades.
- Idle bots breathe: ±2% scale or ±0.15 stud bob, period 2–3 s, offset per bot so they are not in sync.
- Respect reduced motion: a setting turns pops and shimmer into simple fades.

### 6.7 Sound cues (described; sourcing is a later task)

| Event | Sound |
|---|---|
| Beam lock | Soft rising hum that snaps into a clean tone, 200 ms |
| Towing | Low steady hum, pitch rises with tension |
| Overload | Comic "bzzt" and a falling whine |
| Dock snap | Chunky mechanical clunk plus a short chime |
| Reboot | Three assembling clicks, a power-up sweep, then one note per rarity tier (higher pitch for higher tier) |
| Scrap tick | Light metallic tick, quiet, never more than 8 per second |
| Button | Rounded soft click; a lower thud for disabled |
| Weather start | One wide whoosh with the weather's character (ice crackle, static, rumble, roar) |
| BOLT-9 line | Two-tone smug beep before the text |
| KZ-4 order filled | Cash-drawer-like ratchet and a mint-fresh ping |

All sounds are short, round and musical in one key. No harsh alarms.

## 7. Sourcing and restyle rules for the asset agents

### 7.1 What to look for

Licences are checked by each sourcing agent on the pack's own page. This section only says what fits.

| Family | Good source material | Reject |
|---|---|---|
| Robots (6 bot families, BOLT-9, KZ-4) | Low-poly stylised sci-fi robots, drones and mechs with chunky readable parts, flat or simple materials, 500–6,000 triangles, separable limbs | Realistic or high-poly models, humanoid soldiers, models that depend on a texture atlas for form, anything that looks like a known character |
| Ship, beam, props | Modular low-poly space-station kits: platforms, corridors, crates, tanks, antennas, pipes, consoles, landing pads | Kits with baked lighting, photo textures or painted grime |
| Environment, sky, materials | Low-poly rocks, asteroids, ice, craters, ship hulls; plain tiling metal, rock and ice surfaces that survive being turned grey and tinted | Photo-scanned assets, HDRI skyboxes used as the visible sky |

A pack is a good fit when its models already look right as flat colours with one light. Prefer one or two packs by the same author per family over many mixed sources.

### 7.2 What every asset gets (in this order)

1. **Clean:** apply transforms, merge doubles, fix normals, delete hidden faces, cameras, lights and empties. The exported file has no root node and no parenting: every mesh object sits directly in the scene.
2. **Remap materials to the five slots.** For each source material take its base colour (or the average colour of its texture) and bucket it:
   - emissive, or named like eye, light, glow, screen, lamp → `HB_Glow`
   - alpha below 0.9, or named like glass, window, lens → `HB_Glass`
   - metallic above 0.6, or luminance below 0.12 with saturation below 0.25 → `HB_Trim`
   - of the rest, the bucket with the **largest surface area** → `HB_Primary`
   - everything else → `HB_Secondary`
   - A source with more than two paint colours: merge by hue. Hues within 40° of the primary join Primary, the others join Secondary.
3. **Drop all image textures** on bots, ship and props. Environment surfaces follow 3.2.
4. **Split** so each mesh object has one slot. Join objects with the same slot that move together, until the object count is within budget.
5. **Add the eye or visor** if the source has none: a `HB_Glow` object on a dark backing plate, shape from 4.2, on the forward face.
6. **Bevel and shading:** bevel hard edges per 4.1 where the triangle budget allows. Flat faces flat-shaded, bevels smooth (auto-smooth at 30°).
7. **Bake grayscale vertex colour** per 3.2 into the colour attribute named `Col`.
8. **Normalise scale and origin** (7.3).
9. **Export** `.glb` to `art/out/<family>/<name>.glb`, and render previews to `art/renders/<family>/`.
10. **Record** the asset in `art/assets.json` and `art/ASSETS.md`: source pack, author, licence, URL, and what was changed.

### 7.3 Conventions

- **Units:** 1 glTF unit = 1 Roblox stud (ASSUMED; `roblox-constraints.md` decides the import scale).
- **Up axis:** +Y up in the `.glb`.
- **Forward:** the eye or visor faces **−Z** in the `.glb`. This matches Roblox's forward (LookVector). In Blender that means the model faces **+Y** before export with the exporter's "+Y Up" option on. Note for viewer authors: the glTF spec suggests +Z as front, so a three.js camera must sit on the −Z side to see the face.
- **Origin:** the asset's origin is the scene's world origin (0, 0, 0), at the centre of the base. The lowest vertex is at Y = 0. X and Z are centred on the bounding box. Floating bots (Orbiters, Driftlings) still put their lowest point at Y = 0; hover height is added in code.
- **Size:** each bot is scaled so its height matches the table in 4.1 at size 1.0×. Size rolls (0.6× to 2.2×) are applied in code.
- **Names:** files are `family_modelname.glb` in lower snake case. Objects are `<slot>_<part>`, for example `glow_eye`, `primary_body`, `trim_leg_l`.
- **Budgets (ASSUMED until the constraints file exists):** bot at most 6,000 triangles in total and 12 objects; prop at most 1,500 triangles and 4 objects; set piece at most 10,000 triangles per object. No skinned meshes, no armatures, no animation in the file. Movement is done in code by moving the objects.
- **Pivots for animated parts:** a part that rotates (ring, leg, tool arm) is its own object, with its own object origin at the joint. All other objects keep their origin at the world origin.

### 7.4 Preview renders

Every asset gets the same three renders so the sets can be compared side by side:
- `*_hero.png`: 1024×1024, three-quarter view (camera yaw 30° to the right of forward, pitch 15° down, 35° field of view), Dock Ring lighting, transparent background.
- `*_sil.png`: 256×256 front view, solid black on white. Used for the 64 px test and the IoU lint.
- `*_lite.png`: 512×512, same camera as hero, no bloom, one white key light and flat ambient. This proves the asset reads without glow.

Blender: Cycles on CPU, 64 samples with denoise, Filmic or AgX. Do not rely on EEVEE or the GPU.

## 8. Hero frame

This is the thumbnail (1920×1080) and the first screen of the v2 mockup. It follows PLAN.md 1.11.

**Camera:** low, about 2 studs off the deck, looking up 12°, 40° field of view. The horizon is tilted 6° clockwise for energy.

**Layout, in thirds:**
- **Left third, foreground:** the player avatar seen from three-quarter back, feet at the bottom-left, leaning back against the pull. The avatar is about 38% of the frame height. Arm raised, beam emitter in hand. Rim-lit cyan on the right side by the beam.
- **The beam:** runs from the emitter at about (28%, 62%) up and right to (62%, 40%), as a thick diagonal. It is the brightest thing in the frame. Width about 3% of the frame height, with a halo three times as wide. Small chevrons flow toward the player.
- **Right of centre, mid-ground:** the **Colossal golden Mech Strider** (Walker family, Legendary). It is about 78% of the frame height, twice the avatar's height in the scene, tilted 15° toward the camera as it is dragged. Yellow body `#F2C230`, charcoal legs `#2A2D38`, visor bar glowing `#FFC23D`. Three claws of cyan light grip its chest. Its top breaks slightly out of the frame.
- **Background right, upper:** a magenta **Driftling** (`#E845B8`) at about (84%, 22%), 12% of frame height, slightly blurred.
- **Background left, upper:** a cyan **Orbiter** (`#58C7F2`) at about (14%, 20%), 10% of frame height, rings mid-spin.
- **Far background:** the ringed planet low on the right, behind the Strider, its lit edge (`#7A5BD6`) making a rim behind the Strider's silhouette. Ring `#C9B8FF` cuts diagonally, opposite to the beam's angle, so the two lines form an X centred on the Strider.
- **Ground:** a strip of the dock at the bottom: dark deck, bone-paint rim, cyan deck lines leading toward the Strider. Two small docked bots on pads at far left, out of focus.
- **Sky:** the space gradient from `#05030D` at the top to `#34186B` at the horizon, with nebula wisps `#8A2F9E` behind the Orbiter and about 150 stars.

**Light:** key `#C9B8FF` from the upper left. Rim `#3FF0FF` from the beam on everything facing it. A warm gold bounce from the Strider on the deck below it.

**Text layer (added after the render):**
- Wordmark "HAULBEAM" in Michroma, bottom-left, 96 px at 1080p, white-to-cyan vertical gradient (`#FFFFFF` to `#3FF0FF`), cyan glow.
- Ribbon "HAUL IT IN" in Titillium Web 900, on a `#FFC23D` band with `#0A0718` text, tilted −4°, above the wordmark.
- Weekly badge, top-right corner, a 160 px circle in `#FF4FD8` with `#0A0718` text.
- Keep the central 60% of the frame free of text. The icon crop (512×512) is the Strider's face on violet, no text.

**In the v2 mockup** the same scene is the first screen, live in three.js: the Strider sways on the beam, the Orbiter's rings spin, chevrons flow, stars drift at 2 px per second. The HUD fades in over it after 1.2 s.

RULES for the hero frame: at thumbnail size 480×270 the wordmark is still readable and the beam, avatar and Strider are each recognisable. Squinting, there are three value groups only: dark space, mid-tone figures, bright beam.

## 9. How to check each rule

| Rule | Check |
|---|---|
| Hexes, contrast, ΔE, fog, slot names, per-model pairs and the model lightness band (2.6) | `python3 -I art/tools/check_palette.py` exits 0 |
| Only five materials, exact names | List materials in each `.glb`; any other name fails |
| One slot per object, object and triangle budgets | Count per `.glb` |
| No image textures on bots and props | `.glb` has zero images |
| Slot surface shares (3.1) | Sum triangle area per slot |
| Solid silhouette (4.1) | Black pixels in `_sil.png` are at least 35% of their bounding rectangle |
| Eye is at least 6% of the front silhouette | Compare Glow front-projected area to the `_sil.png` mask |
| Reads at 64 px, IoU at most 0.75 across families | Downscale `_sil.png` to 64×64 and compare masks |
| Reads without bloom | Look at `_lite.png` |
| Origin and axis | Lowest vertex Y = 0 (±0.01), bounding box centred on X and Z, Glow eye centroid has negative Z |
| Height | Bounding-box height equals the 4.1 table (±2%) |
| Thinnest part at least 8% of height | Smallest bounding-box side of any non-Glow object |
| Licence recorded | Every file in `art/out` has an entry in `art/assets.json` |

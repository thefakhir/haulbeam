# Game passes and private servers

Haulbeam sells looks only. The two game passes unlock cosmetics: beam colours and dock themes.
A pass never changes Scrap, rolls, Beam Power, bots, upgrades or towing. The specs check this
(`tests/specs/shop.spec.ts`, `tests/node/shop.test.ts`).

## How the ids work

The passes are listed in `content/shop.json5`. Each one has a `passId`:

- `0` means the pass has not been created yet. The shop shows COMING SOON, the client never
  shows a purchase prompt for it, and the server never checks or grants it.
- Any other number is the game pass id from the Creator Dashboard. The shop reads the live
  price from Roblox, so prices are set on the dashboard, not in content.

## Creating the passes (experience owner, Creator Dashboard)

A game pass belongs to one experience, and content holds one id per pass. The ids in
`content/shop.json5` must therefore be the passes of the experience that build is published to.
The plan for that:

- Until PROD launches, leave the ids at 0 and test the shop in TEST with `/passgrant` (below).
  If you want to try a real purchase first, create the passes on TEST, paste the TEST ids, and
  put them back to 0 (or the PROD ids) before the build is promoted.
- At PROD launch, create the passes on the PROD experience and paste the PROD ids. A TEST build
  with PROD ids would offer passes of another experience, so test the wear path there with
  `/passgrant` instead of buying.

**With the script.** `scripts/game-passes.sh --target prod --yes-prod --dir <folder with the
pass icons>` creates both passes from the table below (name, description, suggested price, for
sale) with the icons named in `store/manifest.json`, after listing the experience's passes and
skipping any name that already exists. It prints the `passId` lines to paste (next section). Run
it with `--dry-run` first: it shows every request and sends nothing. The script reads this table,
so keep its rows (`key` in content, Name, Suggested price, Description) in this shape; a Name that
differs from `displayName` in `content/shop.json5` stops it. `--target prod` needs `--yes-prod`,
given only once the owner approved creating the passes.

**By hand** (the same result):

1. Creator Dashboard > the experience > Monetization > Passes > Create a Pass.
2. Fill in the name, description and icon below, then save.
3. Open the pass > Sales, turn on "Item for Sale" and set the price.
4. Copy the pass id (the number in the pass's URL, also shown on the pass page).

| Field | Beam Colour Pack | Dock Theme Pack |
|---|---|---|
| `key` in content | `beam_pack` | `dock_pack` |
| Name | Beam Colour Pack | Dock Theme Pack |
| Suggested price | 99 Robux | 79 Robux |
| Description | Four new colours for your tow beam: Nova White, Plasma Violet, Rose Quartz and Deep Teal. Looks only: it never changes towing, Scrap or your bots. | Three themes for your dock's deck and pad lights: Nebula, Rust Moon and Void Edge. Looks only: it never changes income, Scrap or your bots. |
| Icon subject | Four beam ribbons fanning out from one emitter, one per colour (`#F2EEFF`, `#B45CFF`, `#FF9EB0`, `#00C2A8`) | One round dock pad seen from above at 3/4, its ring glowing `#FF4FD8` on a `#2A1D3F` deck, with `#FF7A1A` and `#B79CFF` ring arcs behind it |

The suggested prices are a starting point for cosmetic packs in a small experience; change them on
the dashboard at any time without a code change.

**Icon spec (both passes):** 512 x 512 PNG. Roblox shows pass icons in a circle, so keep the
subject inside the central circle (about 400 px across) and nothing important in the corners.
Background: the bible's space gradient (`#05030D` at the top to `#34186B` at the bottom). No text,
no Robux symbol, no prices, no real logos. The shapes follow the art bible (chunky, rounded,
flat colour, cyan or the cosmetic's own colour as the only glow).

## Pasting the ids in

1. In `content/shop.json5`, replace `passId: 0` with the real id for each pass.
2. Run `scripts/content.sh` (validates and regenerates `src/shared/content/generatedShop.ts`).
3. Run `scripts/check.sh` with the shop specs, commit both files and publish to TEST as usual.

Validation refuses a negative or fractional id, and two passes with the same non-zero id.

## Testing before the passes exist

In TEST (or Studio), the experience owner can type `/passgrant beam_pack` or
`/passgrant dock_pack` in chat. It grants the pass's cosmetics as a purchase would, behind the same
owner-and-universe gate as `/grant`. The grant is saved like any other; `/resetme` clears it (a
debug grant is not remembered for the session, so the reset does not put it back).

## Private servers

Private servers need no code. Creator Dashboard > the experience > Monetization > Private Servers:
turn them on and set the monthly price (the lowest price the page allows is a good start). Players
rent one from the Servers tab on the experience page; the in-game shop says so and links nowhere.

# Red Tide Art Style Guide

This is the enforced specification for all generated art. The scripts in
`src/tools/genart` honour these rules, the renderer in `src/engine/render`
honours the runtime rules, and the coverage/determinism tests guard them. Every
asset is **100% original**, generated procedurally in-repo. No EA or other
copyrighted art, icon, logo, or insignia is used anywhere (see `CREDITS.md`).

## North star: identifiability first

The player must be able to answer three questions about anything on screen in
one glance, without clicking:

1. **What is it?** Each building category and each unit reads as a distinct
   silhouette, not a coloured box with a tiny glyph.
2. **Which faction?** Western Pact and Red Union differ in both palette and
   shape language, so the side is clear even in greyscale-ish lighting.
3. **Whose is it (mine or the enemy's)?** The renderer draws an owner
   (player-colour) ground ring / base plate under every unit and building, so
   two Red Union players are still told apart.

Visual polish (shading, orientation, animation) serves that goal; it never
comes at the cost of legibility. When a choice trades "prettier" against
"clearer", pick clearer.

### Original-content guardrail

No real-world or EA insignia, unit names, building names, or logos. Faction
marks are **original geometric shapes only**: the Western Pact uses a *chevron*
(a simple angular "^"), the Red Union uses a *diamond/lozenge*. Do not draw a
hammer-and-sickle, a star used as a national emblem, an eagle, or any
trademarked device. Do not introduce denylisted strings (see the denylist test
in `src/game/data/index.test.ts`) into sprite keys, data, or this guide.

## Perspective and lighting

- Classic high-angle 3/4 top-down look (the俯视 3/4 feel of the genre),
  rendered original.
- Consistent light from the **top-left** (`LIGHT = (-0.707, -0.707)` in
  `src/tools/genart/style.ts`). Highlights fall on the upper-left of forms,
  shadows on the lower-right. Every form carries a soft drop shadow toward the
  lower-right so units and buildings sit on the ground rather than float.

## Geometry

- **Tile size:** 24 px grid, matching `TILE_SIZE` in `src/engine/types.ts`.
- **Terrain tiles:** one 24x24 cell per tile type (see Terrain below).
- **Buildings:** sized to whole-tile footprints, rendered inside a 72 px
  (`BUILDING_CELL`, 3x3 tile) square cell and centred; non-directional.
- **Unit sprite box:** 48x48 (`UNIT_BOX`). Infantry are drawn smaller (~32 px,
  `INFANTRY_BOX`) inside the box. Units render **8 facings** (frames 0..7) and
  may carry optional move/fire frames (see Animation).
- **Effects / UI:** 24x24 cells, non-directional.

Box sizes live in `src/tools/genart/style.ts` and must not shrink; new detail
fits inside the existing cells so the atlas packer and the coverage test stay
valid.

## Facings

8 facings in the engine convention used by `transform.facing`:

| frame | 0 | 1  | 2 | 3  | 4 | 5  | 6 | 7  |
|-------|---|----|---|----|---|----|---|----|
| dir   | E | NE | N | NW | W | SW | S | SE |

`facing` is an integer `0..7`, `0 = east`, counter-clockwise. The atlas stores
the 8 frames left-to-right; `frameForFacing` in `src/engine/render/atlas.ts`
selects the frame. Directional features (turret, barrel, nose, wake) must
rotate with the facing so the unit visibly points the right way; the body
footprint stays readable at every angle.

## Palette and faction visual languages

Small, cohesive ramps (shadow -> base -> mid -> light -> highlight) live in
`src/tools/genart/style.ts` and are the single source of truth. The atlas bakes
in **faction** colour only; **owner/player** colour is added at runtime by the
renderer (see Owner distinction), so the same faction sprite serves every
player.

### Western Pact (allies): cool steel / blue

- **Palette:** `ALLIES_RAMP`, cool steel-blue (dark navy shadow through a pale
  blue highlight).
- **Shape language:** clean, aerodynamic, rounded-but-angular. Chamfered
  corners, sloped armour, smooth hull tops. High-tech and precise.
- **Signature details:** a glowing **blue cockpit / vent / sensor** accent
  (the one warm-cool contrast point), thin bright panel seams, antenna or
  sensor fins on tech structures.
- **Faction mark:** a small original **chevron** ("^") where a side badge is
  wanted. No real insignia.

### Red Union (soviets): olive / red

- **Palette:** `SOVIETS_RAMP`, olive drab to rust red (dark maroon shadow
  through a warm tan highlight).
- **Shape language:** heavy, boxy, riveted. Thick slab armour, blunt corners,
  oversized barrels and exhausts. Industrial and brutal.
- **Signature details:** a **red glow / ember** accent (vents, lamps, barrel
  mouths), visible rivets and plating seams, stubby smokestacks.
- **Faction mark:** a small original **diamond/lozenge** where a side badge is
  wanted. Use a geometric chevron/diamond as the generic "star-like" mark; no
  hammer-and-sickle, no national star.

### Neutral: shared steel-grey

- **Palette:** `NEUTRAL_RAMP`, steel-grey, used for the shared economy/tech
  spine buildings and the Base Crawler (MCV). Neutral buildings still get the
  owner ring at runtime so capture/ownership stays clear.
- **Per-owner faction accent (runtime):** the atlas has a single neutral frame
  per shared building, so the body is identical for both sides. The renderer
  (`world.ts`) therefore overlays an **owner-faction accent trim** on shared
  buildings only, driven by the owning player's faction: cool steel-blue for
  Western Pact, warm olive/red for Red Union (`accentFactionColor` in
  `overlays.ts`). This makes the same barracks / war factory / refinery read as
  its side without changing the data `faction` tag or sprite key. Faction-
  specific structures already bake their palette into the frame and are skipped
  (`shouldAccentBuilding`). It reinforces, and does not replace, the owner ring
  (player colour) and the faction colour strip.

### Terrain ramps

A shared neutral ramp set (`TERRAIN` in `style.ts`): grass, dirt, water, rock,
road, ore, gem, plus a shore transition. Terrain is low-contrast and desaturated
relative to units so sprites pop against it. Ore/gem tiles carry bright glints
to read as harvestable. The renderer is expected to consume these terrain tiles
(blit the atlas frame per tile) rather than flat-fill colours, falling back to
the flat `TERRAIN_COLORS` only until the tile atlas is decoded.

## Buildings: one distinct silhouette per category

Every building category must read apart by **overall shape and a signature
feature**, not merely by a glyph on an identical box. The footprint still drives
the base rectangle, but each category adds distinguishing massing on top. Within
a category the two faction languages (above) restyle the same silhouette.

| category    | id examples                          | silhouette + signature feature |
|-------------|--------------------------------------|--------------------------------|
| `yard`      | `yard` (Construction Yard)           | Big 3x3 block with a corner **crane/gantry arm** and a wide roll-up door; the unmistakable base anchor. |
| `power`     | `power-plant`, `advanced-power-plant`| Low hall with **cooling towers / stacks**; advanced variant adds a second taller stack and a glowing core vent. |
| `refinery`  | `ore-refinery`, `ore-silo`           | Refinery: hopper + **docking bay notch** for the harvester + pipework; silo: squat **cylindrical tank** with a domed top. |
| `barracks`  | `barracks`                           | Rectangular hall with a **front door + flag/antenna** and a small drill-yard apron. |
| `factory`   | `war-factory`, `naval-yard`, `airfield` | War factory: wide **roll-up vehicle door + chevron hazard stripe**; naval yard: **slipway/water notch**; airfield: flat apron with a **runway strip + control tower**. |
| `radar`     | `radar-post`                         | Tower block topped by a **rotating dish** and a tall mast. |
| `tech`      | `tech-lab`, `service-depot`          | Tech lab: small domed lab with **sensor dishes/antennae**; service depot: open **repair bay with gantry and a wrench-pad marking**. |
| `defense`   | faction-specific (below)             | Small 1x1 emplacement with a prominent **weapon** on top (barrel / spire / cannon). |
| `super`     | faction-specific (below)             | Largest, most elaborate structure; unique per faction (below). |
| `wall`      | `wall`                               | Low 1x1 **crenellated slab**, connectable look, clearly not a building. |

### Faction-specific defenses and superweapons

- **Western Pact defenses:** `allies-bunker` (low sandbag/steel pillbox with a
  slit and a short barrel), `allies-beam-spire` (slender **spire with a focusing
  lens** and blue energy glow), `allies-veil-tower` (thin tower with a **field
  emitter ring**, no barrel: a support structure).
- **Western Pact super:** `allies-rift-gate` (large ring/arch **gateway**
  framework with an energy core; reads as a portal).
- **Red Union defenses:** `soviets-flak-cannon` (boxy mount with **twin
  upward-angled barrels**), `soviets-arc-tower` (heavy pylon with **coil rings**
  and a red arc emitter at the tip).
- **Red Union supers:** `soviets-atlas-missile` (2x3 **silo with blast doors**
  and a missile nose visible), `soviets-aegis-field` (squat **dome/field
  projector** with a pulsing core).

Build / damaged / destroyed states are a later feature's concern; the baseline
spec requires at minimum the clean (healthy) sprite per the table.

## Units: distinct body per role and per unit

Role sets the broad body plan; the specific unit varies the silhouette so two
units of the same role are told apart. All units draw 8 facings.

### Infantry (~32 px body inside the 48 box)

Small body with a head and a **role prop** that identifies the soldier:

- Western Pact: `rifleman` (upright, short rifle), `engineer` (toolbox/no
  weapon, hard-hat read), `marksman` (long thin rifle, prone-ish low stance),
  `rocketeer` (backpack jets + stubby launcher; drawn slightly raised for air
  domain).
- Red Union: `trooper` (bulky rifle), `engineer` (toolbox), `pyro` (tank on
  back + nozzle, warm glow), `irradiator` (canister backpack + emitter wand,
  faint green-tint accent inside the olive/red ramp).

Props rotate with facing; the body stays compact and casts a small shadow so
infantry read as people, not pucks.

### Vehicles (48 px hull)

Hull + **distinct turret/barrel** per unit, oriented to the facing:

- Western Pact: `scout-buggy` (small open-wheel buggy, light MG), `hunter-tank`
  (rounded turret, medium barrel), `phantom-tank` (sleek low hull, long thin
  barrel, faint cloak shimmer accent).
- Red Union: `scout` (bike, very small), `rhombus-mbt` (wide boxy turret, thick
  barrel), `arc-tank` (coil emitter instead of a barrel, red arc tip),
  `doomhammer` (huge double-length hull, oversized cannon, extra road wheels,
  clearly the heaviest land unit).

Barrel length, turret shape, and hull size are the primary differentiators;
colour alone is never relied on.

### Harvesters (bulky, with a bucket)

`allies-warp-harvester` and `soviets-ore-crawler`: big slow bodies with a
visible **collector bucket / intake** at the front and an ore bin on the back.
Soviet variant boxier and larger. No weapon.

### Aircraft (swept wings)

`allies-interceptor`, `soviets-talon`, and the `allies-rocketeer` (jump-jet
infantry): a swept **delta/arrow** pointing along the facing, with a cockpit
dot and (for jets) a thin engine glow. Aircraft sit visually "above" via a
longer drop shadow offset.

### Ships (long hull)

`allies-frigate`, `soviets-siege-cruiser`: an **elongated hull** with a bow, a
superstructure block, and a turret; the Siege Cruiser is noticeably longer with
a larger main gun. A short wake trails the stern opposite the facing.

### The Base Crawler (MCV)

`base-crawler` (neutral): a large boxy transport with tracks and a folded
deploy structure on top, drawn in the neutral ramp. Reads as "deployable", not
a combat tank.

## Animation (optional move/fire frames)

Facings are mandatory (8). Beyond that, units may carry a small number of
extra frames for motion, consumed by the renderer/animation layer when present:

- **Move:** 1 to 2 frames (tread/leg offset, wake bob) cycled while the unit is
  moving.
- **Fire:** 1 recoil/flash frame shown briefly on weapon discharge, paired with
  an `effect/muzzle-flash`.

Build (construction rise), landing dust, and explosion are handled by effects +
renderer, not by per-unit frames. Any extra frames must keep the atlas within
its power-of-two bounds and keep generation deterministic.

## Effects

Non-directional effect sprites keyed `effect/<name>`, blitted by the renderer at
impact/feedback points: at minimum `muzzle-flash`, `explosion`, `tracer`,
`smoke`, `shield`. The overhaul additionally expects **landing dust** (for the
auto-placed finished-building drop) and richer smoke so feedback reads clearly.
Flames use a warm shadow->highlight ramp; smoke a grey ramp; shields a cool
translucent ring.

Combat feedback is wired view-side in `MatchView` from the sim's
`projectileImpact` event (read-only, wall-clock timed, never mutating the sim):
`effect/impact` plays a short burst at every hit, and `effect/beam` draws an
energy line from attacker to target for `beam`-kind weapons (the allied Beam
Spire and soviet Arc Tower). `effect/dust` plays on the building-landing drop.

## UI chrome

Non-directional UI sprites keyed `ui/<name>` give the HUD a cohesive,
professional RTS skin: cursors (`cursor-default`, `cursor-move`,
`cursor-attack`), a beveled `button`, a `panel` frame, and a minimap `blip`.
The overhaul expects these to support a RA2-style sidebar: panel borders,
beveled buttons, a selection bracket, and an original faction badge glyph
(chevron / diamond) usable in the HUD. Cursors and chrome use a steel base with
a single bright accent; the attack cursor is red.

**Runtime wiring.** `MatchView` sets the canvas cursor from `ui/cursor-default`
(hotspot at the arrow tip) and swaps to `ui/cursor-attack` (centred hotspot)
while attack-move is armed. The world renderer draws the selection marquee from
`ui/select-bracket` and stamps the owner's faction badge (`ui/badge-allies` /
`ui/badge-soviets`) on the hover/selection name label. The minimap marks the
current selection with `ui/blip`. The `button` / `panel` / `panel-corner`
sprites are the atlas reference for the sidebar skin, which the HUD renders in
the DOM with matching steel colours (the HUD stays DOM-only per golden rule 1),
so those three are intentionally not blitted to the canvas; `cursor-move` is
kept in the set as the pan/command-cursor reference.

### Build-palette icons

Every build-palette entry shows a **small centred sprite thumbnail** of the
building or unit it produces (not text alone), so the player picks by picture.
Icons are produced from the same atlas frames (buildings use their single
frame; units use facing 0 / a dedicated icon frame), blitted by the HUD through
the atlas provider. The HUD keeps the name + price label beside the thumbnail.

## Owner (player-colour) distinction: runtime, not baked

The atlas stays **faction-coloured only**. The renderer
(`src/engine/render/world.ts`) draws an **owner ring / base plate** under every
unit and building using `player.color` (resolved from the entity's `owner`
component). This guarantees two players of the same faction are distinguishable
and that mine-vs-enemy is unambiguous:

- Units: a thin elliptical **ground ring** in the owner colour beneath the
  sprite (sized from the selection radius).
- Buildings: an owner-colour **base plate / outline** around the footprint.

The ring is always drawn (not only on selection) so ownership never depends on
interaction. Selection adds a brighter bracket on top (see below).

## World-space HUD overlays: always legible

The renderer draws, in world space, so the player never has to guess what a
thing is or how hurt it is:

- **Persistent slim health bar** above every unit/building that has a `health`
  component (green -> yellow -> red via `healthColor`), not only for the
  selected entity. It stays slim so it does not clutter.
- **Faction colour strip:** a short bar (Western Pact blue / Red Union red /
  neutral grey) adjacent to the health bar, encoding faction at a glance
  independent of the owner ring (which encodes player).
- **Type badge / icon:** a tiny category/role badge (e.g. a mini build-icon or
  a category glyph) near the entity marking what it is.
- **Name label:** the unit/building display name (`def.name`) shown on
  **hover and selection**, and optionally as a small persistent label when
  zoomed in; drawn with a dark backing for contrast. Labels must never leak the
  real-world/EA names; they come straight from the original `def.name` values.
- **Selection bracket:** selected entities get a brighter corner bracket on top
  of the always-on owner ring.

These overlays read world state only (golden rule 1) and never mutate the sim.
Label text, badge, and colours all derive from already-available render-time
data: `owner -> player.color`, `health.hp/max`, and
`unitKind`/`buildingKind -> def.name / faction / category / role`.

## Output

- Power-of-two atlas PNGs in `src/assets/atlases/`:
  `terrain.png`, `buildings.png`, `units.png`, `effects.png`, `ui.png`.
- One JSON frame map per atlas (same base name), keyed by the `sprite` strings
  used in `src/game/data`. Unit maps mark `directional: true` and carry 8
  frames (plus any optional move/fire frames); others carry a single frame.
- PNGs are RGBA8, encoded with a zero-dependency encoder using stored (raw)
  zlib blocks, so generation is **byte-for-byte deterministic**: re-running
  `npm run genart` produces identical files.

### Sprite-key contract (do not break)

- Data sprite keys follow `building/<faction>/<id>` and `unit/<faction>/<id>`
  and are the atlas contract; they must **not** be renamed. New keys may be
  **added** (e.g. `effect/*`, `ui/*`, icon frames) but every data sprite key
  must resolve to a generated frame (`src/tools/genart/genart.test.ts` and
  `validateData` enforce this).
- All detail derives from a **per-key seeded RNG** (`rngForKey` in `draw.ts`).
  No `Math.random` and no time input anywhere in the pipeline.

## Regeneration

```
npm run genart
```

Writes every atlas PNG + JSON into `src/assets/atlases/`. After **any** change
to a genart script you must run `npm run genart` and commit the regenerated
`*.png` + `*.json` so `git status` is clean (determinism is a tested contract).
The runtime loads the atlases through `src/engine/render/atlasProvider.ts`,
which implements the engine's `SpriteProvider` interface and replaces the
placeholder provider in `src/engine/render/sprites.ts`.

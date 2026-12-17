import { describe, it, expect } from "vitest";
import { FIXED_STEP_MS, TILE_SIZE, type EntityId } from "../../engine/types";
import { createMission, type MissionDef, type MissionResult } from "./mission";
import { ALL_MISSIONS, ALLIED_CAMPAIGN, SOVIET_CAMPAIGN } from "./index";
import { alliesM1 } from "./allies/m1";
import { alliesM2 } from "./allies/m2";
import { alliesM3 } from "./allies/m3";
import { sovietsM1 } from "./soviets/m1";
import { sovietsM2 } from "./soviets/m2";
import { sovietsM3 } from "./soviets/m3";
import type { MissionRuntime } from "./mission";

/** Step a runtime up to `maxTicks`, stopping once it ends. */
function run(runtime: MissionRuntime, maxTicks: number): void {
  for (let i = 0; i < maxTicks && !runtime.isOver; i++) runtime.step();
}

/** Destroy every entity a player owns (buildings + units). */
function wipePlayer(runtime: MissionRuntime, playerId: number): void {
  const world = runtime.world;
  const doomed: EntityId[] = [];
  for (const e of world.ecs.query("owner")) {
    if (world.ecs.get(e, "owner")!.playerId === playerId) doomed.push(e);
  }
  for (const e of doomed) world.ecs.destroy(e);
}

/** Move every unit a player owns onto a tile (teleport for scripted tests). */
function teleportUnits(runtime: MissionRuntime, playerId: number, tx: number, ty: number): void {
  const world = runtime.world;
  for (const e of world.ecs.query("unitKind", "owner", "transform")) {
    if (world.ecs.get(e, "owner")!.playerId !== playerId) continue;
    const tf = world.ecs.get(e, "transform")!;
    tf.pos = { x: (tx + 0.5) * TILE_SIZE, y: (ty + 0.5) * TILE_SIZE };
    const mob = world.ecs.get(e, "mobility");
    if (mob) mob.path = undefined;
  }
}

/** Destroy a single captured entity by player + defId. */
function destroyFirst(runtime: MissionRuntime, playerId: number, defId: string): void {
  const id = (runtime.ctx.spawned.get(playerId)?.get(defId) ?? [])[0];
  if (id) runtime.world.ecs.destroy(id);
}

describe("campaign registry", () => {
  it("has three missions per faction with ascending order", () => {
    expect(ALLIED_CAMPAIGN.map((m) => m.order)).toEqual([1, 2, 3]);
    expect(SOVIET_CAMPAIGN.map((m) => m.order)).toEqual([1, 2, 3]);
    expect(ALL_MISSIONS).toHaveLength(6);
  });

  it("every mission has unique id, briefing, objectives and a buildable trigger set", () => {
    const ids = new Set<string>();
    for (const m of ALL_MISSIONS) {
      expect(ids.has(m.id)).toBe(false);
      ids.add(m.id);
      expect(m.briefing.length).toBeGreaterThan(0);
      expect(m.objectives.length).toBeGreaterThan(0);
      const rt = createMission(m);
      expect(rt.world.players.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("uses only original faction names in briefings (no EA lore)", () => {
    const banned = /red alert|tiberium|tanya|kirov|einstein|gdi|nod|allied forces of/i;
    for (const m of ALL_MISSIONS) {
      for (const para of m.briefing) expect(para).not.toMatch(banned);
    }
  });
});

// ---------------------------------------------------------------------------
// Mission 1 (escort) — allies + soviets share the same structure.
// ---------------------------------------------------------------------------

interface EscortSpec {
  def: MissionDef;
  raiderPlayer: number;
  escorteePlayer: number;
  escorteeDef: string;
  /** Tile the escortee must reach to finish. */
  finishTile: { tx: number; ty: number };
  stationTile: { tx: number; ty: number };
}

function escortSpecs(): EscortSpec[] {
  return [
    {
      def: alliesM1,
      raiderPlayer: 1,
      escorteePlayer: 2,
      escorteeDef: "allies-engineer",
      finishTile: { tx: 25, ty: 10 },
      stationTile: { tx: 21, ty: 10 },
    },
    {
      def: sovietsM1,
      raiderPlayer: 1,
      escorteePlayer: 2,
      escorteeDef: "soviets-engineer",
      finishTile: { tx: 2, ty: 10 },
      stationTile: { tx: 6, ty: 10 },
    },
  ];
}

describe("escort missions (m1)", () => {
  for (const spec of escortSpecs()) {
    describe(spec.def.id, () => {
      it("is won by clearing raiders, reaching the escortee and walking them out", () => {
        const rt = createMission(spec.def);
        let result: MissionResult | undefined;
        rt.onMissionOver((r) => (result = r));

        // 1. Clear the raider patrol.
        const clearObjId = spec.def === alliesM1 ? "clear-raiders" : "clear-ambush";
        wipePlayer(rt, spec.raiderPlayer);
        rt.step();
        expect(rt.state.objective(clearObjId)!.status).toBe("complete");

        // 2. Bring a player unit to the station (area trigger + ownership transfer).
        teleportUnits(rt, 0, spec.stationTile.tx, spec.stationTile.ty);
        rt.step();
        const reachId = spec.def === alliesM1 ? "reach-vane" : "reach-doryan";
        expect(rt.state.objective(reachId)!.status).toBe("complete");

        // 3. Walk the escortee (now owned by player 0) to the finish tile.
        const escortee = (rt.ctx.spawned.get(spec.escorteePlayer)?.get(spec.escorteeDef) ?? [])[0];
        const tf = rt.world.ecs.get(escortee, "transform")!;
        tf.pos = { x: (spec.finishTile.tx + 0.5) * TILE_SIZE, y: (spec.finishTile.ty + 0.5) * TILE_SIZE };
        run(rt, 5);

        expect(rt.outcome).toBe("won");
        expect(result?.outcome).toBe("won");
      });

      it("is lost when the escortee is destroyed", () => {
        const rt = createMission(spec.def);
        let result: MissionResult | undefined;
        rt.onMissionOver((r) => (result = r));
        destroyFirst(rt, spec.escorteePlayer, spec.escorteeDef);
        rt.step();
        expect(rt.outcome).toBe("lost");
        expect(result?.outcome).toBe("lost");
      });

      it("fires each trigger at most once", () => {
        const rt = createMission(spec.def);
        wipePlayer(rt, spec.raiderPlayer);
        destroyFirst(rt, spec.escorteePlayer, spec.escorteeDef);
        run(rt, 20);
        const clearId = spec.def === alliesM1 ? "raiders-cleared" : "ambush-cleared";
        expect(rt.fireCountOf(clearId)).toBeLessThanOrEqual(1);
        expect(rt.fireCountOf("lose-wipe")).toBeLessThanOrEqual(1);
      });
    });
  }
});

// ---------------------------------------------------------------------------
// Mission 2 (hold / defend) — win by surviving to the relief timer.
// ---------------------------------------------------------------------------

describe("defend missions (m2)", () => {
  for (const def of [alliesM2, sovietsM2]) {
    describe(def.id, () => {
      it("is won by surviving until the relief timer", () => {
        const rt = createMission(def);
        let result: MissionResult | undefined;
        rt.onMissionOver((r) => (result = r));
        // Fast-forward the world clock to just past the relief timer, then step
        // once so the trigger fires. (We skip the actual waves; the relief
        // trigger is time-gated.)
        rt.world.tick = Math.ceil(151_000 / FIXED_STEP_MS);
        rt.step();
        expect(rt.state.objective("survive")!.status).toBe("complete");
        expect(rt.outcome).toBe("won");
        expect(result?.outcome).toBe("won");
      });

      it("is lost when the Construction Yard is destroyed", () => {
        const rt = createMission(def);
        let result: MissionResult | undefined;
        rt.onMissionOver((r) => (result = r));
        destroyFirst(rt, 0, "yard");
        rt.step();
        expect(rt.state.objective("keep-yard")!.status).toBe("failed");
        expect(rt.outcome).toBe("lost");
        expect(result?.outcome).toBe("lost");
      });

      it("fires the relief trigger exactly once", () => {
        const rt = createMission(def);
        rt.world.tick = Math.ceil(151_000 / FIXED_STEP_MS);
        run(rt, 5);
        expect(rt.fireCountOf("relief")).toBe(1);
      });
    });
  }
});

// ---------------------------------------------------------------------------
// Mission 3 (assault / superweapon) — win by destroying the superweapon + base.
// ---------------------------------------------------------------------------

interface AssaultSpec {
  def: MissionDef;
  superDef: string;
  superObjective: string;
}

const assaultSpecs: AssaultSpec[] = [
  { def: alliesM3, superDef: "soviets-atlas-missile", superObjective: "destroy-atlas" },
  { def: sovietsM3, superDef: "allies-rift-gate", superObjective: "close-rift" },
];

describe("assault missions (m3)", () => {
  for (const spec of assaultSpecs) {
    describe(spec.def.id, () => {
      it("is won by destroying the superweapon and breaking the enemy base", () => {
        const rt = createMission(spec.def);
        let result: MissionResult | undefined;
        rt.onMissionOver((r) => (result = r));

        // Destroy the enemy superweapon -> superweapon objective complete.
        destroyFirst(rt, 1, spec.superDef);
        rt.step();
        expect(rt.state.objective(spec.superObjective)!.status).toBe("complete");

        // Wipe the rest of the enemy -> defeated -> break-base objective.
        wipePlayer(rt, 1);
        rt.step();
        run(rt, 5);
        expect(rt.state.objective("break-base")!.status).toBe("complete");
        expect(rt.outcome).toBe("won");
        expect(result?.outcome).toBe("won");
      });

      it("is lost when the superweapon countdown elapses with it intact", () => {
        const rt = createMission(spec.def);
        let result: MissionResult | undefined;
        rt.onMissionOver((r) => (result = r));
        rt.world.tick = Math.ceil(301_000 / FIXED_STEP_MS);
        rt.step();
        expect(rt.outcome).toBe("lost");
        expect(rt.state.objective(spec.superObjective)!.status).toBe("failed");
        expect(result?.outcome).toBe("lost");
      });

      it("is lost when the player is defeated", () => {
        const rt = createMission(spec.def);
        let result: MissionResult | undefined;
        rt.onMissionOver((r) => (result = r));
        wipePlayer(rt, 0);
        rt.step();
        expect(rt.outcome).toBe("lost");
        expect(result?.outcome).toBe("lost");
      });

      it("fires the superweapon-destroyed trigger exactly once", () => {
        const rt = createMission(spec.def);
        destroyFirst(rt, 1, spec.superDef);
        run(rt, 20);
        const trigId = spec.def === alliesM3 ? "atlas-down" : "rift-down";
        expect(rt.fireCountOf(trigId)).toBe(1);
      });
    });
  }
});

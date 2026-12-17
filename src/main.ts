import { installAtlasProvider } from "./engine/render/loadAtlases";
import { Menu } from "./game/ui/menu";
import { createSkirmish } from "./game/modes/skirmish";
import { MatchView } from "./game/modes/matchview";
import { didPlayerWin } from "./game/modes/victory";

/**
 * Screen router: Menu -> Skirmish setup -> Match -> Results -> back to Menu.
 *
 * The router owns the top-level flow and nothing else. Each screen is isolated:
 *   - the {@link Menu} overlay renders the main menu, setup and results screens
 *     and emits a `SkirmishConfig` when the player starts a match;
 *   - a match runs as a {@link SkirmishMatch} (deterministic sim + AI) driven by
 *     a {@link MatchView} (canvas/input/HUD/minimap/audio);
 *   - when the match declares a winner (or the player quits to menu) the view is
 *     disposed and the results screen (or main menu) is shown.
 *
 * This replaces the FEAT-004 demo bootstrap; the demo's render/input/HUD/audio
 * wiring now lives in MatchView, launched here per match.
 */

const app = document.getElementById("app");
if (!app) throw new Error("#app container missing");

// Install the real procedurally-generated sprite atlas once for the session.
installAtlasProvider();

const menu = new Menu();
menu.mount(app);

let activeView: MatchView | null = null;

function toMenu(): void {
  disposeMatch();
  menu.showMain();
}

function disposeMatch(): void {
  if (activeView) {
    activeView.dispose();
    activeView = null;
  }
}

function startMatch(config: Parameters<typeof createSkirmish>[0]): void {
  menu.hide();
  const match = createSkirmish(config);
  const localId = match.localPlayerId >= 0 ? match.localPlayerId : 0;

  match.onMatchOver((status) => {
    const won = didPlayerWin(status, localId, match.world);
    const draw = status.outcome === "draw";
    const durationSec = match.elapsedMs / 1000;
    // Let the final frame render, then surface the result over the frozen field.
    disposeMatch();
    menu.showResults({ won, draw, durationSec });
  });

  const view = new MatchView(match, app!, () => {
    // "Menu" button in the HUD: quit the match straight back to the main menu.
    toMenu();
  });
  activeView = view;
  view.start();
}

menu.setCallbacks({
  onStartSkirmish: (config) => startMatch(config),
  onBackToMenu: () => toMenu(),
});

menu.showMain();

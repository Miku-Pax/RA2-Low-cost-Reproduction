/**
 * Rendering subsystem barrel. Conforms to the `Camera` / `Renderer` contracts
 * in `10-interface-contracts.md` section 7.
 */
export { Camera, createCamera, clampZoom, MIN_ZOOM, MAX_ZOOM } from "./camera";
export type { CameraView, CameraBounds } from "./camera";
export {
  PlaceholderProvider,
  getSpriteProvider,
  setSpriteProvider,
  drawSprite,
  spriteKind,
  facingToVector,
} from "./sprites";
export type { SpriteProvider, SpriteDrawOptions, SpriteKind } from "./sprites";
export { Renderer, healthColor, playerColor } from "./world";
export type { RendererOptions } from "./world";
export { Minimap, MinimapLayout, minimapClickToCamera } from "./minimap";
export type { MinimapOptions } from "./minimap";

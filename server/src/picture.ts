// The picture module in workerd, which can't compile WebAssembly from bytes at run time: wrangler
// and the Vitest plugin import the file as a compiled module, as engine/src/load/workerd.ts does
// the rules'.
import type { GameState } from "@spirecrown/engine";
import module from "../wasm/spirecrown_picture_bg.wasm";
import { initSync, picture as draw } from "../wasm/spirecrown_picture.js";

initSync({ module });

/** The board as the game ended, 1200 by 630, as a PNG. */
export function picture(final: GameState): Uint8Array<ArrayBuffer> {
  return new Uint8Array(draw(final));
}

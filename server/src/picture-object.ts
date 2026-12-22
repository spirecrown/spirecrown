import { DurableObject } from "cloudflare:workers";
import type { GameState } from "@spirecrown/engine";
import { picture } from "./picture";

/**
 * Draws a game's picture, one object a game id. A Worker on the Free plan has 10 ms of CPU a
 * request and an encode takes more; a Durable Object has 30 seconds. It stores nothing.
 */
export class PictureObject extends DurableObject<Env> {
  render(final: GameState): Uint8Array<ArrayBuffer> {
    return picture(final);
  }
}

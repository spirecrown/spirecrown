import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seat, toRoom, visitLobby } from "../scripts/players";

let server: Server | undefined;
const upgraded = new Set<Duplex>();

/** A local server that hands each WebSocket upgrade to `upgrade`; its address. */
async function serve(upgrade: (request: IncomingMessage, socket: Duplex) => void): Promise<URL> {
  server = createServer();
  server.on("upgrade", (request: IncomingMessage, socket: Duplex) => {
    upgraded.add(socket);
    upgrade(request, socket);
  });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  return new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
}

/** Completes the WebSocket handshake (RFC 6455, section 4.2.2) and then says nothing. */
function silent(request: IncomingMessage, socket: Duplex) {
  const accept = createHash("sha1")
    .update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest("base64");
  socket.write(
    `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
}

/** Refuses the upgrade. */
function refused(_request: IncomingMessage, socket: Duplex) {
  socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
}

afterEach(() => {
  vi.useRealTimers();
  for (const socket of upgraded) socket.destroy();
  upgraded.clear();
  server?.close();
});

describe("players", () => {
  it("players: seating fails, naming the socket, when the server refuses the upgrade", async () => {
    const base = await serve(refused);
    const north = toRoom(base, "room", "north", {});
    const south = toRoom(base, "room", "south", {});
    await expect(seat(north, south)).rejects.toThrow("north's socket closed before it opened");
  });

  it("players: seating fails with the start's timeout when the room never answers", async () => {
    const base = await serve(silent);
    let hello = () => {};
    const said = new Promise<void>((resolve) => (hello = resolve));
    const north = toRoom(base, "room", "north", {}, (line) => {
      if (line.includes('"hello"')) hello();
    });
    const south = toRoom(base, "room", "south", {});
    await Promise.all([north.opened, south.opened]);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const failed = expect(seat(north, south)).rejects.toThrow(
      'north got no "sync" message within 15 seconds',
    );
    await said;
    await vi.advanceTimersByTimeAsync(15_000);
    await failed;
  });

  it("players: visiting the lobby fails, naming the socket, when the server refuses the upgrade", async () => {
    const base = await serve(refused);
    await expect(visitLobby(base, "lobby", {})).rejects.toThrow(
      "lobby's socket closed before it opened",
    );
  });
});

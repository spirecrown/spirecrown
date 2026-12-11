// The protocol's version. It imports nothing, so that a page can put it in an API address without
// loading the engine.

/**
 * The version of the messages and the rules that the server serves, which every online request
 * carries as `?v=`. Raise it when a change to the messages or the rules means a page built before
 * the change can't play against the server after it. The server serves exactly this version.
 */
export const PROTOCOL_VERSION = 1;

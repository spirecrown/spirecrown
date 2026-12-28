// Prints a new VAPID key pair as a private JWK, for `wrangler secret put VAPID_KEY`. The key is
// made here and goes only to the secret; nothing writes it to the repo.
void crypto.subtle
  .generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"])
  .then(({ privateKey }) => crypto.subtle.exportKey("jwk", privateKey))
  .then(({ kty, crv, x, y, d }) => console.log(JSON.stringify({ kty, crv, x, y, d })));

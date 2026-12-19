# `.gembarq.pkg` golden vectors (RFC-001 §11.4)

Fixed inputs and expected bytes for cross-implementation checks. CECI checked the earlier `gigiui-pkg-v1` vectors byte for byte on 2026-12-17 (D-18). These were regenerated on 2026-12-20 for the rename to Gembarq (magic `GEMBARQ\0`, context `gembarq-pkg-v1`, RFC A-30) and need CECI to check them again.
`cargo test -p gembarq-pkg --test golden_vectors` fails if any byte changes.
Regenerate only on an intentional format change: `GEMBARQ_BLESS=1 cargo test -p gembarq-pkg --test golden_vectors`.

## Vector 1

| File | Content |
|---|---|
| `vector1.manifest.jcs` | Exact signed bytes: RFC 8785 JCS of the manifest, `context = "gembarq-pkg-v1"`, `sequence = 12` |
| `vector1.payload.tar` | Deterministic ustar payload (`ir.json`, `source/demo.gembarq`; mode 0644, uid/gid 0, mtime 0) |
| `vector1.signatures.json` | `[{alg, key_id, sig}]` with `alg = "Ed25519"`; `sig` is unpadded base64url of a pure Ed25519 (RFC 8032) signature over `vector1.manifest.jcs` |
| `vector1.pkg` | Full binary framing (§11.2): `GEMBARQ\0`, `u16 1`, `u16 0`, `u32` manifest length, manifest, `u32` signatures length, signatures, `u64` payload length, payload (little-endian) |
| `vector1.trusted_keys.toml` | The matching public key |

**Signing key (TEST ONLY):** the RFC 8032 §7.1 TEST 1 secret key
`9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60`.
Public key (hex) `d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a`.

**`key_id`:** `dev:` + the first 16 lowercase hex characters of `blake3(public_key_bytes)` = `dev:6c31041268f47160`.

**Payload digest:** `blake3:` + 64 lowercase hex of `blake3(vector1.payload.tar)`.

`gembarq-pkg-v1` is this envelope's own domain-separation string; it is not CECI's signing scheme.
Algorithm names are `Ed25519` and, later, `ML-DSA-65` (whose FIPS 204 context string will also be `gembarq-pkg-v1`).

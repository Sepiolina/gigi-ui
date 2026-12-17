//! Algorithm-agile signature registry (RFC-001 §11.1, §11.4).
//!
//! Ed25519 (RFC 8032, pure, `verify_strict`) is registered now. ML-DSA-65 is added later as
//! another [`SignatureAlgorithm`] without changing the envelope.

use std::collections::BTreeMap;

use ed25519_dalek::{Signature, Signer as _, SigningKey, VerifyingKey};

/// A signature algorithm that can verify signatures over the exact manifest bytes.
pub trait SignatureAlgorithm: Send + Sync {
    /// Registry identifier used in `SignatureEntry::alg`.
    fn name(&self) -> &'static str;
    /// Returns `true` if `sig` is a valid signature of `message` by `public_key`.
    fn verify(&self, public_key: &[u8], message: &[u8], sig: &[u8]) -> bool;
}

/// Pure Ed25519 (RFC 8032) with strict verification (rejects small-order keys and
/// non-canonical signatures).
#[derive(Debug, Clone, Copy, Default)]
pub struct Ed25519;

impl Ed25519 {
    /// Registry identifier.
    pub const NAME: &'static str = "ed25519";

    /// Signs `message` with a 32-byte seed.
    #[must_use]
    pub fn sign(seed: &[u8; 32], message: &[u8]) -> [u8; 64] {
        SigningKey::from_bytes(seed).sign(message).to_bytes()
    }

    /// Derives the 32-byte public key from a seed.
    #[must_use]
    pub fn public_key(seed: &[u8; 32]) -> [u8; 32] {
        SigningKey::from_bytes(seed).verifying_key().to_bytes()
    }
}

impl SignatureAlgorithm for Ed25519 {
    fn name(&self) -> &'static str {
        Self::NAME
    }

    fn verify(&self, public_key: &[u8], message: &[u8], sig: &[u8]) -> bool {
        let Ok(pk) = <&[u8; 32]>::try_from(public_key) else {
            return false;
        };
        let Ok(sig) = <&[u8; 64]>::try_from(sig) else {
            return false;
        };
        let Ok(vk) = VerifyingKey::from_bytes(pk) else {
            return false;
        };
        vk.verify_strict(message, &Signature::from_bytes(sig))
            .is_ok()
    }
}

/// Map from algorithm name to implementation.
pub struct AlgorithmRegistry {
    algs: BTreeMap<&'static str, Box<dyn SignatureAlgorithm>>,
}

impl AlgorithmRegistry {
    /// An empty registry.
    #[must_use]
    pub fn empty() -> Self {
        Self {
            algs: BTreeMap::new(),
        }
    }

    /// The v1 registry: `ed25519` only.
    #[must_use]
    pub fn v1() -> Self {
        let mut reg = Self::empty();
        reg.register(Box::new(Ed25519));
        reg
    }

    /// Adds or replaces an algorithm.
    pub fn register(&mut self, alg: Box<dyn SignatureAlgorithm>) {
        self.algs.insert(alg.name(), alg);
    }

    /// Looks up an algorithm by name.
    #[must_use]
    pub fn get(&self, name: &str) -> Option<&dyn SignatureAlgorithm> {
        self.algs.get(name).map(AsRef::as_ref)
    }
}

impl Default for AlgorithmRegistry {
    fn default() -> Self {
        Self::v1()
    }
}

impl std::fmt::Debug for AlgorithmRegistry {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_list().entries(self.algs.keys()).finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(s: &str) -> Vec<u8> {
        (0..s.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
            .collect()
    }

    #[test]
    fn matches_rfc8032_test_1() {
        let seed: [u8; 32] =
            hex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60")
                .try_into()
                .unwrap();
        let pk = Ed25519::public_key(&seed);
        assert_eq!(
            pk.to_vec(),
            hex("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a")
        );
        let sig = Ed25519::sign(&seed, b"");
        assert_eq!(
            sig.to_vec(),
            hex(concat!(
                "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155",
                "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b"
            ))
        );
        let reg = AlgorithmRegistry::v1();
        let alg = reg.get("ed25519").unwrap();
        assert!(alg.verify(&pk, b"", &sig));
        assert!(!alg.verify(&pk, b"x", &sig));
        assert!(!alg.verify(&pk[..31], b"", &sig));
        assert!(reg.get("ml-dsa-65").is_none());
    }
}

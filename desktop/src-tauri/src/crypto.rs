use chacha20poly1305::{
    aead::{Aead, KeyInit},
    XChaCha20Poly1305, XNonce,
};
use rand::{rngs::OsRng, RngCore};
use std::sync::Mutex;
use zeroize::Zeroizing;

const SERVICE_NAME: &str = "com.tether.app";
const ACCOUNT_NAME: &str = "master_vault_key";

pub struct VaultKeyManager {
    cached_key: Mutex<Option<Zeroizing<[u8; 32]>>>,
}

impl VaultKeyManager {
    #[cfg(test)]
    pub(crate) fn ephemeral() -> Self {
        let mut key = Zeroizing::new([0u8; 32]);
        OsRng.fill_bytes(key.as_mut());
        Self { cached_key: Mutex::new(Some(key)) }
    }

    pub fn new() -> Self {
        Self {
            cached_key: Mutex::new(None),
        }
    }

    /// Retrieve the 32-byte Vault Key from macOS Keychain / OS Credential Store.
    /// If not present, generate a cryptographically secure 256-bit key and save it.
    pub fn get_or_create_key(&self) -> Result<Zeroizing<[u8; 32]>, String> {
        let mut cache = self
            .cached_key
            .lock()
            .map_err(|e| format!("Failed to lock vault key cache: {}", e))?;

        if let Some(ref key) = *cache {
            return Ok(key.clone());
        }

        let entry = keyring::Entry::new(SERVICE_NAME, ACCOUNT_NAME)
            .map_err(|e| format!("Keyring error: {}", e))?;

        let key_bytes = match entry.get_password() {
            Ok(hex_str) => {
                let decoded = hex::decode(hex_str.trim())
                    .map_err(|e| format!("Corrupt vault key in keyring: {}", e))?;
                if decoded.len() != 32 {
                    return Err(format!(
                        "Invalid vault key length in keyring: expected 32, got {}",
                        decoded.len()
                    ));
                }
                let mut arr = [0u8; 32];
                arr.copy_from_slice(&decoded);
                Zeroizing::new(arr)
            }
            Err(keyring::Error::NoEntry) => {
                // Generate a fresh 32-byte key
                let mut raw = [0u8; 32];
                OsRng.fill_bytes(&mut raw);
                let hex_str = hex::encode(raw);
                if let Err(e) = entry.set_password(&hex_str) {
                    return Err(format!("Failed to store vault key in keyring: {}", e));
                }
                println!("[crypto] Generated and stored new 256-bit master vault key in Keychain");
                Zeroizing::new(raw)
            }
            Err(e) => return Err(format!("Failed to access OS keyring: {}", e)),
        };

        *cache = Some(key_bytes.clone());
        Ok(key_bytes)
    }

    /// Encrypt plaintext with XChaCha20-Poly1305 using a random 24-byte nonce.
    /// Output format: [24-byte Nonce] + [Ciphertext + 16-byte Poly1305 Auth Tag]
    pub fn encrypt(&self, plaintext: &[u8]) -> Result<Vec<u8>, String> {
        let key = self.get_or_create_key()?;
        let cipher = XChaCha20Poly1305::new(key.as_slice().into());

        let mut nonce_bytes = [0u8; 24];
        OsRng.fill_bytes(&mut nonce_bytes);
        let nonce = XNonce::from_slice(&nonce_bytes);

        let ciphertext = cipher
            .encrypt(nonce, plaintext)
            .map_err(|e| format!("Encryption error: {}", e))?;

        let mut output = Vec::with_capacity(24 + ciphertext.len());
        output.extend_from_slice(&nonce_bytes);
        output.extend_from_slice(&ciphertext);
        Ok(output)
    }

    /// Decrypt XChaCha20-Poly1305 payload and verify Poly1305 tag.
    /// Input format: [24-byte Nonce] + [Ciphertext + 16-byte Poly1305 Auth Tag]
    pub fn decrypt(&self, blob: &[u8]) -> Result<Zeroizing<Vec<u8>>, String> {
        if blob.len() < 24 + 16 {
            return Err("Ciphertext blob too short".to_string());
        }

        let key = self.get_or_create_key()?;
        let cipher = XChaCha20Poly1305::new(key.as_slice().into());

        let nonce = XNonce::from_slice(&blob[..24]);
        let ciphertext = &blob[24..];

        let decrypted = cipher
            .decrypt(nonce, ciphertext)
            .map_err(|_| "Decryption failed: data corrupted or key mismatch".to_string())?;

        Ok(Zeroizing::new(decrypted))
    }
}

impl Default for VaultKeyManager {
    fn default() -> Self {
        Self::new()
    }
}

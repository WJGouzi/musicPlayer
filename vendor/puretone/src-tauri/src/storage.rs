use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use rand::RngCore;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use tauri::State;

const KEYRING_SERVICE: &str = "com.xhd2005.puretone";
const KEYRING_USER: &str = "melune_kv_master_key_v1";
const ENC_PREFIX: &str = "enc:v1:";

const SNAPSHOT_PREFIXES: [&str; 4] = [
    "playlist.snap.v1:",
    "playlists.list.v1:",
    "daily.recommend.v1:",
    "playlist.covers.",
];

const SENSITIVE_KEYS: [&str; 3] = ["accounts.v1", "link.peers.v1", "sync.webdav.v1"];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KvGetResult {
    pub value: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KvKeysResult {
    pub keys: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotCacheStats {
    pub used_bytes: u64,
    pub playlist_count: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClearedResult {
    pub cleared: bool,
}

pub struct SensitiveKvCipher {
    key_bytes: [u8; 32],
}

impl SensitiveKvCipher {
    pub fn from_bytes(key_bytes: [u8; 32]) -> Self {
        Self { key_bytes }
    }

    pub fn load_or_create(fallback_dir: &Path) -> Self {
        if let Some(key) = Self::try_load_from_keyring() {
            return Self { key_bytes: key };
        }
        // Graceful fallback for headless CI or locked credential manager
        let fallback_path = fallback_dir.join(".melune_vault.key");
        if let Ok(raw) = fs::read_to_string(&fallback_path) {
            if let Ok(decoded) = hex::decode(raw.trim()) {
                if decoded.len() == 32 {
                    let mut arr = [0u8; 32];
                    arr.copy_from_slice(&decoded);
                    return Self { key_bytes: arr };
                }
            }
        }
        let mut generated = [0u8; 32];
        rand::thread_rng().fill_bytes(&mut generated);
        let _ = fs::write(&fallback_path, hex::encode(generated));
        Self {
            key_bytes: generated,
        }
    }

    fn try_load_from_keyring() -> Option<[u8; 32]> {
        let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).ok()?;
        if let Ok(existing) = entry.get_password() {
            if let Ok(decoded) = hex::decode(existing.trim()) {
                if decoded.len() == 32 {
                    let mut arr = [0u8; 32];
                    arr.copy_from_slice(&decoded);
                    return Some(arr);
                }
            }
        }
        let mut generated = [0u8; 32];
        rand::thread_rng().fill_bytes(&mut generated);
        let encoded = hex::encode(generated);
        if entry.set_password(&encoded).is_ok() {
            return Some(generated);
        }
        None
    }

    pub fn is_sensitive_key(key: &str) -> bool {
        SENSITIVE_KEYS.contains(&key)
    }

    pub fn encrypt(&self, plaintext: &str) -> Result<String, String> {
        let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&self.key_bytes));
        let mut iv = [0u8; 12];
        rand::thread_rng().fill_bytes(&mut iv);
        let ciphertext = cipher
            .encrypt(Nonce::from_slice(&iv), plaintext.as_bytes())
            .map_err(|e| format!("KV encrypt failed: {e}"))?;
        let mut combined = Vec::with_capacity(12 + ciphertext.len());
        combined.extend_from_slice(&iv);
        combined.extend_from_slice(&ciphertext);
        Ok(format!("{ENC_PREFIX}{}", BASE64.encode(combined)))
    }

    pub fn decrypt(&self, stored: &str) -> Result<String, String> {
        let Some(encoded) = stored.strip_prefix(ENC_PREFIX) else {
            return Ok(stored.to_string());
        };
        let combined = BASE64
            .decode(encoded)
            .map_err(|e| format!("KV base64 decode failed: {e}"))?;
        if combined.len() <= 12 {
            return Err("Corrupted encrypted KV payload".to_string());
        }
        let (iv, ct) = combined.split_at(12);
        let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&self.key_bytes));
        let plain = cipher
            .decrypt(Nonce::from_slice(iv), ct)
            .map_err(|e| format!("KV decrypt failed: {e}"))?;
        String::from_utf8(plain).map_err(|e| format!("KV utf8 decode failed: {e}"))
    }
}

pub struct StorageState {
    conn: Mutex<Connection>,
    cipher: SensitiveKvCipher,
    #[allow(dead_code)]
    db_path: PathBuf,
}

impl StorageState {
    pub fn open(app_data_dir: &Path) -> Result<Self, String> {
        fs::create_dir_all(app_data_dir)
            .map_err(|e| format!("Failed to create app data dir: {e}"))?;
        let db_path = app_data_dir.join("puretone_kv.db");
        let conn = Connection::open(&db_path)
            .map_err(|e| format!("Failed to open SQLite KV db: {e}"))?;
        let cipher = SensitiveKvCipher::load_or_create(app_data_dir);
        Self::init_with_conn(conn, cipher, db_path)
    }

    fn init_with_conn(
        conn: Connection,
        cipher: SensitiveKvCipher,
        db_path: PathBuf,
    ) -> Result<Self, String> {
        conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             PRAGMA synchronous=NORMAL;
             PRAGMA busy_timeout=3000;
             CREATE TABLE IF NOT EXISTS kv_store (
                 k TEXT PRIMARY KEY NOT NULL,
                 v TEXT NOT NULL,
                 updated_at INTEGER NOT NULL
             );",
        )
        .map_err(|e| format!("Failed to initialize SQLite schema: {e}"))?;

        Ok(Self {
            conn: Mutex::new(conn),
            cipher,
            db_path,
        })
    }

    fn now_ms() -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0)
    }

    pub fn kv_get(&self, key: &str) -> Result<Option<String>, String> {
        let conn = self.conn.lock().map_err(|_| "KV mutex poisoned".to_string())?;
        let raw: Option<String> = conn
            .query_row("SELECT v FROM kv_store WHERE k = ?1", params![key], |row| {
                row.get(0)
            })
            .optional()
            .map_err(|e| format!("KV get failed: {e}"))?;

        match raw {
            Some(val) if SensitiveKvCipher::is_sensitive_key(key) => {
                self.cipher.decrypt(&val).map(Some)
            }
            other => Ok(other),
        }
    }

    pub fn kv_set(&self, key: &str, value: &str) -> Result<(), String> {
        let to_store = if SensitiveKvCipher::is_sensitive_key(key) {
            self.cipher.encrypt(value)?
        } else {
            value.to_string()
        };
        let conn = self.conn.lock().map_err(|_| "KV mutex poisoned".to_string())?;
        conn.execute(
            "INSERT INTO kv_store (k, v, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at",
            params![key, to_store, Self::now_ms()],
        )
        .map_err(|e| format!("KV set failed: {e}"))?;
        Ok(())
    }

    pub fn kv_delete(&self, key: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "KV mutex poisoned".to_string())?;
        conn.execute("DELETE FROM kv_store WHERE k = ?1", params![key])
            .map_err(|e| format!("KV delete failed: {e}"))?;
        Ok(())
    }

    pub fn kv_keys(&self, prefix: &str) -> Result<Vec<String>, String> {
        let conn = self.conn.lock().map_err(|_| "KV mutex poisoned".to_string())?;
        let mut keys = Vec::new();
        if prefix.is_empty() {
            let mut stmt = conn
                .prepare("SELECT k FROM kv_store ORDER BY k ASC")
                .map_err(|e| format!("KV keys query failed: {e}"))?;
            let rows = stmt
                .query_map([], |row| row.get::<_, String>(0))
                .map_err(|e| format!("KV keys map failed: {e}"))?;
            for r in rows.flatten() {
                keys.push(r);
            }
        } else {
            let pattern = format!("{}%", prefix.replace('%', "\\%").replace('_', "\\_"));
            let mut stmt = conn
                .prepare("SELECT k FROM kv_store WHERE k LIKE ?1 ESCAPE '\\' ORDER BY k ASC")
                .map_err(|e| format!("KV keys prefix query failed: {e}"))?;
            let rows = stmt
                .query_map(params![pattern], |row| row.get::<_, String>(0))
                .map_err(|e| format!("KV keys prefix map failed: {e}"))?;
            for r in rows.flatten() {
                keys.push(r);
            }
        }
        Ok(keys)
    }

    pub fn snapshot_stats(&self) -> Result<SnapshotCacheStats, String> {
        let conn = self.conn.lock().map_err(|_| "KV mutex poisoned".to_string())?;
        let mut stmt = conn
            .prepare("SELECT k, LENGTH(CAST(v AS BLOB)) FROM kv_store")
            .map_err(|e| format!("Snapshot stats failed: {e}"))?;
        let rows = stmt
            .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)))
            .map_err(|e| format!("Snapshot stats map failed: {e}"))?;

        let mut used_bytes: u64 = 0;
        let mut playlist_count: u64 = 0;
        for row in rows.flatten() {
            let (k, len) = row;
            if SNAPSHOT_PREFIXES.iter().any(|p| k.starts_with(p)) {
                used_bytes = used_bytes.saturating_add(len.max(0) as u64);
                if k.starts_with("playlist.snap.v1:") {
                    playlist_count += 1;
                }
            }
        }
        Ok(SnapshotCacheStats {
            used_bytes,
            playlist_count,
        })
    }

    pub fn clear_snapshot_cache(&self) -> Result<bool, String> {
        let conn = self.conn.lock().map_err(|_| "KV mutex poisoned".to_string())?;
        for prefix in SNAPSHOT_PREFIXES {
            let pattern = format!("{}%", prefix.replace('%', "\\%").replace('_', "\\_"));
            conn.execute(
                "DELETE FROM kv_store WHERE k LIKE ?1 ESCAPE '\\'",
                params![pattern],
            )
            .map_err(|e| format!("Clear snapshot failed: {e}"))?;
        }
        Ok(true)
    }
}

#[tauri::command]
pub async fn echo_sys_kv_get(
    state: State<'_, Arc<StorageState>>,
    key: String,
) -> Result<KvGetResult, String> {
    let store = Arc::clone(&state);
    let value = tauri::async_runtime::spawn_blocking(move || store.kv_get(&key))
        .await
        .map_err(|e| format!("KV task join failed: {e}"))??;
    Ok(KvGetResult { value })
}

#[tauri::command]
pub async fn echo_sys_kv_set(
    state: State<'_, Arc<StorageState>>,
    key: String,
    value: String,
) -> Result<(), String> {
    let store = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || store.kv_set(&key, &value))
        .await
        .map_err(|e| format!("KV task join failed: {e}"))?
}

#[tauri::command]
pub async fn echo_sys_kv_delete(
    state: State<'_, Arc<StorageState>>,
    key: String,
) -> Result<(), String> {
    let store = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || store.kv_delete(&key))
        .await
        .map_err(|e| format!("KV task join failed: {e}"))?
}

#[tauri::command]
pub async fn echo_sys_kv_keys(
    state: State<'_, Arc<StorageState>>,
    prefix: Option<String>,
) -> Result<KvKeysResult, String> {
    let store = Arc::clone(&state);
    let pfx = prefix.unwrap_or_default();
    let keys = tauri::async_runtime::spawn_blocking(move || store.kv_keys(&pfx))
        .await
        .map_err(|e| format!("KV task join failed: {e}"))??;
    Ok(KvKeysResult { keys })
}

#[tauri::command]
pub async fn echo_sys_snapshot_stats(
    state: State<'_, Arc<StorageState>>,
) -> Result<SnapshotCacheStats, String> {
    let store = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || store.snapshot_stats())
        .await
        .map_err(|e| format!("Snapshot stats task join failed: {e}"))?
}

#[tauri::command]
pub async fn echo_sys_snapshot_clear(
    state: State<'_, Arc<StorageState>>,
) -> Result<ClearedResult, String> {
    let store = Arc::clone(&state);
    let cleared = tauri::async_runtime::spawn_blocking(move || store.clear_snapshot_cache())
        .await
        .map_err(|e| format!("Snapshot clear task join failed: {e}"))??;
    Ok(ClearedResult { cleared })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_storage() -> StorageState {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        let cipher = SensitiveKvCipher::from_bytes([7u8; 32]);
        StorageState::init_with_conn(conn, cipher, PathBuf::from(":memory:")).expect("init")
    }

    #[test]
    fn sensitive_accounts_key_is_encrypted_at_rest_and_roundtrips() {
        let store = test_storage();
        let secret = r#"{"accounts":[{"userid":"1001","token":"top-secret-token"}]}"#;
        store.kv_set("accounts.v1", secret).expect("set");

        // Verify raw SQLite value is AES-256-GCM ciphertext, NOT plaintext
        let raw_in_db: String = store
            .conn
            .lock()
            .unwrap()
            .query_row("SELECT v FROM kv_store WHERE k = 'accounts.v1'", [], |r| r.get(0))
            .unwrap();
        assert!(raw_in_db.starts_with(ENC_PREFIX));
        assert!(!raw_in_db.contains("top-secret-token"));

        let decoded = store.kv_get("accounts.v1").expect("get").expect("some");
        assert_eq!(decoded, secret);
    }

    #[test]
    fn snapshot_stats_and_clear_preserve_non_snapshot_keys() {
        let store = test_storage();
        store.kv_set("settings.v1", r#"{"appearance":"dark"}"#).unwrap();
        store.kv_set("playlist.snap.v1:pl_1", r#"{"songs":[]}"#).unwrap();
        store.kv_set("playlists.list.v1:u1", r#"[]"#).unwrap();

        let stats = store.snapshot_stats().unwrap();
        assert_eq!(stats.playlist_count, 1);
        assert!(stats.used_bytes > 0);

        store.clear_snapshot_cache().unwrap();
        assert_eq!(store.snapshot_stats().unwrap().playlist_count, 0);
        assert!(store.kv_get("settings.v1").unwrap().is_some());
    }
}

use crate::{crypto::VaultKeyManager, ssh_config::Candidate};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use zeroize::Zeroizing;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
enum Status {
    Baseline,
    Pending(Candidate),
    Ignored,
    Added,
}

#[derive(Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Snapshot(BTreeMap<String, Status>);

fn address(host: &str) -> String {
    let host = host.trim().trim_end_matches('.');
    host.parse::<std::net::IpAddr>()
        .map(|ip| ip.to_canonical().to_string())
        .unwrap_or_else(|_| host.to_ascii_lowercase())
}

impl Snapshot {
    pub fn load(conn: &Connection, vault: &VaultKeyManager) -> Result<Option<Self>, String> {
        let blob: Option<Vec<u8>> = conn
            .query_row(
                "SELECT snapshot_encrypted FROM ssh_discovery WHERE id = 1",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        blob.map(|data| serde_json::from_slice(&vault.decrypt(&data)?).map_err(|e| e.to_string()))
            .transpose()
    }

    pub fn store(&self, conn: &Connection, vault: &VaultKeyManager) -> Result<(), String> {
        let bytes = Zeroizing::new(serde_json::to_vec(self).map_err(|e| e.to_string())?);
        conn.execute(
            "INSERT OR REPLACE INTO ssh_discovery VALUES (1, ?1)",
            [vault.encrypt(&bytes)?],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    fn reconcile(previous: Option<&Self>, hosts: Vec<Candidate>, saved: HashSet<String>) -> Self {
        let mut next = Self::default();
        if let Some(old) = previous {
            // Keep explicit decisions across removal and re-addition.
            for (alias, status) in &old.0 {
                if matches!(status, Status::Ignored | Status::Added) {
                    next.0.insert(alias.clone(), status.clone());
                }
            }
        }
        for host in hosts {
            let alias = host.alias.to_ascii_lowercase();
            if !saved.contains(&address(&host.hostname)) {
                next.0.entry(alias).or_insert(Status::Pending(host));
            }
        }
        next
    }

    pub fn pending(&self) -> Vec<Candidate> {
        self.0
            .values()
            .filter_map(|s| match s {
                Status::Pending(host) => Some(host.clone()),
                _ => None,
            })
            .collect()
    }

    pub fn groups(&self) -> Vec<Vec<Candidate>> {
        let mut groups = BTreeMap::<String, Vec<Candidate>>::new();
        for host in self.pending() {
            groups
                .entry(address(&host.hostname))
                .or_default()
                .push(host);
        }
        groups.into_values().collect()
    }

    pub fn resolve(&mut self, alias: &str, added: bool) {
        if let Some(status @ Status::Pending(_)) = self.0.get_mut(&alias.to_ascii_lowercase()) {
            *status = if added {
                Status::Added
            } else {
                Status::Ignored
            };
        }
    }
}

pub fn scan(
    conn: &Connection,
    vault: &VaultKeyManager,
    hosts: Vec<Candidate>,
) -> Result<(), String> {
    let previous = Snapshot::load(conn, vault)?;
    let mut saved = HashSet::new();
    if !hosts.is_empty() {
        // Discovery never needs saved passwords or private keys.
        let mut query = conn
            .prepare("SELECT hostname_encrypted FROM hosts")
            .map_err(|e| e.to_string())?;
        let rows = query
            .query_map([], |row| row.get::<_, Vec<u8>>(0))
            .map_err(|e| e.to_string())?;
        for row in rows {
            let bytes = vault.decrypt(&row.map_err(|e| e.to_string())?)?;
            saved.insert(address(&String::from_utf8_lossy(&bytes)));
        }
    }
    let next = Snapshot::reconcile(previous.as_ref(), hosts, saved);
    if previous.as_ref() != Some(&next) {
        next.store(conn, vault)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ssh_config::parse;

    #[test]
    fn offers_existing_hosts_and_rechecks_legacy_baselines() {
        let old: Snapshot =
            serde_json::from_str(r#"{"old":"Baseline","skip":"Ignored","done":"Added"}"#).unwrap();
        let hosts = parse(
            "Host old\nHost saved\n HostName 2001:db8::1\n Port 2222\n User admin\nHost skip done",
        )
        .unwrap();
        let saved = HashSet::from([address("2001:0db8::1")]);
        assert_eq!(
            Snapshot::reconcile(None, hosts.clone(), saved.clone())
                .pending()
                .len(),
            3
        );
        let next = Snapshot::reconcile(Some(&old), hosts, saved);
        assert_eq!(next.pending().len(), 1);
        assert_eq!(next.pending()[0].alias, "old");
    }

    fn review_db() -> (Connection, VaultKeyManager) {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE ssh_discovery (id INTEGER PRIMARY KEY, snapshot_encrypted BLOB);
             CREATE TABLE hosts (id TEXT PRIMARY KEY, label TEXT, port INTEGER,
             hostname_encrypted BLOB, username_encrypted BLOB, created_at INTEGER, updated_at INTEGER);"
        ).unwrap();
        (conn, VaultKeyManager::ephemeral())
    }

    #[test]
    fn imports_one_alias_per_address_and_remembers_skips() {
        let (mut conn, vault) = review_db();
        let hosts = parse("Host a\n HostName vm.test\nHost b\n HostName VM.TEST.\n Port 2222\nHost c d\nHost github.com").unwrap();
        scan(&conn, &vault, hosts.clone()).unwrap();
        let groups = Snapshot::load(&conn, &vault).unwrap().unwrap().groups();
        assert_eq!(groups.len(), 3);
        assert!(groups.iter().any(|g| g.len() == 2));
        let selected = BTreeMap::from([("b".into(), "admin".into()), ("c".into(), "dev".into())]);
        crate::vault::import_hosts(&mut conn, &vault, hosts.clone(), groups, selected).unwrap();
        let count: i64 = conn
            .query_row("SELECT count(*) FROM hosts", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 2);
        let user: Vec<u8> = conn
            .query_row(
                "SELECT username_encrypted FROM hosts WHERE label='b' AND port=2222",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(&*vault.decrypt(&user).unwrap(), b"admin");
        scan(&conn, &vault, hosts).unwrap();
        assert!(Snapshot::load(&conn, &vault)
            .unwrap()
            .unwrap()
            .pending()
            .is_empty());

        let later = parse("Host d later").unwrap();
        scan(&conn, &vault, later.clone()).unwrap();
        let groups = Snapshot::load(&conn, &vault).unwrap().unwrap().groups();
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0][0].alias, "later");
        crate::vault::import_hosts(&mut conn, &vault, later.clone(), groups, BTreeMap::new())
            .unwrap();
        scan(&conn, &vault, later).unwrap();
        assert!(Snapshot::load(&conn, &vault)
            .unwrap()
            .unwrap()
            .pending()
            .is_empty());
    }

    #[test]
    fn rejects_stale_reviews_and_rolls_back_partial_imports() {
        let (mut conn, vault) = review_db();
        let hosts = parse("Host a b").unwrap();
        scan(&conn, &vault, hosts.clone()).unwrap();
        let groups = Snapshot::load(&conn, &vault).unwrap().unwrap().groups();
        let changed = parse("Host a b c").unwrap();
        assert!(crate::vault::import_hosts(
            &mut conn,
            &vault,
            changed,
            groups.clone(),
            BTreeMap::new()
        )
        .is_err());
        conn.execute_batch(
            "CREATE TRIGGER fail_second BEFORE INSERT ON hosts WHEN NEW.label='b'
            BEGIN SELECT RAISE(ABORT, 'test failure'); END;",
        )
        .unwrap();
        let selected = BTreeMap::from([("a".into(), "admin".into()), ("b".into(), "dev".into())]);
        assert!(
            crate::vault::import_hosts(&mut conn, &vault, hosts, groups.clone(), selected).is_err()
        );
        let count: i64 = conn
            .query_row("SELECT count(*) FROM hosts", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 0);
        assert_eq!(
            Snapshot::load(&conn, &vault).unwrap().unwrap().groups(),
            groups
        );
    }

    #[test]
    fn restores_pending_and_decisions_across_scans() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE ssh_discovery (id INTEGER PRIMARY KEY, snapshot_encrypted BLOB);
             CREATE TABLE hosts (hostname_encrypted BLOB, port INTEGER, username_encrypted BLOB);",
        )
        .unwrap();
        let vault = VaultKeyManager::ephemeral();
        let refresh = |text| {
            scan(&conn, &vault, parse(text).unwrap()).unwrap();
            Snapshot::load(&conn, &vault).unwrap().unwrap()
        };
        assert!(refresh("").pending().is_empty());
        let text = "Host alpha beta gamma delta";
        let mut snapshot = refresh(text);
        assert_eq!(snapshot.pending().len(), 4);
        snapshot.resolve("ALPHA", false);
        snapshot.resolve("beta", true);
        snapshot.store(&conn, &vault).unwrap();
        conn.execute(
            "INSERT INTO hosts VALUES (?1, 22, NULL)",
            [vault.encrypt(b"gamma").unwrap()],
        )
        .unwrap();
        let pending = refresh(text).pending();
        assert_eq!(pending.len(), 1);
        assert_eq!(pending[0].alias, "delta");
        assert_eq!(refresh(text).pending(), pending);
        assert!(refresh("").pending().is_empty());
        assert!(refresh("Host alpha beta").pending().is_empty());
    }
}

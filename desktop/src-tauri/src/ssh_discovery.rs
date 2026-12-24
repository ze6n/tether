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

type Endpoint = (String, u16, String);

fn endpoint(host: &str, port: u16, user: &str) -> Endpoint {
    (
        host.trim().trim_end_matches('.').to_ascii_lowercase(),
        port,
        user.trim().to_owned(),
    )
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

    fn reconcile(
        previous: Option<&Self>,
        hosts: Vec<Candidate>,
        mut saved: HashSet<Endpoint>,
    ) -> Self {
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
            let status = match previous.and_then(|old| old.0.get(&alias)) {
                Some(Status::Pending(_)) | None if previous.is_some() => {
                    if saved.insert(endpoint(&host.hostname, host.port, &host.username)) {
                        Status::Pending(host)
                    } else {
                        Status::Baseline
                    }
                }
                Some(status) => status.clone(),
                None => Status::Baseline,
            };
            next.0.insert(alias, status);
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
    if previous.is_some() && !hosts.is_empty() {
        // Discovery never needs saved passwords or private keys.
        let mut query = conn
            .prepare("SELECT hostname_encrypted, port, username_encrypted FROM hosts")
            .map_err(|e| e.to_string())?;
        let rows = query
            .query_map([], |row| {
                Ok((
                    row.get::<_, Vec<u8>>(0)?,
                    row.get::<_, u16>(1)?,
                    row.get::<_, Option<Vec<u8>>>(2)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        for row in rows {
            let (address, port, user) = row.map_err(|e| e.to_string())?;
            let address = vault.decrypt(&address)?;
            let user = user
                .map(|u| vault.decrypt(&u))
                .transpose()?
                .unwrap_or_default();
            saved.insert(endpoint(
                &String::from_utf8_lossy(&address),
                port,
                &String::from_utf8_lossy(&user),
            ));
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
    fn ignores_existing_and_saved_hosts() {
        let baseline = Snapshot::reconcile(None, parse("Host old").unwrap(), HashSet::new());
        assert!(baseline.pending().is_empty());
        let entries =
            parse("Host old\n Port 2222\nHost saved\nHost new other\n HostName vm.test").unwrap();
        let next = Snapshot::reconcile(
            Some(&baseline),
            entries,
            HashSet::from([endpoint("SAVED.", 22, "")]),
        );
        assert_eq!(next.pending().len(), 1);
        assert_eq!(next.pending()[0].alias, "new");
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

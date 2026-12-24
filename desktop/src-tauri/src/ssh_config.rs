// Read only connection fields. Never invoke ssh or evaluate Match exec.
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Candidate {
    pub alias: String,
    pub hostname: String,
    pub username: String,
    pub port: u16,
}

fn git_service(name: &str) -> bool {
    let name = name.trim_end_matches('.').to_ascii_lowercase();
    matches!(
        name.as_str(),
        "ssh.dev.azure.com" | "vs-ssh.visualstudio.com"
    ) || name.split(['.', '-', '_']).any(|part| {
        matches!(
            part,
            "git"
                | "github"
                | "gitlab"
                | "bitbucket"
                | "codeberg"
                | "gitea"
                | "forgejo"
                | "gitolite"
                | "codecommit"
        )
    })
}

// Wildcards can supply defaults, but never create suggestions on their own.
fn matches_pattern(pattern: &str, alias: &str) -> bool {
    let mut rest = alias.as_bytes();
    let mut pattern = pattern.as_bytes();
    let mut retry = None;
    while let Some((first, tail)) = rest.split_first() {
        match pattern.split_first() {
            Some((b'*', next)) => {
                retry = Some((next, tail));
                pattern = next;
            }
            Some((c, next)) if *c == b'?' || first.eq_ignore_ascii_case(c) => {
                pattern = next;
                rest = tail;
            }
            _ => match retry {
                Some((next, shorter)) => {
                    pattern = next;
                    rest = shorter;
                    retry = shorter.get(1..).map(|s| (next, s));
                }
                None => return false,
            },
        }
    }
    pattern.iter().all(|c| *c == b'*')
}

#[derive(Default)]
struct Block<'a> {
    patterns: Vec<&'a str>,
    hostname: Option<&'a str>,
    username: Option<&'a str>,
    port: Option<&'a str>,
    proxy: Option<&'a str>,
}

impl Block<'_> {
    fn applies(&self, alias: &str) -> bool {
        let mut matched = false;
        for pattern in &self.patterns {
            if let Some(exclusion) = pattern.strip_prefix('!') {
                if matches_pattern(exclusion, alias) {
                    return false;
                }
            } else {
                matched |= matches_pattern(pattern, alias);
            }
        }
        matched
    }
}

pub fn parse(text: &str) -> Result<Vec<Candidate>, &'static str> {
    let mut blocks = vec![Block {
        patterns: vec!["*"],
        ..Default::default()
    }];
    for line in text.lines() {
        let line = line.split('#').next().unwrap_or_default().trim();
        if line.is_empty() {
            continue;
        }
        let (key, args) = line.split_once([' ', '\t', '=']).unwrap_or((line, ""));
        let args = args.trim_start().trim_start_matches('=').trim();
        let block = blocks.last_mut().unwrap();
        let field = match key.to_ascii_lowercase().as_str() {
            "host" => {
                if args.is_empty() {
                    return Err("Missing host pattern");
                }
                let patterns = args
                    .split_whitespace()
                    .map(unquote)
                    .collect::<Result<_, _>>()?;
                blocks.push(Block {
                    patterns,
                    ..Default::default()
                });
                continue;
            }
            "match" => {
                blocks.push(Block::default());
                continue;
            }
            _ if block.patterns.is_empty() => continue,
            "hostname" => &mut block.hostname,
            "user" => &mut block.username,
            "port" => &mut block.port,
            "proxycommand" | "proxyjump" => &mut block.proxy,
            _ => continue,
        };
        field.get_or_insert(unquote(args)?);
    }

    let mut seen = HashSet::new();
    let mut hosts = Vec::new();
    for &alias in blocks.iter().flat_map(|b| &b.patterns) {
        if alias.contains(['*', '?', '!', '%', '$'])
            || git_service(alias)
            || !seen.insert(alias.to_ascii_lowercase())
        {
            continue;
        }
        // OpenSSH takes the first value for each option across matching blocks.
        let mut options = Block::default();
        for block in blocks.iter().filter(|b| b.applies(alias)) {
            options.hostname = options.hostname.or(block.hostname);
            options.username = options.username.or(block.username);
            options.port = options.port.or(block.port);
            options.proxy = options.proxy.or(block.proxy);
        }
        let hostname = options.hostname.unwrap_or(alias);
        let username = options.username.unwrap_or_default();
        if options
            .proxy
            .is_some_and(|p| !p.eq_ignore_ascii_case("none"))
            || hostname.contains(['%', '$', '*', '?'])
            || hostname.contains(char::is_whitespace)
            || git_service(hostname)
            || username.eq_ignore_ascii_case("git")
        {
            continue;
        }
        let port = options
            .port
            .unwrap_or("22")
            .parse::<u16>()
            .ok()
            .filter(|p| *p > 0)
            .ok_or("Invalid port")?;
        hosts.push(Candidate {
            alias: alias.into(),
            hostname: hostname.into(),
            username: username.into(),
            port,
        });
    }
    Ok(hosts)
}

fn unquote(value: &str) -> Result<&str, &'static str> {
    let value = match value.chars().next() {
        Some(q @ ('"' | '\'')) => value[1..].strip_suffix(q).ok_or("Unclosed quote")?,
        _ => value,
    };
    if value.is_empty() {
        return Err("Missing value");
    }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_explicit_aliases_and_defaults() {
        let hosts = parse("HoSt a b\n HostName = \"vm.test\" # note\n Port=2222\nHost * !b\n User admin\nMatch exec ignored\n User git").unwrap();
        assert_eq!(hosts.len(), 2);
        assert_eq!(hosts[0].hostname, "vm.test");
        assert_eq!(hosts[0].username, "admin");
        assert_eq!(hosts[1].username, "");
        assert_eq!(hosts[1].port, 2222);
    }

    #[test]
    fn skips_git_and_proxies() {
        let hosts = parse("Host github.com github-work git.example.org\nHost repo\n HostName SSH.GitHub.Com\nHost source\n User git\nHost private\n ProxyJump bastion\nHost digital-ocean legit-server").unwrap();
        assert_eq!(
            hosts.iter().map(|h| h.alias.as_str()).collect::<Vec<_>>(),
            ["digital-ocean", "legit-server"]
        );
    }

    #[test]
    fn filters_services_by_alias_address_and_inherited_user() {
        for service in [
            "github.com",
            "ssh.github.com",
            "GitLab.work",
            "bitbucket.org",
            "codeberg.org",
            "ssh.dev.azure.com",
            "git.internal",
            "work-github",
            "git-codecommit.us-east-1.amazonaws.com",
        ] {
            assert!(parse(&format!("Host {service}")).unwrap().is_empty());
            assert!(parse(&format!("Host work\nHostName {service}"))
                .unwrap()
                .is_empty());
        }
        let text = "Host repo-*\n User git\nHost repo-a repo-b\nHost hidden\n ProxyCommand ignored\nHost vm\n IdentityFile ignored";
        let hosts = parse(text).unwrap();
        assert_eq!(hosts.len(), 1);
        assert_eq!(hosts[0].alias, "vm");
        assert_eq!(hosts[0].port, 22);
    }
}

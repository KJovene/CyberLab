//! Mémoire du vrai programme devant les corps les plus coûteux à lire. Une liste de petits objets occupait cent fois sa
//! taille : 1,5 Go pour 16 Mo reçus.

#![allow(clippy::expect_used, clippy::unwrap_used)]

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::{Child, Command, Stdio};
use std::thread;

const RUN: &str = "/api/missions/initiation/run";
const BODY_BYTES: usize = 16_000_000;
/// Au-dessus du corps lui-même.
const MAX_EXTRA_KB: u64 = 100_000;

struct Server {
    process: Child,
    port: u16,
    _folder: tempfile::TempDir,
}

impl Server {
    fn start() -> Self {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("cyberlab.db");
        let legacy = concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/legacy.db");
        std::fs::copy(legacy, &file).unwrap();
        // Port libre choisi par le système, puis rendu : Linux refuse un port encore écouté.
        let port = {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            listener.local_addr().unwrap().port()
        };
        let mut process = Command::new(env!("CARGO_BIN_EXE_cyberlab-api"))
            .env("PUBLIC_URL", "http://localhost:5180")
            .env("DATABASE_URL", &file)
            .env("PORT", port.to_string())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let output = process.stdout.take().unwrap();
        let mut ready = String::new();
        BufReader::new(output).read_line(&mut ready).unwrap();
        assert!(ready.contains("Serveur prêt"), "{ready}");
        Self {
            process,
            port,
            _folder: folder,
        }
    }

    fn send(&self, method: &str, path: &str, cookie: &str, body: &str) -> String {
        let mut connection = TcpStream::connect(("127.0.0.1", self.port)).unwrap();
        let head = format!(
            "{method} {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\nCookie: {cookie}\r\n\
             Content-Type: application/json\r\nContent-Length: {}\r\n\r\n",
            body.len()
        );
        connection.write_all(head.as_bytes()).unwrap();
        connection.write_all(body.as_bytes()).unwrap();
        let mut reply = String::new();
        connection.read_to_string(&mut reply).unwrap();
        reply
    }

    fn log_in(&self) -> String {
        let account = r#"{"email":"alice@example.test","password":"Corpus-Etape1!"}"#;
        let reply = self.send("POST", "/api/auth/connexion", "", account);
        let (_, cookie) = reply.split_once("set-cookie: ").expect("connexion");
        cookie.split(';').next().unwrap().to_owned()
    }

    /// Mémoire occupée, en kilo-octets.
    fn memory(&self) -> u64 {
        let pid = self.process.id().to_string();
        let output = Command::new("ps").args(["-o", "rss=", "-p", &pid]).output();
        let output = String::from_utf8(output.unwrap().stdout).unwrap();
        output.trim().parse().unwrap()
    }

    /// Mémoire la plus haute vue pendant `work`.
    fn peak_during(&self, work: impl FnOnce() + Send) -> u64 {
        thread::scope(|scope| {
            let work = scope.spawn(work);
            let mut peak = 0;
            while !work.is_finished() {
                peak = peak.max(self.memory());
            }
            work.join().unwrap();
            peak
        })
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.process.kill();
        let _ = self.process.wait();
    }
}

#[test]
fn un_corps_hostile_ne_coute_guere_plus_que_sa_taille() {
    let server = Server::start();
    let cookie = server.log_in();
    let many = |element: &str| vec![element; BODY_BYTES / (element.len() + 1)].join(",");
    let accepted = format!(
        r#"{{"type":"futur","x":[{}]}}"#,
        vec![r#"{"a":0}"#; 249].join(",")
    );
    let script = format!(
        r#"{{"type":"script","lang":"js","file":"a.js","calls":[{}],"stdout":"","stderr":"","exitCode":0}}"#,
        vec![format!("{}0{}", r#"{"a":"#.repeat(120), "}".repeat(120)); 820].join(",")
    );
    for (body, status) in [
        (format!(r#"{{"actions":[{}]}}"#, many(r#"{"a":0}"#)), 413),
        (
            format!(
                r#"{{"actions":[{{"type":"cmd","line":"ls","x":[{}]}}]}}"#,
                many("[]")
            ),
            400,
        ),
        // Une seule action qui occupe presque toute la limite d'éléments, sous leur forme la plus coûteuse.
        (format!(r#"{{"actions":[{script}]}}"#), 400),
        // Le plus de petits objets qu'une partie puisse contenir : gardés, rejoués et enregistrés.
        (
            format!(r#"{{"actions":[{}]}}"#, vec![accepted; 199].join(",")),
            200,
        ),
    ] {
        let before = server.memory();
        let peak = server.peak_during(|| {
            let reply = server.send("PUT", RUN, &cookie, &body);
            let start = format!("HTTP/1.1 {status} ");
            assert!(
                reply.starts_with(&start),
                "{}",
                reply.lines().next().unwrap()
            );
        });
        let extra = peak.saturating_sub(before + body.len() as u64 / 1_000);
        assert!(
            extra < MAX_EXTRA_KB,
            "{status} : {extra} Ko de plus que le corps"
        );
    }
}

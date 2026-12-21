use std::rc::Rc;

use super::*;
use crate::clock::SimClock;
use crate::events::{EventLog, GameEvent};
use crate::vfs::{Credentials, NodeKind, VfsError};

/// 8 décembre 2026, 13 h 32 UTC.
const START_MS: i64 = 1_796_736_720_000;

fn player_machine() -> HostBuilder {
    HostBuilder::new("10.10.0.2", "kali", "Kali GNU/Linux")
        .directory("/etc")
        .file("/home/recrue/mission.txt", "Bienvenue")
        .file("/etc/hosts", "127.0.0.1 localhost\n")
}

fn web_server() -> HostBuilder {
    HostBuilder::new("10.10.0.10", "web01.test.local", "Linux")
        .file("/var/www/html/index.html", "<h1>Test</h1>")
        .service(Rc::new(Greeter))
}

fn world() -> World {
    World::new(
        SimClock::new(START_MS),
        player_machine(),
        vec![web_server()],
    )
    .unwrap()
}

/// Service qui salue l'utilisateur du formulaire et note sa connexion.
struct Greeter;

impl Service for Greeter {
    fn port(&self) -> u16 {
        80
    }

    fn name(&self) -> &str {
        "http"
    }

    fn version(&self) -> &str {
        "nginx 1.18.0"
    }

    fn handle_http(
        &self,
        request: &HttpRequest,
        context: &mut ServiceContext<'_>,
    ) -> Option<HttpResponse> {
        let user = request.form_field("user")?.to_owned();
        let body = format!("Bonjour {user}, ici {}", context.host().hostname());
        context.emit(GameEvent::LoginSuccess {
            host: context.host().ip().to_owned(),
            service: self.name().to_owned(),
            user,
            method: None,
        });
        Some(HttpResponse::new(200, Headers::default(), body))
    }
}

/// Service sans HTTP, comme sshd.
struct Silent;

impl Service for Silent {
    fn port(&self) -> u16 {
        22
    }

    fn name(&self) -> &str {
        "ssh"
    }

    fn version(&self) -> &str {
        "OpenSSH 8.9p1"
    }
}

mod preparation {
    use super::*;

    const PASSWD: &str = "root:x:0:0:root:/root:/bin/bash
daemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin
bin:x:2:2:bin:/bin:/usr/sbin/nologin
sys:x:3:3:sys:/dev:/usr/sbin/nologin
www-data:x:33:33:www-data:/var/www:/usr/sbin/nologin
nobody:x:65534:65534:nobody:/nonexistent:/usr/sbin/nologin
";
    const GROUP: &str = "root:x:0:
daemon:x:1:
bin:x:2:
sys:x:3:
adm:x:4:
tty:x:5:
disk:x:6:
sudo:x:27:recrue
www-data:x:33:
shadow:x:42:
users:x:100:
crontab:x:101:
nogroup:x:65534:
recrue:x:1000:
";
    const SHADOW: &str = "root:*:20432:0:99999:7:::
daemon:*:20432:0:99999:7:::
bin:*:20432:0:99999:7:::
sys:*:20432:0:99999:7:::
www-data:*:20432:0:99999:7:::
nobody:*:20432:0:99999:7:::
recrue:$y$j9T$biG/5OGBr4JjQ8JXgi3L/k$r8E7Tq6xLGXxuyXl8Onp50yhnemBr8dJsK7dEOF3/Wc:20432:0:99999:7:::
";

    #[test]
    fn les_fichiers_de_comptes_sont_ceux_du_moteur_typescript() {
        let world = world();
        let kali = world.host(world.attacker());
        let player = "recrue:x:1000:1000:recrue,,,:/home/recrue:/bin/bash\n";
        let passwd = format!("{PASSWD}{player}");
        assert_eq!(kali.read_text("/etc/passwd"), Some(passwd.as_str()));
        assert_eq!(kali.read_text("/etc/group"), Some(GROUP));
        assert_eq!(kali.read_text("/etc/shadow"), Some(SHADOW));
        let sudoers = kali.read_text("/etc/sudoers").unwrap();
        assert!(sudoers.ends_with("%sudo\tALL=(ALL:ALL) ALL\n\n# See sudoers(5) for more information on \"@include\" directives:\n\n@includedir /etc/sudoers.d\n"));

        // Seule la machine du joueur a son compte.
        let web01 = world.host(world.resolve_host("10.10.0.10", None).unwrap());
        assert_eq!(web01.read_text("/etc/passwd"), Some(PASSWD));
    }

    /// Relevé sur le moteur TypeScript : numéro, propriétaire, groupe et mode de chaque nœud.
    #[test]
    fn les_noeuds_ont_les_numeros_et_les_droits_du_moteur_typescript() {
        let expected = [
            ("/", 2, 0, 0, 0o755),
            ("/tmp", 3, 0, 0, 0o1777),
            ("/dev", 4, 0, 0, 0o755),
            ("/dev/null", 5, 0, 0, 0o666),
            ("/etc", 6, 0, 0, 0o755),
            ("/home", 7, 0, 0, 0o755),
            ("/home/recrue", 8, 1000, 1000, 0o750),
            ("/home/recrue/mission.txt", 9, 1000, 1000, 0o644),
            ("/etc/hosts", 10, 0, 0, 0o644),
            ("/etc/passwd", 11, 0, 0, 0o644),
            ("/etc/group", 12, 0, 0, 0o644),
            ("/etc/shadow", 13, 0, 42, 0o640),
            ("/etc/sudoers", 14, 0, 0, 0o440),
            ("/etc/sudoers.d", 15, 0, 0, 0o750),
            ("/root", 16, 0, 0, 0o700),
        ];
        let world = world();
        let files = world.host(world.attacker()).files();
        for (path, ino, owner, group, mode) in expected {
            let info = files.stat(path, &Credentials::root()).unwrap();
            let rights = info.permissions();
            let actual = (info.ino(), rights.owner(), rights.group(), rights.mode());
            assert_eq!(actual, (ino, owner, group, mode), "{path}");
            assert_eq!(info.mtime_ms(), START_MS, "{path}");
        }
        let etc = files.list("/etc", &Credentials::root()).unwrap();
        let names = ["group", "hosts", "passwd", "shadow", "sudoers", "sudoers.d"];
        assert_eq!(etc, names);
    }

    #[test]
    fn le_joueur_ne_lit_ni_shadow_ni_le_dossier_de_root() {
        let world = world();
        let kali = world.host(world.attacker());
        let player = kali.credentials_of("recrue").unwrap();
        let sudoer = Credentials::new("recrue", 1000, 1000, vec![1000, 27]);
        assert_eq!(player, sudoer);
        assert_eq!(kali.credentials_of("personne"), None);

        let read = |path| kali.files().read(path, &player);
        assert_eq!(read("/home/recrue/mission.txt"), Ok("Bienvenue"));
        for path in ["/etc/shadow", "/etc/sudoers", "/root", "/root/flag.txt"] {
            assert_eq!(read(path), Err(VfsError::PermissionDenied), "{path}");
        }
    }

    #[test]
    fn un_fichier_de_comptes_fourni_par_la_mission_est_garde() {
        let passwd = "recrue:x:1234:50::/home/recrue:/bin/sh\nligne illisible\n";
        let machine = player_machine().file("/etc/passwd", passwd);
        let world = World::new(SimClock::new(START_MS), machine, vec![]).unwrap();
        let kali = world.host(world.attacker());
        assert_eq!(kali.read_text("/etc/passwd"), Some(passwd));
        let player = Credentials::new("recrue", 1234, 50, vec![50, 27]);
        assert_eq!(kali.credentials_of("recrue"), Some(player));
        let home = kali.files().stat("/home/recrue", &Credentials::root());
        assert_eq!(home.unwrap().permissions().owner(), 1234);
    }

    #[test]
    fn un_dossier_sudoers_d_fourni_par_la_mission_garde_ses_droits() {
        let machine = player_machine().file("/etc/sudoers.d/web", "");
        let world = World::new(SimClock::new(START_MS), machine, vec![]).unwrap();
        let files = world.host(world.attacker()).files();
        let info = files.stat("/etc/sudoers.d", &Credentials::root()).unwrap();
        assert_eq!(info.permissions().mode(), 0o755);
    }

    #[test]
    fn un_monde_impossible_dit_quel_chemin_pose_probleme() {
        let machine = player_machine().file("/etc/hosts/x", "");
        let error = World::new(SimClock::new(START_MS), machine, vec![]).unwrap_err();
        assert_eq!(error.to_string(), "kali : /etc/hosts : File exists");
    }
}

mod hosts {
    use super::*;

    #[test]
    fn se_resolvent_par_adresse_ou_par_nom() {
        let world = world();
        let hostname = |target| {
            let id = world.resolve_host(target, None)?;
            Some(world.host(id).hostname())
        };
        assert_eq!(hostname("10.10.0.10"), Some("web01.test.local"));
        assert_eq!(hostname("WEB01.test.local"), Some("web01.test.local"));
        assert_eq!(hostname("kali"), Some("kali"));
        assert_eq!(hostname("10.10.0.99"), None);
        assert_eq!(hostname("inconnu"), None);
        assert_eq!(world.resolve_host("kali", None), Some(world.attacker()));
    }

    #[test]
    fn une_adresse_de_bouclage_designe_la_machine_qui_se_connecte() {
        let world = world();
        let web01 = world.resolve_host("10.10.0.10", None);
        for target in [
            "localhost",
            "LOCALHOST.localdomain",
            "127.0.0.1",
            "127.9.9.9",
        ] {
            assert_eq!(world.resolve_host(target, web01), web01);
            assert_eq!(world.resolve_host(target, None), None);
        }
        assert_eq!(world.resolve_host("127.0.0.256", web01), None);
    }

    #[test]
    fn sont_enumerees_joueur_en_tete() {
        let world = world();
        let ips: Vec<&str> = world.hosts().map(|(_, host)| host.ip()).collect();
        assert_eq!(ips, ["10.10.0.2", "10.10.0.10"]);
        assert!(
            world
                .hosts()
                .all(|(id, host)| host.ip() == world.host(id).ip())
        );
    }

    #[test]
    fn une_machine_peut_etre_eteinte() {
        let off = HostBuilder::new("10.10.0.20", "nas", "Linux").powered_off();
        let world = World::new(SimClock::new(START_MS), player_machine(), vec![off]).unwrap();
        let states: Vec<bool> = world.hosts().map(|(_, host)| host.is_up()).collect();
        assert_eq!(states, [true, false]);
    }

    #[test]
    fn lisent_leurs_propres_fichiers() {
        let world = world();
        let kali = world.host(world.attacker());
        assert_eq!(kali.os(), "Kali GNU/Linux");
        assert_eq!(kali.read_text("/etc"), None);
        assert_eq!(kali.read_text("/absent"), None);
        let html = kali.files().stat("/var/www/html", &Credentials::root());
        assert_eq!(html.map(|info| info.kind()), Err(VfsError::NotFound));
        let home = kali.files().stat("/home/recrue", &Credentials::root());
        assert_eq!(home.map(|info| info.kind()), Ok(NodeKind::Directory));
    }

    #[test]
    fn l_horloge_du_monde_se_regle() {
        let mut world = world();
        world.clock_mut().rewind(2);
        assert_eq!(world.clock().now_ms(), START_MS + 2_000);
    }
}

mod services {
    use super::*;

    fn send(request: &HttpRequest) -> (Option<HttpResponse>, EventLog) {
        let mut world = world();
        let mut events = EventLog::default();
        let id = world.resolve_host("web01.test.local", None).unwrap();
        let service = Rc::clone(world.host(id).service_on(80).unwrap());
        let mut context = ServiceContext::new(&mut world, &mut events, id);
        (service.handle_http(request, &mut context), events)
    }

    #[test]
    fn une_requete_atteint_le_service_qui_voit_sa_machine_et_emet() {
        let form = [("user".to_owned(), "zoé".to_owned())].into();
        let (response, events) = send(&HttpRequest::new("POST", "/login").with_form(form));
        let response = response.unwrap();
        assert_eq!(response.status(), 200);
        assert_eq!(response.body(), "Bonjour zoé, ici web01.test.local");
        let login = GameEvent::LoginSuccess {
            host: "10.10.0.10".into(),
            service: "http".into(),
            user: "zoé".into(),
            method: None,
        };
        assert_eq!(events.all(), [login]);
    }

    #[test]
    fn un_service_ne_parle_pas_http_par_defaut() {
        let mut world = world();
        let mut events = EventLog::default();
        let id = world.attacker();
        let mut context = ServiceContext::new(&mut world, &mut events, id);
        let request = HttpRequest::new("GET", "/");
        assert_eq!(Silent.handle_http(&request, &mut context), None);
    }

    #[test]
    fn un_port_sans_service_est_ferme() {
        let world = world();
        assert!(world.host(world.attacker()).service_on(80).is_none());
        let web01 = world.host(world.resolve_host("10.10.0.10", None).unwrap());
        assert!(web01.service_on(443).is_none());
        let ports: Vec<u16> = web01.services().iter().map(|s| s.port()).collect();
        assert_eq!(ports, [80]);
    }

    #[test]
    fn les_en_tetes_gardent_leur_ordre_et_ignorent_la_casse() {
        let mut headers = Headers::default();
        headers.set("Host", "a");
        headers.set("Accept", "*/*");
        headers.set("host", "b");
        assert_eq!(headers.get("HOST"), Some("b"));
        assert_eq!(headers.get("Cookie"), None);
        let all: Vec<(&str, &str)> = headers.iter().collect();
        assert_eq!(all, [("Accept", "*/*"), ("host", "b")]);
    }

    #[test]
    fn une_requete_porte_ses_parametres_et_une_reponse_sa_raison() {
        let mut headers = Headers::default();
        headers.set("Host", "web01");
        let request = HttpRequest::new("GET", "/page")
            .with_query([("id".to_owned(), "1".to_owned())].into())
            .with_headers(headers.clone())
            .with_body("corps");
        assert_eq!((request.method(), request.path()), ("GET", "/page"));
        assert_eq!(request.query_parameter("id"), Some("1"));
        assert_eq!(request.form_field("id"), None);
        assert_eq!(request.headers().get("host"), Some("web01"));
        assert_eq!(request.body(), "corps");

        let response = HttpResponse::new(405, headers, "").with_reason("Not Allowed");
        assert_eq!(response.reason(), Some("Not Allowed"));
        assert_eq!(response.headers().get("Host"), Some("web01"));
    }
}

mod addresses {
    use super::*;

    #[test]
    fn une_adresse_ipv4_a_quatre_nombres_jusqu_a_255() {
        for valid in ["10.10.0.10", "0.0.0.0", "255.255.255.255", "010.1.1.1"] {
            assert!(is_ipv4(valid), "{valid}");
        }
        for invalid in [
            "",
            "10.10.0",
            "10.10.0.256",
            "1.2.3.4.5",
            "1.2.3.+4",
            "1.2.3.0004",
            "a.b.c.d",
        ] {
            assert!(!is_ipv4(invalid), "{invalid}");
        }
    }

    #[test]
    fn la_latence_est_bornee_et_celle_du_moteur_typescript() {
        for i in 0..256 {
            let latency = latency_ms(&format!("10.10.0.{i}"));
            assert!((0.2..=1.5).contains(&latency));
        }
        assert_eq!(latency_ms("10.10.0.2"), 1.369_999_999_999_999_9);
        assert_eq!(latency_ms("10.10.0.10"), 0.28);
        assert_eq!(latency_ms("web01"), 1.43);
    }
}

mod ports {
    use super::*;

    fn ports(spec: &str) -> Option<Vec<u16>> {
        PortRanges::parse(spec).map(|ranges| ranges.iter().collect())
    }

    #[test]
    fn se_lisent_seuls_en_liste_ou_en_plage() {
        assert_eq!(ports("22"), Some(vec![22]));
        assert_eq!(ports("80,22"), Some(vec![22, 80]));
        assert_eq!(ports("20-25"), Some(vec![20, 21, 22, 23, 24, 25]));
        assert_eq!(ports("65534-"), Some(vec![65534, 65535]));
        assert_eq!(ports("-2"), Some(vec![1, 2]));
        assert_eq!(ports("00022"), Some(vec![22]));
    }

    #[test]
    fn les_plages_qui_se_touchent_ne_comptent_qu_une_fois() {
        let ranges = PortRanges::parse("22,20-25,26,23-30,80").unwrap();
        assert_eq!(ranges.count(), 12);
        assert!(ranges.contains(30) && ranges.contains(80));
        assert!(!ranges.contains(31) && !ranges.contains(19));
        assert_eq!(PortRanges::parse("-").unwrap().count(), 65535);
        assert_eq!(PortRanges::parse("-,1-65535").unwrap().count(), 65535);
    }

    #[test]
    fn les_formes_invalides_sont_refusees() {
        for spec in [
            "",
            "abc",
            "0",
            "65536",
            "25-20",
            "22,,80",
            "22-x",
            "0-5",
            "1-2-3",
            "99999999999999999999",
            "+5",
        ] {
            assert_eq!(ports(spec), None, "{spec}");
        }
    }
}

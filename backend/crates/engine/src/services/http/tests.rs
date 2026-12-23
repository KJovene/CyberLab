use std::rc::Rc;

use super::*;
use crate::clock::SimClock;
use crate::events::EventLog;
use crate::testing::{START_MS, player_machine, target_with, web_server};
use crate::world::{
    Headers, HostBuilder, HttpRequest, HttpResponse, Service, ServiceContext, World,
};

/// Site d'une machine, interrogé sans passer par `curl`.
struct Site {
    world: World,
    host_header: Option<&'static str>,
}

impl Site {
    fn on(target: HostBuilder) -> Self {
        let clock = SimClock::new(START_MS);
        let world = World::new(clock, player_machine(), vec![target]).unwrap();
        Self {
            world,
            host_header: None,
        }
    }

    fn ask(&mut self, method: &str, path: &str) -> HttpResponse {
        let host = self.world.resolve_host("10.10.0.10", None).unwrap();
        let service: Rc<dyn Service> = Rc::clone(self.world.host(host).service_on(80).unwrap());
        let mut headers = Headers::default();
        if let Some(name) = self.host_header {
            headers.set("Host", name);
        }
        let request = HttpRequest::new(method, path).with_headers(headers);
        let mut events = EventLog::default();
        let mut context = ServiceContext::new(&mut self.world, &mut events, host);
        service.handle_http(&request, &mut context).unwrap()
    }

    fn get(&mut self, path: &str) -> HttpResponse {
        self.ask("GET", path)
    }

    /// Composants de chemin parcourus pour répondre à une demande.
    fn steps(&mut self, method: &str, path: &str) -> u64 {
        let host = self.world.resolve_host("10.10.0.10", None).unwrap();
        let steps = |world: &World| world.host(host).files().steps();
        let before = steps(&self.world);
        self.ask(method, path);
        steps(&self.world) - before
    }
}

fn apache() -> HttpService {
    HttpService::new("Apache httpd 2.4.52 ((Ubuntu))")
}

mod files {
    use super::*;

    #[test]
    fn la_page_d_accueil_et_les_en_tetes_dans_l_ordre() {
        let response = Site::on(web_server()).get("/");
        assert_eq!((response.status(), response.body()), (200, "<h1>Test</h1>"));
        let headers: Vec<(&str, &str)> = response.headers().iter().collect();
        let expected = [
            ("Date", "Tue, 08 Dec 2026 13:32:00 GMT"),
            ("Server", "nginx/1.18.0"),
            ("Content-Length", "13"),
            ("Content-Type", "text/html; charset=UTF-8"),
        ];
        assert_eq!(headers, expected);
    }

    #[test]
    fn head_n_a_pas_de_corps_mais_la_longueur_du_get() {
        let response = Site::on(web_server()).ask("HEAD", "/");
        assert_eq!(response.body(), "");
        assert_eq!(response.headers().get("Content-Length"), Some("13"));
    }

    #[test]
    fn le_type_suit_l_extension_et_la_longueur_compte_les_octets() {
        let target = web_server()
            .file("/var/www/html/n.TXT", "é")
            .file("/var/www/html/a.bin", "x");
        let mut site = Site::on(target);
        let text = site.get("/n.TXT");
        assert_eq!(text.headers().get("Content-Type"), Some("text/plain"));
        assert_eq!(text.headers().get("Content-Length"), Some("2"));
        let binary = site.get("/a.bin");
        let octets = Some("application/octet-stream");
        assert_eq!(binary.headers().get("Content-Type"), octets);
    }

    #[test]
    fn un_chemin_ne_sort_pas_du_site() {
        let mut site = Site::on(web_server());
        assert_eq!(site.get("/../../../etc/passwd").status(), 404);
        assert_eq!(site.get("/../html/index.html").status(), 404);
    }

    #[test]
    fn un_dossier_sans_slash_final_renvoie_vers_lui() {
        let target = target_with(apache()).file("/var/www/html/docs/index.html", "docs");
        let mut site = Site::on(target);
        site.host_header = Some("web01.test.local:8080");
        let response = site.get("/docs");
        assert_eq!((response.status(), response.body()), (301, ""));
        let location = response.headers().get("Location");
        assert_eq!(location, Some("http://web01.test.local:8080/docs/"));
        assert_eq!(site.get("/docs/").body(), "docs");
        assert_eq!(site.ask("POST", "/docs").status(), 301);
    }

    #[test]
    fn sans_configuration_un_dossier_sans_accueil_est_introuvable() {
        let target = target_with(apache()).directory("/var/www/html/vide");
        assert_eq!(Site::on(target).get("/vide/").status(), 404);
    }
}

mod errors {
    use super::*;

    #[test]
    fn nginx_refuse_les_autres_methodes_sur_un_fichier() {
        let target = web_server().directory("/var/www/html/d");
        let mut site = Site::on(target);
        for path in ["/index.html", "/", "/d"] {
            let refused = site.ask("POST", path);
            assert_eq!(refused.status(), 405, "{path}");
            assert_eq!(refused.reason(), Some("Not Allowed"));
            assert_eq!(refused.headers().get("Allow"), None);
            assert!(refused.body().contains("<title>405 Not Allowed</title>"));
        }
        assert_eq!(site.ask("POST", "/absent").status(), 404);
    }

    #[test]
    fn apache_sert_un_fichier_quelle_que_soit_la_methode() {
        let response = Site::on(target_with(apache())).ask("POST", "/index.html");
        assert_eq!((response.status(), response.reason()), (200, None));
        assert_eq!(response.body(), "<h1>Test</h1>");
    }

    #[test]
    fn la_page_404_est_celle_du_logiciel() {
        let nginx = Site::on(web_server()).get("/absent");
        assert_eq!(
            nginx.body(),
            "<html>\r\n<head><title>404 Not Found</title></head>\r\n<body>\r\n<center><h1>404 Not Found</h1></center>\r\n<hr><center>nginx/1.18.0</center>\r\n</body>\r\n</html>\r\n"
        );
        let apache = Site::on(target_with(apache())).get("/absent");
        assert_eq!(
            apache.body(),
            "<!DOCTYPE HTML PUBLIC \"-//IETF//DTD HTML 2.0//EN\">\n<html><head>\n<title>404 Not Found</title>\n</head><body>\n<h1>Not Found</h1>\n<p>The requested URL /absent was not found on this server.</p>\n<hr>\n<address>Apache/2.4.52 (Ubuntu) Server at 10.10.0.10 Port 80</address>\n</body></html>\n"
        );
    }

    #[test]
    fn le_logiciel_se_deduit_de_la_version_de_nmap() {
        let header = |version: &str| {
            software::Software::from_version(version)
                .header()
                .to_owned()
        };
        assert_eq!(
            header("Apache httpd 2.4.52 ((Ubuntu))"),
            "Apache/2.4.52 (Ubuntu)"
        );
        assert_eq!(header("Apache httpd 2.4.52"), "Apache/2.4.52");
        assert_eq!(header("nginx 1.18.0 (Ubuntu)"), "nginx/1.18.0 (Ubuntu)");
    }
}

mod configured_apache {
    use super::*;

    const SITE: &str = "/etc/apache2/sites-enabled/000-default.conf";
    const GLOBAL: &str = "<Directory /var/www/>\n\tOptions Indexes FollowSymLinks\n\tRequire all granted\n</Directory>\n";

    /// Site avec un dossier `/sauvegardes/` sans page d'accueil, et sa configuration.
    fn site(config: &str) -> Site {
        let service = apache()
            .apache_config("/etc/apache2/apache2.conf")
            .apache_config(SITE)
            .route("POST", "/sauvegardes/envoi.php", |_, _| {
                HttpResponse::new(200, "OK")
            });
        let mut target = target_with(service)
            .directory("/var/www/html/sauvegardes/anciennes")
            .file("/etc/apache2/apache2.conf", GLOBAL)
            .file(SITE, config);
        for (name, text) in [
            ("site-config.bak", "x".repeat(1234)),
            ("notes.txt", "abc\n".to_owned()),
            ("été & <b>?#1.HTML", "x".repeat(9900)),
            ("gros", "é".repeat(200_000)),
            ("moyen", "x".repeat(12_800)),
            ("k", "x".repeat(973)),
            ("m", "é".repeat(262_144)),
            ("n", "x".repeat(10_200)),
            ("o", "x".repeat(10_300)),
            // Jamais montrés.
            (".htaccess", String::new()),
            ("brouillon~", String::new()),
        ] {
            target = target.file(format!("/var/www/html/sauvegardes/{name}"), text);
        }
        let mut site = Site::on(target);
        site.host_header = Some("www.test.local");
        site
    }

    /// `testdata/listing.html` : la page du moteur TypeScript pour les mêmes fichiers.
    #[test]
    fn un_dossier_sans_accueil_montre_sa_liste() {
        let mut site = site("");
        let response = site.get("/sauvegardes/");
        assert_eq!(response.status(), 200);
        let content_type = response.headers().get("Content-Type");
        assert_eq!(content_type, Some("text/html;charset=UTF-8"));
        assert_eq!(response.body(), include_str!("testdata/listing.html"));
        let inner = site.get("/sauvegardes/anciennes/");
        let parent = r#"<a href="/sauvegardes/">Parent Directory</a>"#;
        assert!(inner.body().contains(parent));
    }

    /// Chaque parcours d'un chemin entame le travail de la ligne : autant que dans le moteur TypeScript.
    #[test]
    fn les_chemins_parcourus_se_comptent_comme_dans_la_reference() {
        let mut site = site("<Directory /var/www/html/k>\nRequire all denied\n</Directory>\n");
        for (method, path, expected) in [
            ("GET", "/", 25),
            ("GET", "/index.html", 23),
            ("GET", "/absent", 19),
            ("GET", "/absent/x/y", 19),
            ("GET", "/sauvegardes", 15),
            ("GET", "/sauvegardes/", 119),
            ("GET", "/sauvegardes/anciennes/", 28),
            ("GET", "/sauvegardes/k", 27),
            ("POST", "/sauvegardes/envoi.php", 12),
        ] {
            assert_eq!(site.steps(method, path), expected, "{method} {path}");
        }
    }

    #[test]
    fn options_sans_indexes_interdit_la_liste_pas_les_fichiers() {
        let config = "<VirtualHost *:80>\n<Directory /var/www/html/sauvegardes>\nOptions -Indexes\n</Directory>\n</VirtualHost>\n";
        let mut site = site(config);
        let refused = site.get("/sauvegardes/");
        assert_eq!(refused.status(), 403);
        let message = "<h1>Forbidden</h1>\n<p>You don't have permission to access this resource.</p>\n<hr>\n<address>Apache/2.4.52 (Ubuntu) Server at www.test.local Port 80</address>";
        assert!(refused.body().contains(message));
        assert_eq!(site.get("/sauvegardes/site-config.bak").status(), 200);
        assert_eq!(site.get("/").body(), "<h1>Test</h1>");
    }

    #[test]
    fn un_acces_refuse_passe_avant_les_fichiers_et_les_programmes() {
        let config = "<Directory /var/www/html/sauvegardes>\nRequire all denied\n</Directory>\n";
        let mut site = site(config);
        for path in [
            "/sauvegardes/notes.txt",
            "/sauvegardes",
            "/sauvegardes/absent",
        ] {
            assert_eq!(site.get(path).status(), 403, "{path}");
        }
        assert_eq!(site.ask("POST", "/sauvegardes/envoi.php").status(), 403);
        assert_eq!(site.get("/index.html").status(), 200);
    }

    #[test]
    fn une_section_de_dossier_ne_vise_pas_un_fichier() {
        let config = "<Directory /var/www/html/index.html>\nRequire all denied\n</Directory>\n";
        assert_eq!(site(config).get("/index.html").status(), 200);
    }

    #[test]
    fn les_en_tetes_configures_s_ajoutent_aux_reponses() {
        let config = "Header always set X-Frame-Options \"DENY\"\nHeader set X-Test \"1\"\n";
        let mut site = site(config);
        let page = site.get("/");
        assert_eq!(page.headers().get("X-Frame-Options"), Some("DENY"));
        assert_eq!(page.headers().get("X-Test"), Some("1"));
        let missing = site.get("/absent");
        assert_eq!(missing.headers().get("X-Frame-Options"), Some("DENY"));
        assert_eq!(missing.headers().get("X-Test"), None);
    }
}

mod apache_rules {
    use super::apache_config::{AccessRules, ApacheConfig};
    use super::*;

    const UBUNTU: &str = "# apache2.conf (extrait)\n<Directory />\n\tOptions FollowSymLinks\n\tAllowOverride None\n\tRequire all denied\n</Directory>\n\n<Directory /var/www/>\n\tOptions Indexes FollowSymLinks\n\tRequire all granted\n</Directory>\n";
    const BACKUPS: &str = "/var/www/html/sauvegardes";

    fn rules(site: &str, directory: &str, url: &str) -> AccessRules {
        let configs = [ApacheConfig::parse(UBUNTU), ApacheConfig::parse(site)];
        AccessRules::new(&configs, directory, url)
    }

    fn lists(site: &str, directory: &str) -> bool {
        rules(site, directory, "/").lists_directories()
    }

    fn denies(site: &str, directory: &str, url: &str) -> bool {
        rules(site, directory, url).is_denied()
    }

    #[test]
    fn les_dossiers_heritent_des_sections_qui_les_contiennent() {
        assert!(lists("", BACKUPS) && !denies("", BACKUPS, "/"));
        assert!(!lists("", "/srv") && denies("", "/srv", "/"));
        assert!(denies("", "/var/wwwx", "/"));
    }

    #[test]
    fn la_section_la_plus_profonde_l_emporte() {
        for options in [
            "-Indexes",
            "-Indexes +FollowSymLinks",
            "FollowSymLinks",
            "None",
        ] {
            let site = format!(
                "<VirtualHost *:80>\r\n  <Directory {BACKUPS}>\r\n    Options {options}\r\n  </Directory>\r\n</VirtualHost>\r\n"
            );
            assert!(!lists(&site, BACKUPS), "{options}");
            assert!(!lists(&site, &format!("{BACKUPS}/vieux")), "{options}");
            assert!(lists(&site, "/var/www/html"), "{options}");
        }
        let deepest_first = format!(
            "<Directory \"{BACKUPS}/\">\nOptions -Indexes\n</Directory>\n<Directory /var/www/html>\nOptions +Indexes\n</Directory>\n"
        );
        assert!(!lists(&deepest_first, BACKUPS));
    }

    #[test]
    fn ce_qui_est_mal_forme_ou_inconnu_est_ignore() {
        let site = format!(
            "<Directory {BACKUPS}>\n  Options -Indexes FollowSymLinks\n</Directory>\n<DirectoryMatch \"^{BACKUPS}\">\n  Options -Indexes\n</DirectoryMatch>\n<Directory /var/www/html/s*>\n  Options -Indexes\n</Directory>\n<Files site-config.bak>\n  Require all denied\n</Files>\nDirective Inconnue"
        );
        assert!(lists(&site, BACKUPS) && !denies(&site, BACKUPS, "/"));
    }

    #[test]
    fn un_acces_se_refuse_par_dossier_ou_par_adresse() {
        let directory = |rule| format!("<Directory {BACKUPS}>\n{rule}\n</Directory>");
        assert!(denies(&directory("Require all denied"), BACKUPS, "/"));
        assert!(denies(
            &directory("Order deny,allow\nDeny from all"),
            BACKUPS,
            "/"
        ));
        let location = "<Location /sauvegardes>\nRequire all denied\n</Location>";
        assert!(denies(location, BACKUPS, "/sauvegardes/site-config.bak"));
        assert!(!denies(location, "/var/www/html", "/sauvegardesX"));
    }

    #[test]
    fn commentaires_suites_de_ligne_et_guillemets() {
        let site = "# Options -Indexes\n<Directory \"/var/www/html\">\n  Options \\\n    -Indexes\n</Directory>\n";
        assert!(!lists(site, "/var/www/html"));
    }

    fn apply(
        site: &str,
        directory: &str,
        mut headers: Headers,
        status: u16,
    ) -> Vec<(String, String)> {
        for rule in rules(site, directory, "/").headers() {
            rule.apply(&mut headers, status);
        }
        let owned = |(name, value): (&str, &str)| (name.to_owned(), value.to_owned());
        headers.iter().map(owned).collect()
    }

    fn headers(fields: &[(&str, &str)]) -> Headers {
        let mut headers = Headers::default();
        for (name, value) in fields {
            headers.set(*name, *value);
        }
        headers
    }

    #[test]
    fn les_en_tetes_se_remplacent_se_completent_ou_se_retirent() {
        let site = "<VirtualHost *:80>\nHeader always set X-Frame-Options \"SAMEORIGIN\"\nHeader set Content-Security-Policy \"frame-ancestors 'self'\"\n<Directory /var/www/html/gestion>\nHeader append Cache-Control no-store\n</Directory>\n</VirtualHost>";
        let gestion = "/var/www/html/gestion";
        let frame = ("X-Frame-Options".to_owned(), "SAMEORIGIN".to_owned());
        let applied = apply(site, gestion, headers(&[("Cache-Control", "private")]), 200);
        assert_eq!(applied.len(), 3);
        assert!(applied.contains(&frame));
        assert!(applied.contains(&("Cache-Control".into(), "private, no-store".into())));
        assert_eq!(apply(site, gestion, headers(&[]), 404), [frame]);

        let more = "Header merge Vary Accept\nHeader unset X-Frame-Options\nHeader setifempty Vary Cookie\nHeader set Bad\nHeader edit Vary a b";
        let given = headers(&[("x-frame-options", "DENY"), ("Vary", "Accept")]);
        let expected = [("Vary".to_owned(), "Accept".to_owned())];
        assert_eq!(apply(more, "/", given, 200), expected);
    }
}

mod addresses {
    use super::*;

    fn parts(text: &str) -> Option<(String, u16, String)> {
        let url = Url::parse(text).ok()?;
        Some((url.host().into(), url.port(), url.path().into()))
    }

    #[test]
    fn un_refus_dit_ce_qui_a_ete_lu() {
        for (text, read) in [
            ("a:b/c/d?e", 3),
            ("http://a:0/b", 3),
            ("a:99999?b", 7),
            (":80#a", 3),
            ("ftp://a/b", 3),
            ("a/b#c\nd", 7),
        ] {
            assert_eq!(Url::parse(text), Err(BadUrl { read }), "{text}");
        }
    }

    #[test]
    fn seule_la_machine_est_obligatoire() {
        let expected = |host: &str, port, path: &str| Some((host.into(), port, path.into()));
        assert_eq!(parts("10.10.0.10"), expected("10.10.0.10", 80, "/"));
        assert_eq!(
            parts("HTTP://a:8080/b/c?d=/e#f?g"),
            expected("a", 8080, "/b/c")
        );
        assert_eq!(parts("a?x=1"), expected("a", 80, "/"));
        let url = Url::parse("a/b?x=1&x=2&y").unwrap();
        assert_eq!(url.query().get("x").map(String::as_str), Some("2"));
        assert_eq!(url.query().get("y").map(String::as_str), Some(""));
    }

    #[test]
    fn les_autres_formes_sont_refusees() {
        for text in [
            "",
            "/a",
            "http://",
            "https://a/",
            "a:/",
            "a:0",
            "a:65536",
            "a:1:2",
            "a:b",
        ] {
            assert_eq!(parts(text), None, "{text}");
        }
    }

    #[test]
    fn un_protocole_est_un_mot_suivi_de_deux_barres() {
        for (text, expected) in [
            ("HTTP://a", Some("http")),
            ("a+b.c-1://", Some("a+b.c-1")),
            ("a://b://c", Some("a")),
            ("a:b://c", None),
            ("a:/b", None),
            ("1a://b", None),
            ("é://b", None),
            ("a b://c", None),
            ("://a", None),
            ("a", None),
        ] {
            assert_eq!(url_scheme(text).as_deref(), expected, "{text}");
        }
    }

    #[test]
    fn une_adresse_suivante_est_relative_complete_ou_absolue() {
        let url = Url::parse("http://a:81/b/c?d").unwrap();
        assert_eq!(url.resolve("/x"), "http://a:81/x");
        assert_eq!(url.resolve("x"), "http://a:81/b/x");
        assert_eq!(url.resolve("ftp://z/"), "ftp://z/");
    }

    #[test]
    fn un_champ_mal_encode_reste_tel_quel() {
        let form = super::super::form::parse_form("a=%C3%A9+%21&b=%zz+x&c=%ff&d=%2&&=v&e==");
        let field = |name: &str| form.get(name).map(String::as_str);
        assert_eq!(field("a"), Some("é !"));
        assert_eq!(field("b"), Some("%zz x"));
        assert_eq!(field("c"), Some("%ff"));
        assert_eq!(field("d"), Some("%2"));
        assert_eq!((field(""), field("e")), (Some("v"), Some("=")));
    }
}

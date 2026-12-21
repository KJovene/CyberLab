use std::cell::RefCell;
use std::rc::Rc;

use crate::events::GameEvent;
use crate::services::http::HttpService;
use crate::testing::{Terminal, player_machine, target_with, web_server};
use crate::world::{HttpRequest, HttpResponse, ServiceContext};

const URL: &str = "http://10.10.0.10";

/// Terminal face à un site qui redirige.
fn redirecting_site() -> Terminal {
    let to = |status, location: &'static str| {
        move |_: &HttpRequest, _: &mut ServiceContext<'_>| {
            HttpResponse::new(status, "moved").with_header("Location", location)
        }
    };
    let site = HttpService::new("nginx 1.18.0")
        .route("GET", "/old", to(301, "/new"))
        .route("POST", "/old", to(301, "/new"))
        .route("POST", "/keep", to(307, "/new"))
        .route("PUT", "/see", to(303, "/new"))
        .route("PUT", "/old", to(302, "/new"))
        .route("GET", "/a/b", to(302, "c?x=1"))
        .route("GET", "/a/c", |request, _| {
            HttpResponse::new(200, request.query_parameter("x").unwrap_or("rien"))
        })
        .route("GET", "/full", to(302, "http://10.10.0.10/new"))
        .route("GET", "/https", to(302, "https://10.10.0.10/"))
        .route("GET", "/lost", to(302, "http://inconnu/"))
        .route("GET", "/loop", to(302, "/loop"))
        .route("POST", "/spy", to(302, "/received"))
        .route("GET", "/received", |request, _| {
            HttpResponse::new(200, format!("corps : « {} »", request.body()))
        })
        .route("GET", "/bare", |_, _| {
            HttpResponse::new(302, "sans adresse")
        })
        .route("GET", "/new", |_, _| HttpResponse::new(200, "arrivé"))
        .route("POST", "/new", |request, _| {
            HttpResponse::new(200, request.body())
        })
        .route("PUT", "/new", |_, _| HttpResponse::new(200, "put"));
    Terminal::on(player_machine(), target_with(site))
}

#[test]
fn suit_les_redirections_avec_l_option_l_seulement() {
    let mut terminal = redirecting_site();
    let mut print = |arguments: &str| terminal.print(&format!("curl {arguments}"));
    assert_eq!(print(&format!("-s {URL}/old")), "moved");
    assert_eq!(print(&format!("-sL {URL}/old")), "arrivé");
    assert_eq!(print(&format!("-L {URL}/bare")), "sans adresse");
    let heads = print(&format!("-iL {URL}/old"));
    assert!(heads.starts_with("HTTP/1.1 301 Moved Permanently\r\n"));
    assert!(heads.contains("\r\n\r\nHTTP/1.1 200 OK\r\n") && heads.ends_with("arrivé"));
}

#[test]
fn l_adresse_suivante_est_relative_a_la_page_ou_complete() {
    let mut terminal = redirecting_site();
    let page = terminal.print(&format!("curl -L {URL}/a/b"));
    assert_eq!(page, "1");
    assert_eq!(terminal.print(&format!("curl -L {URL}/full")), "arrivé");
}

#[test]
fn un_post_redirige_devient_un_get_sauf_307() {
    let mut terminal = redirecting_site();
    let mut print = |arguments: &str| terminal.print(&format!("curl -L {arguments}"));
    assert_eq!(print(&format!("-d x=1 {URL}/old")), "arrivé");
    assert_eq!(print(&format!("-d x=1 {URL}/keep")), "x=1");
    assert_eq!(print(&format!("-X PUT {URL}/see")), "arrivé");
    assert_eq!(print(&format!("-d x=1 {URL}/spy")), "corps : «  »");
    assert_eq!(print(&format!("-X PUT {URL}/old")), "put");
}

#[test]
fn une_redirection_impossible_donne_son_erreur() {
    let mut terminal = redirecting_site();
    let looped = terminal.run(&format!("curl -iL {URL}/loop"));
    let message = "curl: (47) Maximum (50) redirects followed";
    assert_eq!((looped.stderr(), looped.exit_code()), (message, 47));
    assert_eq!(looped.stdout().matches("HTTP/1.1 302 Found").count(), 51);

    let https = terminal.run(&format!("curl -iL {URL}/https"));
    assert_eq!(https.stderr(), "curl: HTTPS non simulé dans cette mission");
    assert!(https.stdout().starts_with("HTTP/1.1 302"));
    let lost = terminal.run(&format!("curl -iL {URL}/lost"));
    assert_eq!((lost.stdout(), lost.exit_code()), ("", 6));
}

#[test]
fn le_service_recoit_le_formulaire_les_en_tetes_et_les_parametres() {
    let seen = Rc::new(RefCell::new(None));
    let spy = Rc::clone(&seen);
    let site = HttpService::new("nginx 1.18.0").route("POST", "/x", move |request, _| {
        spy.replace(Some(request.clone()));
        HttpResponse::new(200, "")
    });
    let mut terminal = Terminal::on(player_machine(), target_with(site));
    terminal.run(r#"curl -H "X-Test: 1" -d "n=a+b%21&k=v" "http://10.10.0.10/x?q=1""#);

    let request = seen.take().unwrap();
    assert_eq!(request.form_field("n"), Some("a b!"));
    assert_eq!(request.form_field("k"), Some("v"));
    assert_eq!(request.query_parameter("q"), Some("1"));
    assert_eq!(request.headers().get("x-test"), Some("1"));
    assert_eq!(request.headers().get("Content-Length"), Some("12"));
    assert_eq!(request.method(), "POST");
}

#[test]
fn le_type_d_un_formulaire_s_ecrit_dans_n_importe_quelle_casse() {
    let form = "-d 'user=admin&pass=admin' -H 'content-type: Application/X-WWW-Form-Urlencoded; a'";
    let page = Terminal::new().print(&format!("curl {form} {URL}/login"));
    assert_eq!(page, "OK");
}

#[test]
fn localhost_designe_la_machine_ou_tourne_curl() {
    let local = HttpService::new("nginx 1.18.0")
        .on_port(8080)
        .route("GET", "/", |_, context| {
            HttpResponse::new(200, format!("ici {}\n", context.host().hostname()))
        });
    let machine = player_machine().service(Rc::new(local));
    let mut terminal = Terminal::on(machine, web_server());
    for url in ["localhost:8080", "http://127.0.0.1:8080/", "127.0.1.1:8080"] {
        assert_eq!(terminal.print(&format!("curl {url}")), "ici kali\n");
    }
    let request = GameEvent::HttpRequest {
        host: "10.10.0.2".into(),
        port: 8080,
        method: "GET".into(),
        path: "/".into(),
        status: 200,
    };
    // Trois fois la même requête : un seul événement.
    let is_request = |event: &&GameEvent| **event == request;
    assert_eq!(terminal.events().iter().filter(is_request).count(), 1);
}

#[test]
fn nginx_refuse_un_formulaire_sur_un_fichier() {
    let page = Terminal::new().print(&format!("curl -i -d x {URL}/index.html"));
    assert!(page.starts_with("HTTP/1.1 405 Not Allowed\r\n"));
}

#[test]
fn une_machine_eteinte_ne_repond_pas() {
    let mut terminal = Terminal::on(player_machine(), web_server().powered_off());
    let message =
        "curl: (7) Failed to connect to 10.10.0.10 port 80 after 0 ms: Couldn't connect to server";
    assert_eq!(terminal.fail("curl 10.10.0.10"), (message.to_owned(), 7));
}

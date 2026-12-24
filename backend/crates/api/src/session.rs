//! Cookie de session et contrôle de la connexion.

use std::sync::Arc;

use axum::Extension;
use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderValue, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use cyberlab_application::domain::{SESSION_LIFETIME, SessionToken, User};
use cyberlab_application::ports::TechnicalError;
use cyberlab_application::use_cases::{ActiveSession, Renewal};

use crate::composition::AppState;
use crate::config::PublicUrl;
use crate::errors::ApiError;

const COOKIE_NAME: &str = "cyberlab.session_token";
/// Jetons essayés par requête : chacun coûte une lecture de la base.
const MAX_TOKENS: usize = 4;
/// Joueur à qui appartient la partie envoyée.
pub(crate) const PLAYER_HEADER: &str = "X-CyberLab-Player";

/// Cookie qui porte le jeton de session, sous le même nom que dans l'application précédente.
#[derive(Debug, Clone)]
pub struct SessionCookie {
    name: String,
    /// Le navigateur ne l'envoie alors qu'en HTTPS.
    is_secure: bool,
}

impl SessionCookie {
    pub fn new(public_url: &PublicUrl) -> Self {
        let is_secure = public_url.is_secure();
        let prefix = if is_secure { "__Secure-" } else { "" };
        Self {
            name: format!("{prefix}{COOKIE_NAME}"),
            is_secure,
        }
    }

    /// Jetons envoyés, dans l'ordre. Un navigateur peut avoir gardé plusieurs cookies de ce nom (autre chemin, autre
    /// domaine), et un autre cookie peut contenir n'importe quels octets : ni l'un ni l'autre ne déconnecte le joueur.
    pub fn read(&self, headers: &HeaderMap) -> Vec<SessionToken> {
        headers
            .get_all(header::COOKIE)
            .iter()
            .flat_map(|cookies| cookies.as_bytes().split(|byte| *byte == b';'))
            .filter_map(|cookie| {
                let cookie = str::from_utf8(cookie).ok()?;
                let (name, token) = cookie.trim().split_once('=')?;
                (name == self.name).then(|| SessionToken::new(token))
            })
            .take(MAX_TOKENS)
            .collect()
    }

    /// En-tête `Set-Cookie` qui pose le jeton ou prolonge sa durée.
    pub fn keep(&self, token: &SessionToken) -> Result<HeaderValue, TechnicalError> {
        self.header(token.reveal(), SESSION_LIFETIME.as_secs())
    }

    /// En-tête `Set-Cookie` qui efface le jeton.
    pub fn clear(&self) -> Result<HeaderValue, TechnicalError> {
        self.header("", 0)
    }

    fn header(&self, value: &str, max_age: u64) -> Result<HeaderValue, TechnicalError> {
        let secure = if self.is_secure { "; Secure" } else { "" };
        let cookie = format!(
            "{}={value}; Path=/; Max-Age={max_age}; HttpOnly; SameSite=Lax{secure}",
            self.name
        );
        HeaderValue::from_str(&cookie)
            .map_err(|error| TechnicalError::new("écriture du cookie de session", error))
    }
}

/// Exige une session, sans la prolonger. Le joueur est ensuite disponible par `Extension<User>`.
pub async fn require(
    State(app): State<Arc<AppState>>,
    request: Request,
    next: Next,
) -> Result<Response, ApiError> {
    authorize(&app, Renewal::Never, request, next).await
}

/// Exige une session et la prolonge si besoin ; le cookie prolongé part alors avec la réponse, même si c'est un
/// refus.
pub async fn require_and_renew(
    State(app): State<Arc<AppState>>,
    request: Request,
    next: Next,
) -> Result<Response, ApiError> {
    authorize(&app, Renewal::Allowed, request, next).await
}

async fn authorize(
    app: &AppState,
    renewal: Renewal,
    mut request: Request,
    next: Next,
) -> Result<Response, ApiError> {
    let (token, session) = find_session(app, renewal, request.headers()).await?;
    request.extensions_mut().insert::<User>(session.user);
    let mut response = next.run(request).await.into_response();
    if session.is_renewed {
        let cookie = app.cookie.keep(&token)?;
        response.headers_mut().append(header::SET_COOKIE, cookie);
    }
    Ok(response)
}

/// Refuse de modifier la partie du joueur connecté depuis un onglet ouvert par un autre joueur. Sans l'en-tête, la
/// requête est acceptée. À placer derrière une route qui exige une session.
pub async fn check_player(
    Extension(user): Extension<User>,
    request: Request,
    next: Next,
) -> Result<Response, ApiError> {
    let mut players = request.headers().get_all(PLAYER_HEADER).iter();
    if players.any(|player| player.as_bytes() != user.id.as_str().as_bytes()) {
        return Err(ApiError::OtherPlayer);
    }
    Ok(next.run(request).await)
}

/// Première session valable parmi les jetons envoyés.
async fn find_session(
    app: &AppState,
    renewal: Renewal,
    headers: &HeaderMap,
) -> Result<(SessionToken, ActiveSession), ApiError> {
    for token in app.cookie.read(headers) {
        if let Some(session) = app.current_session.execute(&token, renewal).await? {
            return Ok((token, session));
        }
    }
    Err(ApiError::LoginRequired)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cookie(public_url: &str) -> SessionCookie {
        SessionCookie::new(&PublicUrl::parse(public_url).unwrap())
    }

    #[test]
    fn le_cookie_est_reserve_au_https_sauf_en_local() {
        let token = SessionToken::new("abc");
        assert_eq!(
            cookie("https://cyberlab.example").keep(&token).unwrap(),
            "__Secure-cyberlab.session_token=abc; Path=/; Max-Age=604800; HttpOnly; SameSite=Lax; Secure"
        );
        assert_eq!(
            cookie("http://localhost:3000").keep(&token).unwrap(),
            "cyberlab.session_token=abc; Path=/; Max-Age=604800; HttpOnly; SameSite=Lax"
        );
        assert_eq!(
            cookie("http://localhost:3000").clear().unwrap(),
            "cyberlab.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"
        );
    }

    #[test]
    fn les_jetons_sont_retrouves_parmi_les_autres_cookies() {
        let read = |lines: &[&[u8]]| {
            let lines = lines
                .iter()
                .map(|line| HeaderValue::from_bytes(line).unwrap());
            let headers = lines.map(|line| (header::COOKIE, line)).collect();
            let tokens = cookie("http://localhost:3000").read(&headers);
            let tokens = tokens.iter().map(|token| token.reveal().to_owned());
            tokens.collect::<Vec<String>>()
        };
        for lines in [
            &[b"cyberlab.session_token=abc".as_slice()] as &[&[u8]],
            &[b"a=1; cyberlab.session_token=abc; b=2"],
            &[b"a=1", b"cyberlab.session_token=abc"],
            // Octets qui ne sont pas de l'UTF-8, dans un autre cookie du même en-tête.
            &[b"a=caf\xe9; cyberlab.session_token=abc; \xff"],
        ] {
            assert_eq!(read(lines), ["abc"]);
        }
        assert!(read(&[b"__Secure-cyberlab.session_token=abc", b"a=1; b", b""]).is_empty());
        let many = b"cyberlab.session_token=1; cyberlab.session_token=2; cyberlab.session_token=3";
        assert_eq!(read(&[many, many]), ["1", "2", "3", "1"]);
    }
}

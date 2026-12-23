//! `curl` : requêtes HTTP.

mod options;
#[cfg(test)]
mod tests;
mod transfer;

use options::Options;
use transfer::Transfer;

use super::{Command, CommandContext, CommandResult, Manual};
use crate::limits::{Interruption, cost};

const NAME: &str = "curl";

/// Travail de décoder un champ d'un formulaire ou des paramètres d'une adresse, puis de le ranger.
const FIELD_COST: u64 = 40;

static MANUAL: Manual = Manual {
    synopsis: &["curl [-iIsSL] [-X méthode] [-d données] [-H en-tête] url"],
    description: &[
        "curl parle à un site web en ligne de commande. Une requête HTTP demande une page (GET) ou envoie des données (POST) ; le serveur répond par un code de statut (200 succès, 404 introuvable, 401 non autorisé, 301 et 302 redirection), des en-têtes et un corps (le contenu de la page).",
        "Par défaut, curl affiche seulement le corps de la réponse.",
    ],
    options: &[
        (
            "-i",
            "affiche aussi le statut et les en-têtes de la réponse (aussi --include).",
        ),
        (
            "-I",
            "requête HEAD : seulement le statut et les en-têtes (aussi --head).",
        ),
        (
            "-d données",
            "envoie des données dans le corps, par exemple -d 'user=admin&pass=1234' ; la méthode devient POST (aussi --data).",
        ),
        (
            "-X méthode",
            "force la méthode HTTP : GET, POST, PUT… (aussi --request).",
        ),
        (
            "-H 'Nom: valeur'",
            "ajoute un en-tête à la requête (aussi --header).",
        ),
        (
            "-L",
            "suit les redirections, 50 au plus (aussi --location).",
        ),
        (
            "-s",
            "silencieux : masque la progression et les erreurs (aussi --silent) ; -S réaffiche les erreurs (aussi --show-error).",
        ),
    ],
    examples: &[
        ("curl http://10.10.0.10/", "la page d'accueil."),
        (
            "curl -I http://10.10.0.10/",
            "seulement les en-têtes : quel serveur, quelle version ?",
        ),
        (
            "curl http://10.10.0.10/robots.txt",
            "les pages que le site demande de ne pas indexer.",
        ),
        (
            "curl -d 'user=admin&pass=admin' http://10.10.0.10/login",
            "envoie un formulaire en POST.",
        ),
    ],
    not_simulated: Some(
        "HTTPS, -o et -O (enregistrer dans un fichier : utilise > fichier), -d @fichier, -u, -b, -c, -k, -v.",
    ),
    see_also: &["nmap", "nc", "node"],
};

pub(super) struct Curl;

impl Command for Curl {
    fn name(&self) -> &'static str {
        NAME
    }

    fn summary(&self) -> &'static str {
        "Envoie une requête HTTP et affiche la réponse."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        let options = match Options::parse(context.arguments()) {
            Ok(options) => options,
            Err(refusal) => return Ok(refusal),
        };
        let sent = options.data.iter().chain([&options.url]);
        context.charge_uncounted(sent.map(|text| cost_of(text)).sum())?;
        Ok(Transfer::new(&options).run(context))
    }

    /// Un en-tête n'est lu que jusqu'à son `:`, et ses blancs sont retirés.
    fn cost_of_reading(&self, bytes: usize) -> u64 {
        cost::searched(bytes)
    }
}

/// Travail d'envoyer des données ou de demander une adresse : elle est découpée ici, puis par le serveur, qui la cherche
/// dans ses fichiers.
fn cost_of(sent: &str) -> u64 {
    let fields = cost::count(sent, b'&');
    cost::read(sent.len()) + cost::path(sent) + fields * FIELD_COST
}

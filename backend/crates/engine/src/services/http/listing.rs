use crate::calendar::UtcDate;
use crate::vfs::{Credentials, NodeKind, Vfs};

/// Caractères qu'un lien garde tels quels, en plus des lettres et des chiffres.
const UNENCODED: &str = ";,/:@&=+$-_.!~*'()";
/// Extensions des fichiers que la liste montre comme du texte.
const TEXT_EXTENSIONS: [&str; 5] = [".txt", ".htm", ".html", ".css", ".csv"];

/// Page « Index of » d'un dossier (mod_autoindex d'Apache 2.4 sur Ubuntu) : fichiers triés par nom, sans les
/// fichiers cachés ni les sauvegardes d'éditeur (`nom~`).
pub(super) struct DirectoryListing<'a> {
    pub(super) files: &'a Vfs,
    /// Dossier du disque, sans `/` final.
    pub(super) directory: &'a str,
    /// Adresse du dossier sur le site, sans `/` final.
    pub(super) url: &'a str,
    /// Date affichée pour tous les fichiers : celle de la requête.
    pub(super) date: UtcDate,
    pub(super) signature: &'a str,
}

impl DirectoryListing<'_> {
    pub(super) fn page(&self) -> String {
        let title = escape_html(if self.url.is_empty() { "/" } else { self.url });
        let rows: String = self.rows().iter().map(|row| format!("{row}\n")).collect();
        [
            r#"<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 3.2 Final//EN">"#,
            "<html>",
            " <head>",
            &format!("  <title>Index of {title}</title>"),
            " </head>",
            " <body>",
            &format!("<h1>Index of {title}</h1>"),
            "  <table>",
            r#"   <tr><th valign="top"><img src="/icons/blank.gif" alt="[ICO]"></th><th><a href="?C=N;O=D">Name</a></th><th><a href="?C=M;O=A">Last modified</a></th><th><a href="?C=S;O=A">Size</a></th><th><a href="?C=D;O=A">Description</a></th></tr>"#,
            r#"   <tr><th colspan="5"><hr></th></tr>"#,
            &format!(r#"{rows}   <tr><th colspan="5"><hr></th></tr>"#),
            "</table>",
            &format!("<address>{}</address>", self.signature),
            "</body></html>",
            "",
        ]
        .join("\n")
    }

    fn rows(&self) -> Vec<String> {
        let root = Credentials::shared_root();
        let mut rows = Vec::new();
        if let Some((parent, _)) = self.url.rsplit_once('/') {
            let href = escape_html(&format!("{parent}/"));
            rows.push(format!(
                r#"<tr><td valign="top"><img src="/icons/back.gif" alt="[PARENTDIR]"></td><td><a href="{href}">Parent Directory</a></td><td>&nbsp;</td><td align="right">  - </td><td>&nbsp;</td></tr>"#
            ));
        }
        let names = self.files.list(self.directory, root).unwrap_or_default();
        for name in names {
            if name.starts_with('.') || name.ends_with('~') {
                continue;
            }
            let path = format!("{}/{name}", self.directory);
            // Un lien cassé n'est pas montré.
            let Ok(info) = self.files.stat(&path, root) else {
                continue;
            };
            // Comme dans le moteur TypeScript, la taille d'un fichier vient de sa lecture : ce second parcours de son
            // chemin compte.
            let size = match info.kind() {
                NodeKind::Directory => 0,
                _ => self.files.read(&path, root).map_or(0, str::len),
            };
            rows.push(self.row(name, info.kind(), size as u64));
        }
        rows
    }

    fn row(&self, name: &str, kind: NodeKind, size: u64) -> String {
        let lowercase = name.to_ascii_lowercase();
        let is_text = TEXT_EXTENSIONS.iter().any(|ext| lowercase.ends_with(ext));
        let (icon, alt, slash, size) = match kind {
            NodeKind::Directory => ("folder.gif", "[DIR]", "/", "  - ".to_owned()),
            _ if is_text => ("text.gif", "[TXT]", "", short_size(size)),
            _ => ("unknown.gif", "[   ]", "", short_size(size)),
        };
        let href = encode_link(name);
        let shown = escape_html(name);
        let date = self.date;
        format!(
            r#"<tr><td valign="top"><img src="/icons/{icon}" alt="{alt}"></td><td><a href="{href}{slash}">{shown}{slash}</a></td><td align="right">{date}  </td><td align="right">{size}</td><td>&nbsp;</td></tr>"#
        )
    }
}

fn escape_html(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn encode_link(name: &str) -> String {
    let mut link = String::new();
    for byte in name.bytes() {
        let character = char::from(byte);
        if character.is_ascii_alphanumeric() || UNENCODED.contains(character) {
            link.push(character);
        } else {
            link.push_str(&format!("%{byte:02X}"));
        }
    }
    link
}

/// Taille sur quatre caractères, comme `apr_strfsize` : « 412 », « 1.2K », « 12K ».
fn short_size(size: u64) -> String {
    /// Au-delà, le nombre ne tient plus sur trois chiffres une fois arrondi : unité suivante.
    const LARGEST: u64 = 973;
    if size < LARGEST {
        return format!("{size:>3} ");
    }
    let (mut value, mut remainder, mut unit) = (size / 1024, size % 1024, 'K');
    if value >= LARGEST {
        (value, remainder, unit) = (value / 1024, value % 1024, 'M');
    }
    if value < 9 || (value == 9 && remainder < LARGEST) {
        let tenths = (remainder * 5 + 256) / 512;
        return format!("{}.{}{unit}", value + tenths / 10, tenths % 10);
    }
    let rounded = value + u64::from(remainder >= 512);
    format!("{rounded:>3}{unit}")
}

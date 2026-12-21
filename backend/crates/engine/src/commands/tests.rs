use super::{Command, CommandContext, CommandRegistry, CommandResult, Manual};

/// Pages de `man` et de `--help` du moteur TypeScript.
const MANUAL_PAGES: &str = include_str!("testdata/manual_pages.txt");

#[test]
fn les_pages_de_manuel_sont_celles_du_moteur_typescript() {
    let registry = CommandRegistry::with_defaults();
    let mut pages = String::new();
    for name in ["cat", "curl", "hint", "nmap", "submit"] {
        let command = registry.get(name).unwrap();
        assert_eq!(command.name(), name);
        let (manual, summary) = (command.manual(), command.summary());
        pages += &format!("=== {name}\n{}", manual.page(name, summary));
        pages += &format!("=== {name} --help\n{}", manual.short_help(name, summary));
    }
    assert_eq!(pages, MANUAL_PAGES);
}

struct Pwd;

impl Command for Pwd {
    fn name(&self) -> &'static str {
        "pwd"
    }

    fn summary(&self) -> &'static str {
        ""
    }

    fn manual(&self) -> &Manual {
        &Manual {
            synopsis: &[],
            description: &[],
            options: &[],
            examples: &[],
            not_simulated: None,
            see_also: &[],
        }
    }

    fn run(&self, _: &mut CommandContext<'_>) -> CommandResult {
        CommandResult::success("")
    }
}

#[test]
fn une_commande_existante_mais_pas_portee_se_distingue_d_une_inconnue() {
    let mut registry = CommandRegistry::with_defaults();
    assert!(registry.is_unported("ls") && registry.is_unported("pwd"));
    assert!(!registry.is_unported("cat") && !registry.is_unported("nmpa"));
    registry.register(Box::new(Pwd));
    assert!(!registry.is_unported("pwd") && registry.get("pwd").is_some());
}

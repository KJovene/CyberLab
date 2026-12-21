use super::{shown, terminal};

#[test]
fn cd_change_de_dossier_et_suit_pwd_et_oldpwd() {
    let mut terminal = terminal();
    assert_eq!(
        terminal.fail("cd -"),
        ("bash: cd: OLDPWD not set".into(), 1)
    );
    assert_eq!(terminal.print("cd /tmp; cd -"), "/home/recrue\n");
    assert_eq!(terminal.print("echo $PWD $OLDPWD"), "/home/recrue /tmp\n");
    assert_eq!(terminal.print("cd -; pwd"), "/tmp\n/tmp\n");
    assert_eq!(terminal.prompt(), "recrue@kali:/tmp$ ");
    assert_eq!(terminal.print("cd; pwd"), "/home/recrue\n");
    for (line, message) in [
        ("cd /nope", "bash: cd: /nope: No such file or directory"),
        ("cd mission.txt", "bash: cd: mission.txt: Not a directory"),
        ("cd a b", "bash: cd: too many arguments"),
        ("cd /root", "bash: cd: /root: Permission denied"),
        ("unset HOME; cd", "bash: cd: HOME not set"),
    ] {
        assert_eq!(terminal.fail(line), (message.to_owned(), 1), "{line}");
    }
}

#[test]
fn export_unset_env_et_set() {
    let mut terminal = terminal();
    assert_eq!(
        terminal.print("export A=b; env > e; X=1; export X; env | cat > f"),
        ""
    );
    let env = terminal.print("cat f");
    assert!(env.starts_with("HOME=/home/recrue\nUSER=recrue\n"));
    assert!(env.ends_with("LANG=C.UTF-8\nA=b\nX=1\n"));
    let declared = terminal.print("export Z='a\"b'; export");
    assert!(declared.contains("declare -x Z=\"a\\\"b\"\n"));
    assert!(declared.contains("declare -x OLDPWD\n"));
    assert_eq!(terminal.print("A=1; unset A; echo [$A]"), "[]\n");
    let refused = "bash: export: `1a=b': not a valid identifier";
    assert_eq!(terminal.fail("export 1a=b"), (refused.to_owned(), 1));
    let refused = "bash: unset: `1a': not a valid identifier";
    assert_eq!(terminal.fail("unset 1a"), (refused.to_owned(), 1));
    assert_eq!(terminal.run("set").exit_code(), 2);
    assert!(terminal.run("env A=1 ls").stderr().contains("(CyberLab)"));
}

#[test]
fn test_et_crochet() {
    let mut terminal = terminal();
    for (line, code) in [
        ("[ -f mission.txt ]", 0),
        ("[ -f notes ]", 1),
        ("[ -d notes ]", 0),
        ("[ -e /nope ]", 1),
        ("[ ! -e /nope ]", 0),
        ("test -s mission.txt", 0),
        ("test -s /dev/null", 1),
        ("test -c /dev/null", 0),
        ("test 3 -gt 2", 0),
        ("[ 2 -le 2 -a 1 -eq 1 ]", 0),
        ("[ 1 -eq 2 -o a = a ]", 0),
        ("[ \\( a = b \\) -o b != c ]", 0),
        ("[ -z \"\" ] && [ -n x ] && [ abc ] && [ a == a ]", 0),
        ("[ ]", 1),
        ("[ a \\< b ]", 0),
        ("[ -a mission.txt ] && [ ! -a nope ]", 0),
        ("test -k /tmp", 0),
        ("test -w /etc", 1),
        ("test ' 7 ' -eq 7", 0),
    ] {
        assert_eq!(terminal.run(line).exit_code(), code, "{line}");
    }
    for (line, message) in [
        (
            "test abc -gt 1",
            "bash: test: abc: integer expression expected",
        ),
        (
            "test 99999999999999999999 -gt 1",
            "bash: test: 99999999999999999999: integer expression expected",
        ),
        ("[ 1 -eq 1", "bash: [: missing `]'"),
        ("[ a b ]", "bash: [: a: unary operator expected"),
        ("[ a -x b ]", "bash: [: -x: binary operator expected"),
        (
            "test -t 1",
            "(CyberLab) l'opérateur « -t » de test n'est pas simulé.",
        ),
    ] {
        assert_eq!(terminal.fail(line), (message.to_owned(), 2), "{line}");
    }
    let deep = format!("[ {}a{} ]", "\\( ".repeat(70), " \\)".repeat(70));
    assert!(terminal.run(&deep).stderr().contains("trop imbriquée"));
}

#[test]
fn echo_et_printf() {
    let mut terminal = terminal();
    for (line, expected) in [
        ("echo -e 'a\\tb'", "a\tb\n"),
        ("echo -n a", "a"),
        ("echo -ne 'x\\n'", "x\n"),
        ("echo -E 'a\\tb'", "a\\tb\n"),
        ("echo -e 'a\\cb'", "a"),
        ("echo -x --help", "-x --help\n"),
        ("printf '%s-%d\\n' a 4", "a-4\n"),
        ("printf '%s\\n' a b c", "a\nb\nc\n"),
        (
            "printf '[%5s|%-3s|%03d|%x|%o|%5.2f|%%|%c]\\n' ab c 7 255 8 3.14159 xyz",
            "[   ab|c  |007|ff|10| 3.14|%|x]\n",
        ),
        ("printf '%b' 'a\\tb\\n'", "a\tb\n"),
        ("printf '%d %s|\\n'", "0 |\n"),
        (
            "printf '%u %x %d %o\\n' -1 -1 010 8",
            "18446744073709551615 ffffffffffffffff 8 10\n",
        ),
        ("printf '%*s|%-*s|\\n' 3 a -3 b", "  a|b  |\n"),
        (
            "printf '%.0f %.0f %.1f %.2f %.0e|\\n' 2.5 3.5 0.25 0.125 25",
            "2 4 0.2 0.12 2e+01|\n",
        ),
        (
            "printf '%g %g %g %G %e %#g %+.3f\\n' 1e20 100000 0.0001 1e-10 0 1 3.14159",
            "1e+20 100000 0.0001 1E-10 0.000000e+00 1.00000 +3.142\n",
        ),
        ("printf '%f %f %g\\n' inf -inf nan", "inf -inf nan\n"),
        (
            "printf '%#o %#x %+d % d %.3d\\n' 8 255 5 5 7",
            "010 0xff +5  5 007\n",
        ),
        ("printf '\\101\\x41\\u00e9\\n'", "AA\\u00e9\n"),
        ("printf \"%d %d\\n\" \"'a\" 0x1F", "97 31\n"),
    ] {
        assert_eq!(terminal.print(line), expected, "{line}");
    }
    let output = terminal.run("printf '%.120f' 1");
    assert_eq!(output.stdout(), format!("1.{}", "0".repeat(120)));
    for (line, expected) in [
        (
            "printf '%d\\n' abc",
            ("0\n", "bash: printf: abc: invalid number", 1),
        ),
        (
            "printf '%d\\n' 99999999999999999999",
            (
                "9223372036854775807\n",
                "bash: printf: warning: 99999999999999999999: Numerical result out of range",
                1,
            ),
        ),
        (
            "printf '%d' 3.5",
            ("3", "bash: printf: 3.5: invalid number", 1),
        ),
        (
            "printf '%d' 99999999999999999999x",
            (
                "9223372036854775807",
                "bash: printf: 99999999999999999999x: invalid number",
                1,
            ),
        ),
        (
            "printf '%i %d\\n' 08 0x",
            ("8 0\n", "bash: printf: 0x: invalid number", 1),
        ),
        (
            "printf 'a%zb'",
            ("a", "bash: printf: `z': invalid format character", 1),
        ),
        (
            "printf",
            ("", "printf: usage: printf [-v var] format [arguments]", 2),
        ),
    ] {
        assert_eq!(shown(&terminal.run(line)), expected, "{line}");
    }
}

#[test]
fn printf_reste_rapide_sur_une_largeur_demesuree() {
    let mut terminal = terminal();
    let output = terminal.run("printf '%0100000000d' 1 > /dev/null; printf '%.1000000g\\n' 0.1");
    assert_eq!(
        output.stdout(),
        "0.1000000000000000055511151231257827021181583404541015625\n"
    );
}

#[test]
fn true_false_deux_points_pwd_whoami_id() {
    let mut terminal = terminal();
    assert_eq!(
        terminal.print("false; echo $?; true; echo $?; false; :; echo $?"),
        "1\n0\n0\n"
    );
    assert_eq!(terminal.run(": a b c").exit_code(), 0);
    assert_eq!(terminal.print("true --help"), "");
    assert_eq!(terminal.print("pwd; whoami"), "/home/recrue\nrecrue\n");
    assert_eq!(
        terminal.print("id"),
        "uid=1000(recrue) gid=1000(recrue) groups=1000(recrue),27(sudo)\n"
    );
    assert_eq!(
        terminal.print("id -un; id -G; id -Gn root"),
        "recrue\n1000 27\nroot\n"
    );
    assert_eq!(
        terminal.fail("id nul"),
        ("id: 'nul': no such user".into(), 1)
    );
    assert_eq!(terminal.run("id -n").exit_code(), 1);
}

#[test]
fn umask_history_type_et_which() {
    let mut terminal = terminal();
    assert_eq!(
        terminal.print("umask; umask -S; umask -p"),
        "0022\nu=rwx,g=rx,o=rx\numask 0022\n"
    );
    assert_eq!(
        terminal.print("umask 077; umask; umask u=rwx,g=rx,o=; umask"),
        "0077\n0027\n"
    );
    assert_eq!(terminal.print("umask -S go-w,a+r"), "u=rwx,g=rx,o=r\n");
    assert_eq!(
        terminal.fail("umask 8"),
        ("bash: umask: 8: octal number out of range".into(), 1)
    );
    assert_eq!(
        terminal.fail("umask 'u!w'"),
        ("bash: umask: `!': invalid symbolic mode operator".into(), 1)
    );
    assert_eq!(
        terminal.print("type cd for cat"),
        "cd is a shell builtin\nfor is a shell keyword\ncat is /usr/bin/cat\n"
    );
    assert_eq!(
        terminal.print("type -t echo; type -a echo"),
        "builtin\necho is a shell builtin\necho is /usr/bin/echo\necho is /bin/echo\n"
    );
    assert_eq!(
        terminal.fail("type nul"),
        ("bash: type: nul: not found".into(), 1)
    );
    assert_eq!(terminal.run("type -p cd").exit_code(), 0);
    assert_eq!(
        terminal.print("which cat ls cd hint"),
        "/usr/bin/cat\n/usr/bin/ls\n/usr/local/bin/hint\n"
    );
    assert_eq!(terminal.run("which cd").exit_code(), 1);
    terminal.run("echo a");
    let history = terminal.print("history 2");
    assert_eq!(history, "   12  echo a\n   13  history 2\n");
    assert_eq!(
        terminal.fail("history x"),
        ("bash: history: x: numeric argument required".into(), 1)
    );
}

#[test]
fn les_options_non_simulees_sont_refusees() {
    let mut terminal = terminal();
    for (line, tool, option) in [
        ("pwd -P", "pwd", "-P"),
        ("clear -x", "clear", "-x"),
        ("history -c", "history", "-c"),
        ("cd -L", "cd", "-L"),
        ("umask -q", "umask", "-q"),
    ] {
        let message = format!(
            "{tool}: option '{option}' non simulée dans CyberLab. Tape « man {tool} » pour les options disponibles."
        );
        assert_eq!(terminal.fail(line), (message, 2), "{line}");
    }
}

#[test]
fn un_programme_est_designe_par_son_chemin() {
    let mut terminal = terminal();
    for line in [
        "/usr/bin/cat mission.txt",
        "/bin/cat mission.txt",
        "../../usr/bin/cat mission.txt",
    ] {
        assert_eq!(terminal.print(line), "Bienvenue", "{line}");
    }
    let refused = "bash: /usr/sbin/cat: No such file or directory";
    assert!(
        terminal
            .run("/usr/sbin/cat")
            .stderr()
            .contains("pas encore porté")
    );
    let _ = refused;
    let output = terminal.run("notes/");
    assert_eq!(shown(&output), ("", "bash: notes/: Is a directory", 126));
    let output = terminal.run("mission.txt/");
    assert_eq!(
        shown(&output),
        ("", "bash: mission.txt/: Not a directory", 126)
    );
    let output = terminal.run("absent/");
    assert_eq!(
        shown(&output),
        ("", "bash: absent/: No such file or directory", 127)
    );
}

/** Commandes que le moteur Rust connaît, étape par étape : un scénario ne lance que celles de son étape. */
export const STAGE1_COMMANDS: readonly string[] = ["cat", "nmap", "curl", "submit", "hint"];

export const STAGE2_COMMANDS: readonly string[] = [
  ...STAGE1_COMMANDS,
  ..."true false : cd pwd export unset env set test [ echo printf umask history type which clear id whoami".split(" "),
  ..."bash sh source . exit su sudo ps kill".split(" "),
];

/** Scénarios de l'étape 2, un fichier par famille de sujets : le shell complet dans le monde d'essai. */
import type { Scenario } from "../scenario";
import { ACCOUNT_SCENARIOS } from "./accounts";
import { ARITHMETIC_SCENARIOS } from "./arithmetic";
import { BUILTIN_SCENARIOS } from "./builtins";
import { EXECUTION_SCENARIOS } from "./execution";
import { EXPANSION_SCENARIOS } from "./expansion";
import { FILE_SCENARIOS } from "./files";
import { HISTORY_SCENARIOS } from "./history";
import { LINE_WORK_SCENARIOS } from "./lineWork";
import { PROCESS_SCENARIOS } from "./processes";
import { SCRIPT_SCENARIOS } from "./scripts";

export const STAGE2_SCENARIOS: Scenario[] = [
  ...EXPANSION_SCENARIOS,
  ...ARITHMETIC_SCENARIOS,
  ...EXECUTION_SCENARIOS,
  ...HISTORY_SCENARIOS,
  ...BUILTIN_SCENARIOS,
  ...SCRIPT_SCENARIOS,
  ...ACCOUNT_SCENARIOS,
  ...PROCESS_SCENARIOS,
  ...LINE_WORK_SCENARIOS,
  ...FILE_SCENARIOS,
];

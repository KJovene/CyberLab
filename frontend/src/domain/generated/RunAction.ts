// Généré par backend/scripts/generate-types.sh : ne pas modifier.
import type { ScriptLanguage } from "./ScriptLanguage";

/**
 * Action d'une partie que cette version connaît.
 */
export type RunAction = { "type": "cmd", line: string, } | { "type": "hint" } | { "type": "interrupt" } | { "type": "file-write", path: string, content: string, } | { "type": "fix-edit", host: string, path: string, content: string, } | { "type": "fix-check" } | { "type": "fix-reveal" } | { "type": "script", lang: ScriptLanguage, file: string, 
/**
 * Gardés tels quels : ce moteur ne les rejoue pas encore.
 */
calls: unknown[], stdout: string, stderr: string, exitCode: number, };

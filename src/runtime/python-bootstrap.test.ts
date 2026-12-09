import { loadPyodide, type PyodideAPI } from "pyodide";
import { beforeAll, describe, expect, it } from "vitest";
import { BOOTSTRAP, NO_NETWORK_MESSAGE } from "./python-bootstrap";

/** Lanceur Python du worker, sous Pyodide (Node), avec un module `_cyberlab_io` factice. */
let runScript: (code: string, file: string) => number;
const out: Record<"stdout" | "stderr", string> = { stdout: "", stderr: "" };

function run(code: string): { exitCode: number; stdout: string; stderr: string } {
  out.stdout = "";
  out.stderr = "";
  const exitCode = runScript(code, "main.py");
  return { exitCode, ...out };
}

beforeAll(async () => {
  const py: PyodideAPI = await loadPyodide();
  py.registerJsModule("_cyberlab_io", {
    write: (stream: "stdout" | "stderr", text: string) => {
      out[stream] += text;
    },
    read_line: () => "Kevin",
  });
  py.runPython(BOOTSTRAP);
  runScript = py.globals.get("_cyberlab_run");
}, 60_000);

describe("lanceur Python", () => {
  it("exécute un script : sortie, saisie, code de sortie", () => {
    expect(run('print(sum(range(10)))\nprint(input("Nom ? "))')).toEqual({ exitCode: 0, stdout: "45\nKevin\n", stderr: "" });
    expect(run("raise SystemExit(3)").exitCode).toBe(3);
    const failed = run("1/0");
    expect(failed.exitCode).toBe(1);
    expect(failed.stderr).toContain("ZeroDivisionError");
  });

  it("« import requests » : ImportError avec le message français (pas de réseau en Python)", () => {
    for (const code of ["import requests", "from requests import get", "import requests.exceptions"]) {
      const r = run(code);
      expect(r.exitCode, code).toBe(1);
      expect(r.stderr, code).toContain(`ImportError: ${NO_NETWORK_MESSAGE}`);
    }
    expect(run(`
try:
    import requests
except ImportError as e:
    print(e)`).stdout).toBe(`${NO_NETWORK_MESSAGE}\n`);
  });

  it("le blocage de requests est rétabli à chaque exécution", () => {
    run("import sys\nsys.meta_path.clear()");
    expect(run("import requests").stderr).toContain(NO_NETWORK_MESSAGE);
  });

  it("le script ne peut pas désactiver la restauration des builtins ni les flux via __main__", () => {
    run(`
import __main__, builtins
for name in ["_restore_builtins", "_streams", "_builtins_snapshot", "_cyberlab_io", "sys", "exec", "compile", "traceback"]:
    setattr(__main__, name, None)
builtins.print = None
builtins.len = None
builtins.nouveau = 1`);
    const r = run('print(len("abc"))\nprint("nouveau" in dir(__builtins__))\n1/0');
    expect(r.stdout).toBe("3\nFalse\n");
    expect(r.stderr).toContain("ZeroDivisionError");
  });
});

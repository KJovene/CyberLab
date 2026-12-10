/** Message de `import requests` : pas de réseau simulé pour les scripts Python (V1). */
export const NO_NETWORK_MESSAGE = "Le réseau simulé n'est accessible qu'en JavaScript (fetch) pour l'instant.";

/**
 * Mise en place des flux et du lanceur, côté Python (exécutée une fois, après le chargement de Pyodide).
 * Définit `_cyberlab_run(code, filename)` et `_cyberlab_pending_tasks(cancel)` dans `__main__`.
 *
 * Le script du joueur peut atteindre `__main__` (`import __main__`) : tout ce dont le lanceur a besoin
 * (flux, restauration des builtins, modules, fonctions natives) lui est lié à la définition (valeurs par
 * défaut, fermetures), sans nom global à remplacer. `import requests` lève une `ImportError` claire :
 * le bloqueur est remis en tête de `sys.meta_path` à chaque exécution.
 */
export const BOOTSTRAP = String.raw`
import builtins, io, linecache, sys, traceback
import _cyberlab_io


class _Output(io.TextIOBase):
    encoding = "utf-8"
    errors = "strict"

    def __init__(self, stream):
        self._stream = stream
        self.name = "<" + stream + ">"

    def writable(self):
        return True

    def isatty(self):
        return False

    def write(self, s, _io=_cyberlab_io, _isinstance=isinstance, _type=type, _len=len, _TypeError=TypeError):
        if not _isinstance(s, str):
            raise _TypeError(f"write() argument must be str, not {_type(s).__name__}")
        if s:
            _io.write(self._stream, s)
        return _len(s)


class _Input(io.TextIOBase):
    encoding = "utf-8"
    errors = "strict"
    name = "<stdin>"

    def readable(self):
        return True

    def isatty(self):
        return False

    def readline(self, size=-1, _io=_cyberlab_io):
        line = _io.read_line("")
        return "" if line is None else line + "\n"


def _input(prompt="", _io=_cyberlab_io, _str=str, _EOFError=EOFError):
    line = _io.read_line(_str(prompt))
    if line is None:
        raise _EOFError("EOF when reading a line")
    return line


class _NoNetwork:
    """Bloqueur d'import : pas de module réseau simulé en Python pour l'instant."""

    def find_spec(self, fullname, path=None, target=None, _ImportError=ImportError):
        if fullname == "requests" or fullname.startswith("requests."):
            raise _ImportError("${NO_NETWORK_MESSAGE}", name=fullname)
        return None


def _cyberlab_make_run():
    streams = (_Output("stdout"), _Output("stderr"), _Input())
    builtins.input = _input
    snapshot = dict(builtins.__dict__)
    no_network = _NoNetwork()

    def restore_builtins(_current=builtins.__dict__, _snapshot=snapshot, _list=list):
        # Une exécution précédente a pu modifier builtins (par ex. « builtins.print = None »).
        for name in _list(_current):
            if name not in _snapshot:
                del _current[name]
        _current.update(_snapshot)

    def run(
        code,
        filename,
        _streams=streams,
        _restore_builtins=restore_builtins,
        _no_network=no_network,
        _sys=sys,
        _linecache=linecache,
        _traceback=traceback,
        _builtins=builtins,
        _len=len,
        _compile=compile,
        _exec=exec,
        _print=print,
        _isinstance=isinstance,
        _type=type,
        _int=int,
        _SystemExit=SystemExit,
        _BaseException=BaseException,
        _KeyboardInterrupt=KeyboardInterrupt,
    ):
        _sys.stdout, _sys.stderr, _sys.stdin = _streams
        _restore_builtins()
        _sys.meta_path[:] = [_no_network] + [f for f in _sys.meta_path if f is not _no_network]
        _sys.modules.pop("requests", None)
        # Lignes de source dans les tracebacks, comme pour un vrai fichier.
        _linecache.cache[filename] = (_len(code), None, code.splitlines(True), filename)
        namespace = {"__name__": "__main__", "__file__": filename, "__builtins__": _builtins}
        try:
            _exec(_compile(code, filename, "exec"), namespace)
            return 0
        except _SystemExit as exc:
            status = exc.code
            if status is None:
                return 0
            if _isinstance(status, _int):
                return status & 0xFF
            _print(status, file=_sys.stderr)
            return 1
        except _BaseException as exc:
            # Sans le cadre du lanceur : la trace commence au script, comme avec « python fichier.py ».
            _traceback.print_exception(_type(exc), exc, exc.__traceback__.tb_next)
            return 130 if _isinstance(exc, _KeyboardInterrupt) else 1

    return run


def _cyberlab_make_pending_tasks():
    def pending_tasks(cancel, _modules=sys.modules, _RuntimeError=RuntimeError, _len=len):
        """Nombre de tâches asyncio encore en attente ; les annule si « cancel »."""
        asyncio = _modules.get("asyncio")
        if asyncio is None:
            return 0
        try:
            loop = asyncio.get_event_loop()
        except _RuntimeError:
            return 0
        pending = [task for task in asyncio.all_tasks(loop) if not task.done()]
        if cancel:
            for task in pending:
                task.cancel()
        return _len(pending)

    return pending_tasks


_cyberlab_run = _cyberlab_make_run()
_cyberlab_pending_tasks = _cyberlab_make_pending_tasks()
del _cyberlab_make_run, _cyberlab_make_pending_tasks
`;

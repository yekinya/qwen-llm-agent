from pathlib import Path
import runpy

runpy.run_path(str(Path(__file__).resolve().parent / "session/thread-registry.py"), run_name="__main__")

"""Build the native viewer once per source revision and launch it."""
import hashlib
import os
from pathlib import Path
import platform
import secrets
import subprocess
import tempfile


def launch(count, seed, benchmark):
    if platform.system() != "Darwin":
        raise SystemExit("Для режима Metal требуется macOS.")
    if not 1024 <= count <= 1048576 or benchmark < 0:
        raise SystemExit("Число организмов: 1024–1048576. Число поколений: 0 или больше.")
    src = Path(__file__).parent
    main = src / "main.swift"
    digest = hashlib.sha256(main.read_bytes() + platform.machine().encode()).hexdigest()[:16]
    cache = Path(tempfile.gettempdir()) / f"life-cube-metal-{os.getuid()}"
    cache.mkdir(mode=0o700, exist_ok=True)
    binary = cache / digest
    if not binary.exists():
        with tempfile.TemporaryDirectory(dir=cache) as build:
            output = Path(build) / "viewer"
            subprocess.run(["xcrun", "swiftc", "-O", str(main), "-o", str(output)], check=True)
            output.replace(binary)
    actual_seed = secrets.randbits(32) if seed is None else seed
    if not 0 <= actual_seed < 2**32:
        raise SystemExit("Начальное число должно помещаться в UInt32.")
    subprocess.run([str(binary), str(src / "world.metal"), str(count), str(actual_seed),
                    str(benchmark)], check=True)

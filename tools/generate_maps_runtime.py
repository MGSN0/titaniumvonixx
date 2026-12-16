#!/usr/bin/env python3
"""Gera a configuração pública do proxy de mapas, sem incluir credenciais privadas."""

import json
import os
import sys
from pathlib import Path


def generate(output_directory: Path) -> Path:
    output_directory.mkdir(parents=True, exist_ok=True)
    configuration = {
        "apiUrl": os.environ.get("MANUS_API_URL", ""),
        "browserKey": os.environ.get("MANUS_API_BROWSER_KEY", ""),
    }
    output_path = output_directory / "maps-runtime.js"
    output_path.write_text(
        f"globalThis.TITANIUM_MAPS_CONFIG = Object.freeze({json.dumps(configuration, separators=(',', ':'))});\n",
        encoding="utf-8",
    )
    return output_path


if __name__ == "__main__":
    destination = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(".")
    generate(destination)

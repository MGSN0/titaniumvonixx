#!/usr/bin/env python3
"""Gera a configuração pública de mapas e inicia o servidor estático do Preview."""

import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from generate_maps_runtime import generate

PROJECT_ROOT = Path(__file__).resolve().parents[1]
os.chdir(PROJECT_ROOT)
generate(PROJECT_ROOT)
port = int(os.environ.get("PORT", "3000"))
server = ThreadingHTTPServer(("0.0.0.0", port), SimpleHTTPRequestHandler)
print(f"TitaniumVonixx Preview disponível na porta {port}.", flush=True)
server.serve_forever()

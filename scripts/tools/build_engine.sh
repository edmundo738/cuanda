#!/usr/bin/env bash
# Compila a Cúanda Engine (C++20 Core + módulo Rust via C ABI se cargo estiver disponível)
# e executa os testes automatizados.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "${REPO_ROOT}"

if command -v cargo >/dev/null 2>&1; then
  echo "=== [1/3] Cargo detetado ($(cargo --version)) — a testar e compilar crate Rust ==="
  (cd engine/rust/cuanda_gameplay && cargo test && cargo build --release)
  echo "=== [2/3] A compilar núcleo C++20 ligado à biblioteca estática Rust ==="
  make -C engine clean
  make -C engine WITH_RUST=1 all
else
  echo "=== [AVISO] cargo/rustc não encontrado — a compilar núcleo C++20 com fallback C ABI ==="
  make -C engine all
fi

echo "=== [3/3] A executar suite de testes C++20 e smoke benchmark ==="
./build/cuanda_tests
./build/cuanda_engine --self-test

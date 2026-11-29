#!/usr/bin/env bash
# Instala oficialmente o Godot 4.7.2-stable (Linux x86_64), verifica SHA-512
# e executa o smoke test da Fase 0 do projeto Cúanda.

set -euo pipefail

GODOT_VERSION="${GODOT_VERSION:-4.7.2-stable}"
ARCHIVE_NAME="Godot_v${GODOT_VERSION}_linux.x86_64.zip"
BINARY_NAME="Godot_v${GODOT_VERSION}_linux.x86_64"
BASE_URL="https://github.com/godotengine/godot/releases/download/${GODOT_VERSION}"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
INSTALL_DIR="${REPO_ROOT}/tools/godot/${GODOT_VERSION}"
TMP_DIR="$(mktemp -d)"

cleanup() {
  rm -rf "${TMP_DIR}"
}
trap cleanup EXIT

echo "=== Cúanda — Instalação oficial do Godot ${GODOT_VERSION} (Linux x86_64) ==="
mkdir -p "${INSTALL_DIR}"

if [[ ! -x "${INSTALL_DIR}/${BINARY_NAME}" ]]; then
  echo "[1/4] A descarregar ${ARCHIVE_NAME} e SHA512-SUMS.txt da release oficial GitHub..."
  curl -fL --retry 3 -o "${TMP_DIR}/${ARCHIVE_NAME}" "${BASE_URL}/${ARCHIVE_NAME}"
  curl -fL --retry 3 -o "${TMP_DIR}/SHA512-SUMS.txt" "${BASE_URL}/SHA512-SUMS.txt"

  echo "[2/4] A verificar integridade SHA-512..."
  EXPECTED_HASH="$(grep -E "[[:space:]]${ARCHIVE_NAME}$" "${TMP_DIR}/SHA512-SUMS.txt" | awk '{print $1}')"
  if [[ -z "${EXPECTED_HASH}" ]]; then
    echo "ERRO: hash SHA-512 para ${ARCHIVE_NAME} não encontrado em SHA512-SUMS.txt." >&2
    exit 1
  fi
  ACTUAL_HASH="$(sha512sum "${TMP_DIR}/${ARCHIVE_NAME}" | awk '{print $1}')"
  if [[ "${EXPECTED_HASH}" != "${ACTUAL_HASH}" ]]; then
    echo "ERRO: verificação SHA-512 falhou!" >&2
    echo "  Esperado: ${EXPECTED_HASH}" >&2
    echo "  Obtido:   ${ACTUAL_HASH}" >&2
    exit 1
  fi
  echo "[OK] SHA-512 validado."

  echo "[3/4] A extrair para ${INSTALL_DIR}..."
  unzip -o -q "${TMP_DIR}/${ARCHIVE_NAME}" -d "${INSTALL_DIR}"
  chmod +x "${INSTALL_DIR}/${BINARY_NAME}"
else
  echo "[OK] Godot ${GODOT_VERSION} já está instalado em ${INSTALL_DIR}/${BINARY_NAME}."
fi

GODOT_BIN="${INSTALL_DIR}/${BINARY_NAME}"
echo "Versão instalada: $("${GODOT_BIN}" --version)"

echo "[4/4] A importar recursos e executar Fase 0 Smoke Test..."
"${GODOT_BIN}" --headless --path "${REPO_ROOT}" --import
"${GODOT_BIN}" --headless --path "${REPO_ROOT}" -- --smoke-test

echo ""
echo "[APROVADO] Godot ${GODOT_VERSION} instalado e validado em modo headless."
echo "Para abrir o editor visual:"
echo "  \"${GODOT_BIN}\" --editor --path \"${REPO_ROOT}\""

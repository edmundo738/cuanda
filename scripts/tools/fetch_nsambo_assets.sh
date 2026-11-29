#!/usr/bin/env bash
# Consulta e transfere assets sob demanda a partir do repositório oficial do criador:
# https://github.com/edmundo738/Nsambo/tree/arena/caa2461b-nsambo/game-assets

set -euo pipefail

REPO="edmundo738/Nsambo"
BRANCH="arena/caa2461b-nsambo"
BASE_PATH="game-assets"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CACHE_DIR="${REPO_ROOT}/tools/nsambo_cache"

usage() {
  cat <<EOF
Uso:
  $0 --list [subpasta]            Lista os ficheiros disponíveis em Nsambo/game-assets
  $0 --fetch <caminho_relativo>   Copia um ficheiro específico de game-assets/ para tools/nsambo_cache/
EOF
}

if [[ $# -lt 1 ]]; then
  usage
  exit 1
fi

case "$1" in
  --list)
    SUB="${2:-}"
    TARGET="${BASE_PATH}${SUB:+/${SUB}}"
    gh api "repos/${REPO}/contents/${TARGET}?ref=${BRANCH}" \
      --jq '.[] | "\(.type)\t\(.size)\t\(.path)"'
    ;;
  --fetch)
    if [[ $# -lt 2 ]]; then
      echo "Erro: especifica o caminho relativo dentro de game-assets/." >&2
      exit 1
    fi
    REL="$2"
    mkdir -p "${CACHE_DIR}"
    if [[ ! -d "${CACHE_DIR}/.git" ]]; then
      git clone --depth 1 --branch "${BRANCH}" --filter=blob:none --no-checkout \
        "https://github.com/${REPO}.git" "${CACHE_DIR}"
      git -C "${CACHE_DIR}" sparse-checkout init --no-cone
    else
      git -C "${CACHE_DIR}" fetch --depth 1 origin "${BRANCH}"
      git -C "${CACHE_DIR}" sparse-checkout init --no-cone
    fi
    git -C "${CACHE_DIR}" sparse-checkout add "/${BASE_PATH}/${REL}"
    git -C "${CACHE_DIR}" checkout "${BRANCH}" -- "${BASE_PATH}/${REL}" 2>/dev/null || git -C "${CACHE_DIR}" checkout FETCH_HEAD -- "${BASE_PATH}/${REL}"
    echo "[OK] Disponível em: ${CACHE_DIR}/${BASE_PATH}/${REL}"
    ;;
  *)
    usage
    exit 1
    ;;
esac

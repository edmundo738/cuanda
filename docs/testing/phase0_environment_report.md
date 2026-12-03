# Relatório Técnico — Fase 0: Diagnóstico de Ambiente e Instalação do Godot 4

**Data:** 2026-11-28  
**Branch:** `arena/7b5d2567-cuanda`  
**Objetivo:** Diagnosticar o ambiente de execução, preparar Godot 4 e ferramentas de suporte, e validar a estrutura base antes de iniciar a Fase 1 (Planta-Mestra e Geografia).

---

## 1. Diagnóstico do Ambiente Atual (Sandbox Cloud)

| Componente | Resultado medido |
| --- | --- |
| **Sistema Operativo** | Debian GNU/Linux 12 (bookworm), Kernel `6.1.158+` |
| **Arquitetura** | `x86_64` |
| **Processador** | Intel(R) Xeon(R) Processor @ 2.60GHz (2 threads / 1 core KVM) |
| **Memória RAM** | 3.8 GiB total (3.6 GiB disponíveis, 0 B swap) |
| **Disco Livre** | 20 GiB livres em `/` (`/dev/root`, 21 GiB total) |
| **Placa Gráfica / GPU** | **Nenhuma GPU disponível** (`/dev/dri` inexistente, `lspci` sem dispositivo gráfico) |
| **Drivers / Display** | Sem servidor X11/Xvfb, sem `libGL`, sem `libEGL`, sem `libvulkan` |
| **Ferramentas pré-instaladas** | `git 2.39.5`, `gh`, `python3 3.11.2`, `pip 23.0.1`, `node`, `npm`, `curl`, `wget`, `unzip`, `tar`, `convert` (ImageMagick), `gcc`/`g++` |
| **Godot / Blender pré-instalados** | Nenhum (`godot`, `godot4` e `blender` ausentes) |
| **Política de rede (egress)** | Acesso externo permitido apenas a: `github.com`, `codeload.github.com`, `api.github.com`, `registry.npmjs.org`, `pypi.org`, `files.pythonhosted.org` |

---

## 2. Análise da Instalação do Godot 4 e Blender neste Ambiente

### 2.1. Godot 4 (`4.7.2-stable` — versão estável oficial mais recente em 2026-11-28)

- **Consultado via GitHub API oficial (`godotengine/godot`):**
  - Versão estável mais recente: **`4.7.2-stable`** (publicada em 2026-08-18, `CONFIG_VERSION = 5`).
  - Pacote Linux oficial: `Godot_v4.7.2-stable_linux.x86_64.zip` (74 MB).
  - Pacote Windows oficial: `Godot_v4.7.2-stable_win64.exe.zip` (82 MB).
  - Checksums oficiais: `SHA512-SUMS.txt`.
- **Tentativa de instalação direta na sandbox:**
  - **Falhou por bloqueio de rede da sandbox:** o URL oficial de GitHub Releases redireciona (`HTTP 302`) para `release-assets.githubusercontent.com`, que é bloqueado pela firewall da sandbox (`curl (35) SSL_ERROR_SYSCALL` / `gh release download: EOF`).
  - `apt-get` (`deb.debian.org`) também está bloqueado pela mesma política de rede.
  - Compilar o Godot 4 a partir do código-fonte (`codeload.github.com`) não é viável nesta sandbox devido à ausência de headers/bibliotecas de desenvolvimento (`pkg-config`, `libx11-dev`, `libgl-dev`), apenas 2 threads CPU e 3.8 GiB RAM sem swap (o linker C++ exige >4 GiB RAM).
  - Em conformidade com a secção 3.4 do `AGENT_INSTRUCTIONS.md`, **não** foram descarregados binários de origens não oficiais ou não verificadas.

### 2.2. Blender

- O instalador/binário gráfico do Blender também não está acessível via `apt-get` ou `download.blender.org` devido ao bloqueio de rede da sandbox.
- A biblioteca oficial `bpy==4.5.17` existe no PyPI, mas requer bibliotecas partilhadas X11/OpenGL (`libSM.so.6`, `libICE.so.6`, `libGL.so.1`, `libXi.so.6`) ausentes nesta imagem Linux headless mínima.

### 2.3. Ferramentas Instaladas e Verificadas na Sandbox (`/opt/cuanda-venv`)

Para garantir validação real e produção autónoma de assets na sandbox sem depender de sites bloqueados, foram instaladas via PyPI oficial (`files.pythonhosted.org`) num ambiente isolado fora do repositório Git:

| Ferramenta | Versão | Finalidade | Estado |
| --- | --- | --- | --- |
| `gdtoolkit` (`gdparse`, `gdlint`, `gdformat`) | `4.5.0` | Validação sintática, linting e formatação de GDScript 4 | **Instalado e testado** |
| `trimesh` | `5.2.2` | Geração determinística e validação técnica de malhas `.glb`/glTF 2.0 (escala, normais, UVs, triângulos) | **Instalado e testado** |
| `Pillow` | `13.0.0` | Geração e inspeção de texturas PBR / estilo PSX | **Instalado e testado** |
| `numpy` | `2.4.6` | Processamento numérico para geometria e mapas de textura | **Instalado e testado** |

---

## 3. Configuração do Projeto e Scripts de Instalação para o Computador Local

Para instalar e validar o **Godot 4.7.2-stable** no teu computador local (Windows ou Linux), foram criados scripts oficiais com verificação obrigatória de integridade **SHA-512**:

- **Windows (PowerShell):**
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts\tools\install_godot.ps1
  ```
  *(Em GPUs antigas como Intel HD 3000 / ThinkPad Edge E520, se houver erro OpenGL 3.3, executar com `-UseAngle`:)*
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts\tools\install_godot.ps1 -UseAngle
  ```
- **Linux (Bash):**
  ```bash
  ./scripts/tools/install_godot.sh
  ```

### Renderer escolhido em `project.godot`

- **`gl_compatibility` (Compatibility / OpenGL 3.3 / ANGLE)** configurado por defeito, seguindo estritamente a Secção 3.2 do manual — seguro para GPUs integradas/antigas e coerente com a estética PSX/PS1 modernizada.

---

## 4. Testes Executados na Fase 0

| Teste | Comando / Método | Resultado | Categoria |
| --- | --- | --- | --- |
| Validação de `project.godot` | `validate_phase0.py` | **Testado e aprovado** (`config_version=5`, `gl_compatibility`, `main_scene` válida) | Integração |
| Validação estrutural de `Phase0_SmokeTest.tscn` | `validate_phase0.py` | **Testado e aprovado** (`format=3`, `load_steps=10`, referências válidas) | Integração |
| Geração e geometria de `reference_cube_1m.glb` | `validate_phase0.py --generate` | **Testado e aprovado** (glTF 2.0 válido, 1996 bytes, 1.0×1.0×1.0 m, base Y=0, 12 tris, normais para fora, UVs, textura embutida) | Geometria |
| Sintaxe GDScript 4 (`phase0_smoke_test.gd`) | `gdparse` | **Testado e aprovado** (0 erros de sintaxe) | Funcional / Estático |
| Qualidade GDScript (`phase0_smoke_test.gd`) | `gdlint` | **Testado e aprovado** (`Success: no problems found`) | Estático |
| Sintaxe scripts Bash | `bash -n scripts/tools/*.sh` | **Testado e aprovado** | Estático |
| Acesso ao repositório `edmundo738/Nsambo/game-assets` | `./scripts/tools/fetch_nsambo_assets.sh --list` | **Testado e aprovado** (15 entradas listadas) | Integração |
| Execução real do binário Godot 4 + renderização 3D | Bloqueado na sandbox (sem download de `release-assets.githubusercontent.com` e sem GPU) | **Não testado na sandbox — requer execução no PC local** via `install_godot.ps1` / `install_godot.sh` | Visual / Desempenho |

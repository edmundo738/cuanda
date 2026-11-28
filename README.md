# Cúanda

Jogo 3D sandbox de mundo aberto ambientado em **Cúanda**, uma cidade fictícia inspirada na geografia, arquitetura e cultura de Luanda, Angola. Vive como quiseres: trabalha, estuda, explora, cria relações e enfrenta escolhas. Respeita a lei ou sofre as consequências. Um mundo artesanal de **60 km²**, em estilo **PSX/PS1 modernizado**, desenvolvido em **Godot 4**.

---

## Arquitetura do Projeto

- **Mundo Principal (`Cuanda_Main` — 60 km²):** construído manualmente a partir de uma planta-mestra única (geografia completa primeiro, cidade progressivamente por cima).
- **Laboratório de Testes (`Cuanda Test Grounds`):** mapa independente para desenvolver e validar mecânicas (movimento, escalada, veículos, interações, NPCs) antes de integrar no mundo principal.
- **Sistemas Reutilizáveis (`systems/`):** mecânicas desacopladas da geografia.
- **Manual do Agente:** ver [`AGENT_INSTRUCTIONS.md`](AGENT_INSTRUCTIONS.md).
- **Catálogo de Assets:** ver [`docs/ASSET_CATALOG.md`](docs/ASSET_CATALOG.md).
- **Repositório Externo Oficial de Assets:** [`edmundo738/Nsambo` (`game-assets/`)](https://github.com/edmundo738/Nsambo/tree/arena/caa2461b-nsambo/game-assets).

---

## Fase 0 — Instalação Rápida do Godot 4 (4.7.2-stable)

Os scripts abaixo descarregam a release oficial do Godot 4 a partir de `github.com/godotengine/godot`, validam o checksum **SHA-512**, importam o projeto e executam o smoke test 3D (`tests/phase0_smoke/Phase0_SmokeTest.tscn`):

### Windows (PowerShell)
```powershell
powershell -ExecutionPolicy Bypass -File scripts\tools\install_godot.ps1
```
*(Em placas gráficas antigas / OpenGL < 3.3, usar `-UseAngle` para ativar o driver `opengl3_angle`.)*

### Linux (Bash)
```bash
./scripts/tools/install_godot.sh
```

### Consultar Assets do Repositório Nsambo
```bash
./scripts/tools/fetch_nsambo_assets.sh --list
```

---

## Estado Atual

- **Fase 0 (Preparação):** estrutura base, configuração Godot 4 (`gl_compatibility`), cena de smoke test 3D, modelo de referência `.glb` (1m), scripts de instalação oficial com SHA-512 e documentação inicial prontos. Ver relatório completo em [`docs/testing/phase0_environment_report.md`](docs/testing/phase0_environment_report.md).
- **Próximo passo:** validar o Godot 4 no computador local e confirmar a decisão `DEC-PEND-001` (definição dos 60 km²: terra firme vs terra + oceano) antes de iniciar a **Fase 1 (Planta-Mestra e Geografia)**.

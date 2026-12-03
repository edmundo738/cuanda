# DATA_CONTRACTS.md — Contratos de Dados e Interfaces

> **Estado atual:** os contratos JSON Schema formais em `contracts/schemas/` estão **[PLANEADOS — M1.2]** e ainda **não existem** em código. Este documento regista com exatidão (1) o que está **[IMPLEMENTADO]** hoje e (2) a especificação-alvo versionada para **M1.2**.

---

## 1. Contratos Atualmente Implementados no Código (`v0.3`)

### 1.1. C ABI C++20 ↔ Rust (`engine/cpp/include/cuanda/cuanda_ffi.h`) — **[IMPLEMENTADO · ABI v1]**
- `uint32_t cuanda_core_abi_version(void)` -> retorna `1`.
- `int32_t cuanda_core_validate_glb(const char* path, uint32_t* out_vertices, uint32_t* out_triangles)`.
- `CuandaSectorCoord cuanda_core_world_to_sector(float world_x, float world_z)` (grelha `10 km × 6 km`, setores `1 km²`).
- `CuandaGameplayState cuanda_rust_gameplay_init(void)` (inicializa `kwanza_balance = 25000`, `energy/hunger/hydration/stress/reputation`).
- `void cuanda_rust_gameplay_tick(CuandaGameplayState* state, float dt, uint8_t is_sprinting)`.
- `int32_t cuanda_rust_apply_transaction(CuandaGameplayState* state, int64_t delta_kwanza)` (`0` OK, `-1` null, `-2` saldo insuficiente).
- `CuandaSectorCoord cuanda_rust_world_to_sector(float world_x, float world_z)`.

### 1.2. Formato de Cena Atual (`world/test_world/Test_Grounds.cuanda.json`) — **[IMPLEMENTADO · SEM SCHEMA]**
Campos lidos por `engine/cpp/src/scene_io.cpp`:
- Raiz: `name` (`string`), `spawn` (`[x,y,z]`), `spawn_yaw` (`float`), `entities` (`array`).
- Entidade: `name`, `tag`, `kind` (`box|glb|door|landmark|ramp|table|chair|bed|chest|radio|pickup`), `material`, `pos`, `size`, `color`, `rotation_y`, `glb`, `glb_scale`, `ramp_dir` (`0..3`), `solid`, `climbable`, `interactable`, `interact_text`.
- **Limitações atuais a resolver em M1.2/M1.3:**
  - Não possui `schema_version` nem `entity_id` estável (usa `next_id++` volátil).
  - `/api/scene` serializa `kind` como inteiro mágico (`0..10`), acoplando `server.cpp` e `renderer.js`.

### 1.3. Endpoints HTTP Atuais (`engine/cpp/src/server.cpp`) — **[IMPLEMENTADO · SEM VALIDAÇÃO DE SCHEMA]**
- `GET /`, `GET /renderer.js`, `GET /api/tex/<material>.bmp` (10 materiais).
- `GET /api/scene`, `GET /api/audit`, `GET /api/state`, `GET /api/software.ppm`.
- `POST /api/sync`, `POST /api/input`, `POST /api/reload`, `POST /api/reset`.

---

## 2. Contratos Versionados Alvo (Especificação para M1.2)

Todos os contratos abaixo serão formalizados em `contracts/schemas/*.schema.json` com `schema_version: 1`, exemplos válidos e inválidos e validação automática em Python/C++ sobre `world/test_world/Test_Grounds.cuanda.json`.

### 2.1. `entity.schema.json` — Identidade de Entidade
```json
{
  "schema_version": 1,
  "entity_id": "chair_01",
  "entity_type": "smart_object",
  "archetype_id": "domestic_chair_wood",
  "persistent": true,
  "transform": { "position": [-6.15, 0.0, 7.35], "rotation_y": 0.0, "scale": [0.58, 0.96, 0.58] }
}
```
Regras: `entity_id` único no formato `^[a-z0-9_]+$`; nunca gerado por posição no array; `persistent` controla inclusão no SaveGame.

### 2.2. `npc.schema.json` — Agente NPC
Convenção única para necessidades: escala **`0` (crítico/esgotado) a `100` (satisfeito/pleno)**.
```json
{
  "schema_version": 1,
  "npc_id": "npc_mateus",
  "entity_id": "npc_mateus",
  "identity": { "name": "Mateus", "occupation": "resident" },
  "needs": { "hunger": 80, "energy": 85, "social": 60 },
  "personality": { "friendliness": 0.8, "sociability": 0.7, "patience": 0.6 },
  "behavior": { "state": "idle", "goal": "wander", "target_id": null }
}
```

### 2.3. `item.schema.json` — Definição de Item & Inventário
Separa estritamente `item_definition_id` (catálogo) de `item_instance_id` (unidade concreta).
- Operações de inventário devolvem códigos explícitos: `SUCCESS`, `INVENTORY_FULL`, `WEIGHT_EXCEEDED`, `INVALID_ITEM`, `INVALID_OWNER`, `DUPLICATE_INSTANCE`, `ITEM_NOT_FOUND`.

### 2.4. `interaction.schema.json` — Smart Object, Slots e Ações
- Define `object_id`, `object_type`, `capacity`, `interaction_points` (offsets locais derivados do transform do objeto) e `actions`.
- Estados atómicos de reserva de slot: `FREE | RESERVED | OCCUPIED | DISABLED`, com `owner_entity_id` e `expires_at` (tempo de simulação).
- Códigos explícitos de reserva: `SUCCESS`, `OBJECT_NOT_FOUND`, `SLOT_NOT_FOUND`, `SLOT_OCCUPIED`, `SLOT_DISABLED`, `ALREADY_RESERVED`.

### 2.5. `event.schema.json` — Evento do Event Bus
```json
{
  "schema_version": 1,
  "event_id": "evt_000001",
  "event_type": "DOOR_TOGGLED",
  "timestamp": 12.5,
  "source_entity_id": "player_001",
  "target_entity_id": "test_door_01",
  "payload": { "open": true }
}
```
`timestamp` é sempre tempo de simulação (segundos monotónicos desde o início do relógio).

### 2.6. `save.schema.json` — Persistência Versionada (Alvo M6)
Define `manifest` (`schema_version`, `engine_version`, `saved_at`, `checksum`), `world_state`, `player_state`, `entities[]`, `inventories[]`, `social_state` e `event_history[]`.

---

## 3. Regra de Compatibilidade na Migração

Durante M1.2 e M1.3, o loader `SceneIO` continuará a carregar `Test_Grounds.cuanda.json` sem partir o Live Preview:
1. Em M1.2 adicionaremos `schema_version` e `entity_id` estáveis compatíveis com a cena atual e validaremos todos os ficheiros existentes contra os schemas.
2. Em M1.3 os serviços C++20 adotarão estes contratos internamente sem quebrar os 28 testes existentes nem os endpoints atuais.

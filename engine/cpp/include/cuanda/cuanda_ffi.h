#ifndef CUANDA_FFI_H
#define CUANDA_FFI_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Stable C ABI shared between:
 *   - Cúanda C++20 Core Engine (engine/cpp)
 *   - Cúanda Rust Gameplay & Streaming Crate (engine/rust/cuanda_gameplay)
 */

typedef struct CuandaVec3 {
    float x;
    float y;
    float z;
} CuandaVec3;

typedef struct CuandaNeeds {
    float energy;       /* 0..100 */
    float hunger;       /* 0..100 */
    float hydration;    /* 0..100 */
    float health;       /* 0..100 */
    float mental_calm;  /* 0..100 (horror psicológico / stress) */
} CuandaNeeds;

typedef struct CuandaGameplayState {
    int64_t kwanza_balance;  /* Moeda local: Kwanzas (Kz) */
    uint8_t wanted_level;    /* 0..5 estrelas / consequências legais */
    int32_t reputation;      /* -100..+100 */
    CuandaNeeds needs;
} CuandaGameplayState;

typedef struct CuandaSectorCoord {
    int32_t sector_x;  /* 0..9 para grade manual de 10 km */
    int32_t sector_z;  /* 0..5 para grade manual de 6 km  */
    uint8_t in_bounds; /* 1 se dentro dos 60 km², 0 se oceano exterior */
} CuandaSectorCoord;

/* C++ Core functions callable from Rust */
uint32_t cuanda_core_abi_version(void);
int32_t  cuanda_core_validate_glb(const char* path, uint32_t* out_vertices, uint32_t* out_triangles);
CuandaSectorCoord cuanda_core_world_to_sector(float world_x, float world_z);

/* Rust Gameplay functions callable from C++ (implemented in engine/rust/cuanda_gameplay) */
CuandaGameplayState cuanda_rust_gameplay_init(void);
void cuanda_rust_gameplay_tick(CuandaGameplayState* state, float dt_seconds, uint8_t is_sprinting);
int32_t cuanda_rust_apply_transaction(CuandaGameplayState* state, int64_t delta_kwanza);
CuandaSectorCoord cuanda_rust_world_to_sector(float world_x, float world_z);

#ifdef __cplusplus
}
#endif

#endif /* CUANDA_FFI_H */

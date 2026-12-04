cmake_minimum_required(VERSION 3.20)
project(CuandaEngine VERSION 0.4.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# Native PC Backend Options (Windows MSVC / MinGW-w64 / Linux)
option(CUANDA_ENABLE_VULKAN "Enable Native Vulkan 1.3 GPU Backend (requires Vulkan SDK)" OFF)
option(CUANDA_ENABLE_DX12   "Enable Native DirectX 12 GPU Backend (Windows SDK)" OFF)
option(CUANDA_ENABLE_SDL3   "Enable Native SDL3 Window & Input (requires SDL3)" OFF)
option(CUANDA_BUILD_TESTS   "Build Cúanda Engine unit tests" ON)

set(CUANDA_CORE_SOURCES
    src/glb_loader.cpp
    src/scene_io.cpp
    src/auditor.cpp
    src/texture_baker.cpp
    src/ecs.cpp
    src/spatial_hash.cpp
    src/persistence.cpp
    src/observability.cpp
    src/event_bus.cpp
    src/smart_object.cpp
    src/interaction.cpp
    src/physics.cpp
    src/npc.cpp
    src/rasterizer.cpp
    src/rhi_software.cpp
    src/rhi_vulkan.cpp
    src/rhi_dx12.cpp
    src/sics.cpp
    src/cuanda_ffi.cpp
)

add_library(cuanda_core STATIC ${CUANDA_CORE_SOURCES})
target_include_directories(cuanda_core PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/include)

if(MSVC)
    target_compile_options(cuanda_core PRIVATE /W4 /utf-8)
else()
    target_compile_options(cuanda_core PRIVATE -Wall -Wextra -Wpedantic)
endif()

if(CUANDA_ENABLE_VULKAN)
    find_package(Vulkan REQUIRED)
    target_link_libraries(cuanda_core PUBLIC Vulkan::Vulkan)
    target_compile_definitions(cuanda_core PUBLIC CUANDA_HAS_VULKAN=1)
endif()

if(CUANDA_ENABLE_DX12 AND WIN32)
    target_link_libraries(cuanda_core PUBLIC d3d12 dxgi d3dcompiler)
    target_compile_definitions(cuanda_core PUBLIC CUANDA_HAS_DX12=1)
endif()

if(CUANDA_ENABLE_SDL3)
    find_package(SDL3 REQUIRED)
    target_link_libraries(cuanda_core PUBLIC SDL3::SDL3)
    target_compile_definitions(cuanda_core PUBLIC CUANDA_HAS_SDL3=1)
endif()

# Standalone Native PC Executable (no browser, no HTTP server)
add_executable(cuanda_native src/native_app.cpp)
target_link_libraries(cuanda_native PRIVATE cuanda_core)

# CLI + HTTP Preview Server Executable (POSIX / Linux / macOS; Windows uses Winsock in future M3)
if(UNIX)
    find_package(Threads REQUIRED)
    add_executable(cuanda_engine src/main.cpp src/server.cpp)
    target_link_libraries(cuanda_engine PRIVATE cuanda_core Threads::Threads)
endif()

if(CUANDA_BUILD_TESTS)
    enable_testing()
    add_executable(cuanda_tests tests/test_engine.cpp)
    target_link_libraries(cuanda_tests PRIVATE cuanda_core)
    add_test(NAME cuanda_core_tests COMMAND cuanda_tests WORKING_DIRECTORY ${CMAKE_CURRENT_SOURCE_DIR}/../..)
endif()

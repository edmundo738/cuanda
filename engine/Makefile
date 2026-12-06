CXX      := g++
CXXFLAGS := -std=c++20 -O2 -Wall -Wextra -Wpedantic -Icpp/include
AR       := ar

BUILD_DIR := ../build
CORE_SRCS := \
	cpp/src/glb_loader.cpp \
	cpp/src/scene_io.cpp \
	cpp/src/auditor.cpp \
	cpp/src/texture_baker.cpp \
	cpp/src/ecs.cpp \
	cpp/src/spatial_hash.cpp \
	cpp/src/persistence.cpp \
	cpp/src/event_bus.cpp \
	cpp/src/smart_object.cpp \
	cpp/src/interaction.cpp \
	cpp/src/physics.cpp \
	cpp/src/npc.cpp \
	cpp/src/rasterizer.cpp \
	cpp/src/rhi_software.cpp \
	cpp/src/rhi_vulkan.cpp \
	cpp/src/rhi_dx12.cpp \
	cpp/src/cuanda_ffi.cpp

CORE_OBJS   := $(patsubst cpp/src/%.cpp,$(BUILD_DIR)/obj/%.o,$(CORE_SRCS))
SERVER_OBJ  := $(BUILD_DIR)/obj/server.o
MAIN_OBJ    := $(BUILD_DIR)/obj/main.o
NATIVE_OBJ  := $(BUILD_DIR)/obj/native_app.o
TEST_OBJ    := $(BUILD_DIR)/obj/test_engine.o

RUST_DIR    := rust/cuanda_gameplay
RUST_LIB    := $(RUST_DIR)/target/release/libcuanda_gameplay.a
EXTRA_FLAGS :=
EXTRA_LIBS  := -pthread

ifeq ($(WITH_RUST),1)
EXTRA_FLAGS += -DCUANDA_WITH_RUST
EXTRA_LIBS  += $(RUST_LIB) -ldl
endif

.PHONY: all test clean rust-lib

all: $(BUILD_DIR)/cuanda_engine $(BUILD_DIR)/cuanda_native $(BUILD_DIR)/cuanda_tests

$(BUILD_DIR)/obj:
	mkdir -p $(BUILD_DIR)/obj

$(BUILD_DIR)/obj/%.o: cpp/src/%.cpp | $(BUILD_DIR)/obj
	$(CXX) $(CXXFLAGS) $(EXTRA_FLAGS) -c $< -o $@

$(BUILD_DIR)/obj/test_engine.o: cpp/tests/test_engine.cpp | $(BUILD_DIR)/obj
	$(CXX) $(CXXFLAGS) $(EXTRA_FLAGS) -c $< -o $@

$(BUILD_DIR)/libcuanda_core.a: $(CORE_OBJS)
	$(AR) rcs $@ $^

$(RUST_LIB):
	cd $(RUST_DIR) && cargo build --release

$(BUILD_DIR)/cuanda_engine: $(MAIN_OBJ) $(SERVER_OBJ) $(BUILD_DIR)/libcuanda_core.a $(if $(filter 1,$(WITH_RUST)),$(RUST_LIB),)
	$(CXX) $(CXXFLAGS) $(EXTRA_FLAGS) $(MAIN_OBJ) $(SERVER_OBJ) $(BUILD_DIR)/libcuanda_core.a $(EXTRA_LIBS) -o $@

$(BUILD_DIR)/cuanda_native: $(NATIVE_OBJ) $(BUILD_DIR)/libcuanda_core.a $(if $(filter 1,$(WITH_RUST)),$(RUST_LIB),)
	$(CXX) $(CXXFLAGS) $(EXTRA_FLAGS) $(NATIVE_OBJ) $(BUILD_DIR)/libcuanda_core.a $(EXTRA_LIBS) -o $@

$(BUILD_DIR)/cuanda_tests: $(TEST_OBJ) $(BUILD_DIR)/libcuanda_core.a $(if $(filter 1,$(WITH_RUST)),$(RUST_LIB),)
	$(CXX) $(CXXFLAGS) $(EXTRA_FLAGS) $(TEST_OBJ) $(BUILD_DIR)/libcuanda_core.a $(EXTRA_LIBS) -o $@

test: $(BUILD_DIR)/cuanda_tests $(BUILD_DIR)/cuanda_engine
	cd .. && ./build/cuanda_tests
	cd .. && ./build/cuanda_engine --self-test

clean:
	rm -rf $(BUILD_DIR)

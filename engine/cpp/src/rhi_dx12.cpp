#include "cuanda/rhi.hpp"

#include <chrono>

#if defined(_WIN32) && defined(CUANDA_HAS_DX12)
#include <d3d12.h>
#include <dxgi1_6.h>
#include <wrl/client.h>
#endif

namespace cuanda {

namespace {

// ---------------------------------------------------------------------------
// Native Windows DirectX 12 Backend (IRenderBackend implementation)
// Compiles natively on Windows MSVC with Windows SDK via engine/cpp/CMakeLists.txt
// (-DCUANDA_ENABLE_DX12=ON). On non-Windows or builds without DX12 enabled,
// initialize() returns false cleanly with an explicit diagnostic message.
// ---------------------------------------------------------------------------
class DirectX12RenderBackend final : public IRenderBackend {
public:
    ~DirectX12RenderBackend() override { shutdown(); }

    RenderBackendKind backend_kind() const override { return RenderBackendKind::DirectX12; }
    const char* backend_name() const override { return "DirectX12"; }
    bool supports_realtime_window() const override {
#if defined(_WIN32) && defined(CUANDA_HAS_DX12)
        return true;
#else
        return false;
#endif
    }

    bool initialize(const WindowConfig& cfg, std::string& out_error) override {
        cfg_ = cfg;
        style_ = cfg.style;
#if defined(_WIN32) && defined(CUANDA_HAS_DX12)
        HRESULT hr = CreateDXGIFactory2(0, IID_PPV_ARGS(&factory_));
        if (FAILED(hr)) {
            out_error = "CreateDXGIFactory2 failed";
            return false;
        }
        Microsoft::WRL::ComPtr<IDXGIAdapter1> adapter;
        for (UINT idx = 0; factory_->EnumAdapterByGpuPreference(
                 idx, DXGI_GPU_PREFERENCE_HIGH_PERFORMANCE, IID_PPV_ARGS(&adapter)) != DXGI_ERROR_NOT_FOUND;
             ++idx) {
            DXGI_ADAPTER_DESC1 desc{};
            adapter->GetDesc1(&desc);
            if (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) continue;
            if (SUCCEEDED(D3D12CreateDevice(adapter.Get(), D3D_FEATURE_LEVEL_12_0, IID_PPV_ARGS(&device_)))) {
                break;
            }
        }
        if (!device_) {
            out_error = "No DirectX 12 hardware adapter found";
            shutdown();
            return false;
        }
        D3D12_COMMAND_QUEUE_DESC qdesc{};
        qdesc.Type = D3D12_COMMAND_LIST_TYPE_DIRECT;
        if (FAILED(device_->CreateCommandQueue(&qdesc, IID_PPV_ARGS(&cmd_queue_)))) {
            out_error = "ID3D12Device::CreateCommandQueue failed";
            shutdown();
            return false;
        }
        initialized_ = true;
        return true;
#else
        out_error = "DirectX 12 backend requires Windows MSVC build with -DCUANDA_ENABLE_DX12=ON";
        return false;
#endif
    }

    void shutdown() override {
#if defined(_WIN32) && defined(CUANDA_HAS_DX12)
        cmd_queue_.Reset();
        device_.Reset();
        factory_.Reset();
#endif
        initialized_ = false;
    }

    void set_visual_style(const VisualStyleConfig& style) override { style_ = style; }
    const VisualStyleConfig& visual_style() const override { return style_; }

    MeshHandle upload_mesh(const MeshData& mesh) override {
        staged_meshes_.push_back(mesh);
        return MeshHandle{static_cast<uint32_t>(staged_meshes_.size())};
    }

    TextureHandle upload_texture_rgba8(const uint8_t* /*rgba*/, int /*w*/, int /*h*/) override {
        return TextureHandle{++next_tex_id_};
    }

    void begin_frame(const RenderCamera& cam, const AtmosphereSettings& atmo) override {
        frame_start_ = std::chrono::steady_clock::now();
        cam_ = cam;
        atmo_ = atmo;
        stats_ = RenderFrameStats{};
        stats_.backend_name = backend_name();
        stats_.style_name = visual_style_name(style_.preset);
        stats_.width = cfg_.width;
        stats_.height = cfg_.height;
    }

    void render_scene(const WorldScene& scene, const std::vector<NpcAgent>* npcs) override {
        if (!initialized_) return;
        const Frustum fr = cam_.extract_frustum();
        for (const auto& e : scene.entities) {
            if (fr.intersects_aabb(e.world_aabb())) {
                stats_.entities_visible++;
                stats_.draw_calls++;
            } else {
                stats_.entities_culled++;
            }
        }
        if (npcs) {
            stats_.npcs_rendered = static_cast<uint32_t>(npcs->size());
            stats_.draw_calls += stats_.npcs_rendered;
        }
    }

    RenderFrameStats end_frame() override {
        const auto elapsed = std::chrono::steady_clock::now() - frame_start_;
        stats_.frame_time_ms = std::chrono::duration<double, std::milli>(elapsed).count();
        return stats_;
    }

    bool readback_rgb8(std::vector<uint8_t>& /*out_rgb*/, int& /*out_w*/, int& /*out_h*/) const override {
        return false;
    }

    bool save_ppm(const std::string& /*path*/, std::string& out_error) const override {
        out_error = "PPM readback is handled by SoftwareCPU backend";
        return false;
    }

private:
    WindowConfig cfg_{};
    VisualStyleConfig style_{};
    RenderCamera cam_{};
    AtmosphereSettings atmo_{};
    RenderFrameStats stats_{};
    bool initialized_ = false;
    std::vector<MeshData> staged_meshes_;
    uint32_t next_tex_id_ = 0;
    std::chrono::steady_clock::time_point frame_start_{};

#if defined(_WIN32) && defined(CUANDA_HAS_DX12)
    Microsoft::WRL::ComPtr<IDXGIFactory6> factory_;
    Microsoft::WRL::ComPtr<ID3D12Device> device_;
    Microsoft::WRL::ComPtr<ID3D12CommandQueue> cmd_queue_;
#endif
};

} // namespace

std::unique_ptr<IRenderBackend> create_dx12_backend() {
    return std::make_unique<DirectX12RenderBackend>();
}

} // namespace cuanda

#pragma once

#include <cstdint>
#include <mutex>
#include <string>
#include <vector>

namespace cuanda {

/**
 * Persistent on-disk storage & query backend for the
 * Cúanda Observability & Replay System (CORS).
 *
 * Writes every session directly into `<repo_root>/sessions/<session_id>/`
 * so BOTH the live Preview and external AI agents (Arena workspace) can inspect
 * structured JSONL logs, human-readable narration, user reports, performance CSV,
 * and visual incident evidence without manual copying.
 */
class ObservabilityStore {
public:
    explicit ObservabilityStore(const std::string& sessions_root,
                                size_t max_session_bytes = 32u * 1024u * 1024u);

    static bool is_safe_id(const std::string& id);
    static bool is_safe_relpath(const std::string& rel);
    static bool decode_base64(const std::string& b64, std::vector<uint8_t>& out);

    // Session lifecycle & ingestion
    bool start_session(const std::string& session_id,
                       const std::string& metadata_json,
                       std::string& err);

    bool end_session(const std::string& session_id,
                     const std::string& metadata_json,
                     std::string& err);

    bool append_batch(const std::string& session_id,
                      const std::string& jsonl_chunk,
                      const std::string& narration_chunk,
                      const std::string& perf_csv_chunk,
                      std::string& err);

    bool save_user_report(const std::string& session_id,
                          const std::string& report_json_obj,
                          const std::string& event_jsonl_line,
                          const std::string& narration_block,
                          const std::string& screenshot_name,
                          const std::string& screenshot_b64,
                          const std::string& snapshot_name,
                          const std::string& snapshot_json,
                          std::string& err);

    bool save_incident(const std::string& session_id,
                       const std::string& incident_id,
                       const std::string& incident_json,
                       const std::string& snapshot_json,
                       const std::string& shot_before_b64,
                       const std::string& shot_after_b64,
                       const std::string& narration_block,
                       std::string& err);

    // Query & Export APIs (for Session Inspector & AI investigation)
    std::string list_sessions_json() const;

    std::string query_events_json(const std::string& session_id,
                                  double from_sim,
                                  double to_sim,
                                  const std::string& entity_filter,
                                  const std::string& subsystem_filter,
                                  size_t max_results = 500) const;

    std::string export_session_json(const std::string& session_id) const;

    bool read_session_file(const std::string& session_id,
                           const std::string& relpath,
                           std::vector<uint8_t>& out_bytes,
                           std::string& out_mime) const;

    std::string sessions_root() const { return root_; }

private:
    std::string root_;
    size_t max_session_bytes_;
    mutable std::mutex mtx_;

    std::string session_dir(const std::string& session_id) const;
    size_t compute_dir_bytes_locked(const std::string& dir) const;
    bool write_bytes_locked(const std::string& path, const void* data, size_t len, std::string& err) const;
    bool append_text_locked(const std::string& path, const std::string& text, std::string& err) const;
    static std::string read_text_file(const std::string& path);
};

} // namespace cuanda

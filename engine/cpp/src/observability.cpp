#include "cuanda/observability.hpp"

#include <algorithm>
#include <cctype>
#include <filesystem>
#include <fstream>
#include <sstream>

namespace fs = std::filesystem;

namespace cuanda {
namespace {

std::string json_esc(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 8);
    for (char c : s) {
        switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (static_cast<unsigned char>(c) < 0x20) out += ' ';
                else out.push_back(c);
                break;
        }
    }
    return out;
}

double extract_num(const std::string& line, const std::string& key, double fallback) {
    std::string pat = "\"" + key + "\"";
    size_t pos = line.find(pat);
    if (pos == std::string::npos) return fallback;
    pos = line.find(':', pos + pat.size());
    if (pos == std::string::npos) return fallback;
    ++pos;
    while (pos < line.size() && (line[pos] == ' ' || line[pos] == '\t')) ++pos;
    try { return std::stod(line.substr(pos)); }
    catch (...) { return fallback; }
}

std::string extract_str(const std::string& line, const std::string& key) {
    std::string pat = "\"" + key + "\"";
    size_t pos = line.find(pat);
    if (pos == std::string::npos) return "";
    pos = line.find(':', pos + pat.size());
    if (pos == std::string::npos) return "";
    pos = line.find('"', pos + 1);
    if (pos == std::string::npos) return "";
    size_t end = line.find('"', pos + 1);
    if (end == std::string::npos) return "";
    return line.substr(pos + 1, end - pos - 1);
}

std::string strip_data_url_prefix(const std::string& b64) {
    size_t comma = b64.find(',');
    if (comma != std::string::npos && b64.rfind("data:", 0) == 0) {
        return b64.substr(comma + 1);
    }
    return b64;
}

} // namespace

ObservabilityStore::ObservabilityStore(const std::string& sessions_root, size_t max_session_bytes)
    : root_(sessions_root), max_session_bytes_(max_session_bytes) {
    std::error_code ec;
    fs::create_directories(root_, ec);
}

bool ObservabilityStore::is_safe_id(const std::string& id) {
    if (id.empty() || id.size() > 80) return false;
    for (char c : id) {
        bool ok = std::isalnum(static_cast<unsigned char>(c)) || c == '_' || c == '-';
        if (!ok) return false;
    }
    return true;
}

bool ObservabilityStore::is_safe_relpath(const std::string& rel) {
    if (rel.empty() || rel.size() > 180) return false;
    if (rel[0] == '/' || rel[0] == '\\') return false;
    if (rel.find("..") != std::string::npos) return false;
    for (char c : rel) {
        bool ok = std::isalnum(static_cast<unsigned char>(c)) || c == '_' || c == '-' || c == '.' || c == '/';
        if (!ok) return false;
    }
    return true;
}

bool ObservabilityStore::decode_base64(const std::string& raw, std::vector<uint8_t>& out) {
    static const int8_t kDec[256] = {
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,62,-1,-1,-1,63,
        52,53,54,55,56,57,58,59,60,61,-1,-1,-1,-2,-1,-1,
        -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9,10,11,12,13,14,
        15,16,17,18,19,20,21,22,23,24,25,-1,-1,-1,-1,-1,
        -1,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,
        41,42,43,44,45,46,47,48,49,50,51,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1
    };
    std::string b64 = strip_data_url_prefix(raw);
    out.clear();
    out.reserve((b64.size() * 3) / 4);
    uint32_t val = 0;
    int valb = -8;
    for (unsigned char c : b64) {
        if (std::isspace(c)) continue;
        int8_t d = kDec[c];
        if (d == -2) break; // '=' padding
        if (d < 0) return false;
        val = (val << 6) + static_cast<uint32_t>(d);
        valb += 6;
        if (valb >= 0) {
            out.push_back(static_cast<uint8_t>((val >> valb) & 0xFFu));
            valb -= 8;
        }
    }
    return !out.empty();
}

std::string ObservabilityStore::session_dir(const std::string& session_id) const {
    return root_ + "/" + session_id;
}

size_t ObservabilityStore::compute_dir_bytes_locked(const std::string& dir) const {
    size_t total = 0;
    std::error_code ec;
    if (!fs::exists(dir, ec)) return 0;
    for (const auto& ent : fs::recursive_directory_iterator(dir, ec)) {
        if (ent.is_regular_file(ec)) total += static_cast<size_t>(ent.file_size(ec));
    }
    return total;
}

bool ObservabilityStore::write_bytes_locked(const std::string& path, const void* data, size_t len, std::string& err) const {
    std::error_code ec;
    fs::create_directories(fs::path(path).parent_path(), ec);
    if (ec) { err = "mkdir_failed: " + ec.message(); return false; }
    std::ofstream f(path, std::ios::binary | std::ios::trunc);
    if (!f) { err = "open_write_failed: " + path; return false; }
    if (len > 0) f.write(reinterpret_cast<const char*>(data), static_cast<std::streamsize>(len));
    if (!f.good()) { err = "write_failed: " + path; return false; }
    return true;
}

bool ObservabilityStore::append_text_locked(const std::string& path, const std::string& text, std::string& err) const {
    if (text.empty()) return true;
    std::error_code ec;
    fs::create_directories(fs::path(path).parent_path(), ec);
    std::ofstream f(path, std::ios::binary | std::ios::app);
    if (!f) { err = "open_append_failed: " + path; return false; }
    f.write(text.data(), static_cast<std::streamsize>(text.size()));
    if (!f.good()) { err = "append_failed: " + path; return false; }
    return true;
}

std::string ObservabilityStore::read_text_file(const std::string& path) {
    std::ifstream f(path, std::ios::binary);
    if (!f) return "";
    std::ostringstream ss;
    ss << f.rdbuf();
    return ss.str();
}

bool ObservabilityStore::start_session(const std::string& session_id,
                                       const std::string& metadata_json,
                                       std::string& err) {
    if (!is_safe_id(session_id)) { err = "invalid_session_id"; return false; }
    std::lock_guard<std::mutex> lock(mtx_);
    std::string dir = session_dir(session_id);
    std::error_code ec;
    fs::create_directories(dir + "/incidents", ec);
    fs::create_directories(dir + "/evidence", ec);
    if (ec) { err = "create_session_dir_failed: " + ec.message(); return false; }

    if (!write_bytes_locked(dir + "/session_metadata.json", metadata_json.data(), metadata_json.size(), err)) return false;

    // Initialize core session files only if they do not exist yet
    if (!fs::exists(dir + "/events.jsonl", ec)) {
        if (!write_bytes_locked(dir + "/events.jsonl", "", 0, err)) return false;
    }
    if (!fs::exists(dir + "/narration.log", ec)) {
        std::string header = "SESSION: " + session_id + "\n============================================================\n";
        if (!write_bytes_locked(dir + "/narration.log", header.data(), header.size(), err)) return false;
    }
    if (!fs::exists(dir + "/user_reports.json", ec)) {
        std::string empty_arr = "[]\n";
        if (!write_bytes_locked(dir + "/user_reports.json", empty_arr.data(), empty_arr.size(), err)) return false;
    }
    if (!fs::exists(dir + "/performance.csv", ec)) {
        std::string csv_hdr = "real_s,sim_s,game_day,game_time,fps,frame_ms,p95_ms,p99_ms,cpu_ms,collect_ms,serialize_ms,capture_ms,events_per_s,bytes_per_min,mem_mb\n";
        if (!write_bytes_locked(dir + "/performance.csv", csv_hdr.data(), csv_hdr.size(), err)) return false;
    }
    return true;
}

bool ObservabilityStore::end_session(const std::string& session_id,
                                     const std::string& metadata_json,
                                     std::string& err) {
    if (!is_safe_id(session_id)) { err = "invalid_session_id"; return false; }
    std::lock_guard<std::mutex> lock(mtx_);
    std::string dir = session_dir(session_id);
    return write_bytes_locked(dir + "/session_metadata.json", metadata_json.data(), metadata_json.size(), err);
}

bool ObservabilityStore::append_batch(const std::string& session_id,
                                      const std::string& jsonl_chunk,
                                      const std::string& narration_chunk,
                                      const std::string& perf_csv_chunk,
                                      std::string& err) {
    if (!is_safe_id(session_id)) { err = "invalid_session_id"; return false; }
    std::lock_guard<std::mutex> lock(mtx_);
    std::string dir = session_dir(session_id);
    size_t cur_bytes = compute_dir_bytes_locked(dir);
    size_t add_bytes = jsonl_chunk.size() + narration_chunk.size() + perf_csv_chunk.size();
    if (cur_bytes + add_bytes > max_session_bytes_) {
        err = "session_storage_quota_exceeded";
        return false;
    }
    if (!append_text_locked(dir + "/events.jsonl", jsonl_chunk, err)) return false;
    if (!append_text_locked(dir + "/narration.log", narration_chunk, err)) return false;
    if (!append_text_locked(dir + "/performance.csv", perf_csv_chunk, err)) return false;
    return true;
}

bool ObservabilityStore::save_user_report(const std::string& session_id,
                                          const std::string& report_json_obj,
                                          const std::string& event_jsonl_line,
                                          const std::string& narration_block,
                                          const std::string& screenshot_name,
                                          const std::string& screenshot_b64,
                                          const std::string& snapshot_name,
                                          const std::string& snapshot_json,
                                          std::string& err) {
    if (!is_safe_id(session_id)) { err = "invalid_session_id"; return false; }
    std::lock_guard<std::mutex> lock(mtx_);
    std::string dir = session_dir(session_id);
    if (compute_dir_bytes_locked(dir) > max_session_bytes_) {
        err = "session_storage_quota_exceeded";
        return false;
    }

    // Append report object into user_reports.json array safely
    std::string rep_path = dir + "/user_reports.json";
    std::string existing = read_text_file(rep_path);
    // Trim trailing whitespace
    while (!existing.empty() && std::isspace(static_cast<unsigned char>(existing.back()))) existing.pop_back();
    std::string updated;
    if (existing.size() >= 2 && existing.front() == '[' && existing.back() == ']') {
        std::string inner = existing.substr(1, existing.size() - 2);
        while (!inner.empty() && std::isspace(static_cast<unsigned char>(inner.back()))) inner.pop_back();
        if (inner.empty()) updated = "[\n" + report_json_obj + "\n]\n";
        else updated = "[" + inner + ",\n" + report_json_obj + "\n]\n";
    } else {
        updated = "[\n" + report_json_obj + "\n]\n";
    }
    if (!write_bytes_locked(rep_path, updated.data(), updated.size(), err)) return false;

    if (!event_jsonl_line.empty()) {
        std::string line = event_jsonl_line;
        if (line.back() != '\n') line.push_back('\n');
        if (!append_text_locked(dir + "/events.jsonl", line, err)) return false;
    }
    if (!narration_block.empty()) {
        if (!append_text_locked(dir + "/narration.log", narration_block, err)) return false;
    }
    if (!screenshot_name.empty() && !screenshot_b64.empty() && is_safe_relpath(screenshot_name)) {
        std::vector<uint8_t> img;
        if (decode_base64(screenshot_b64, img)) {
            if (!write_bytes_locked(dir + "/evidence/" + screenshot_name, img.data(), img.size(), err)) return false;
        }
    }
    if (!snapshot_name.empty() && !snapshot_json.empty() && is_safe_relpath(snapshot_name)) {
        if (!write_bytes_locked(dir + "/evidence/" + snapshot_name, snapshot_json.data(), snapshot_json.size(), err)) return false;
    }
    return true;
}

bool ObservabilityStore::save_incident(const std::string& session_id,
                                       const std::string& incident_id,
                                       const std::string& incident_json,
                                       const std::string& snapshot_json,
                                       const std::string& shot_before_b64,
                                       const std::string& shot_after_b64,
                                       const std::string& narration_block,
                                       std::string& err) {
    if (!is_safe_id(session_id) || !is_safe_id(incident_id)) { err = "invalid_id"; return false; }
    std::lock_guard<std::mutex> lock(mtx_);
    std::string dir = session_dir(session_id);
    if (compute_dir_bytes_locked(dir) > max_session_bytes_) {
        err = "session_storage_quota_exceeded";
        return false;
    }
    std::string inc_dir = dir + "/incidents/" + incident_id;
    std::string ev_dir = inc_dir + "/evidence";

    if (!write_bytes_locked(inc_dir + "/incident.json", incident_json.data(), incident_json.size(), err)) return false;
    if (!snapshot_json.empty()) {
        if (!write_bytes_locked(ev_dir + "/state_snapshot.json", snapshot_json.data(), snapshot_json.size(), err)) return false;
    }
    if (!shot_before_b64.empty()) {
        std::vector<uint8_t> img;
        if (decode_base64(shot_before_b64, img)) {
            if (!write_bytes_locked(ev_dir + "/screenshot_before.png", img.data(), img.size(), err)) return false;
        }
    }
    if (!shot_after_b64.empty()) {
        std::vector<uint8_t> img;
        if (decode_base64(shot_after_b64, img)) {
            if (!write_bytes_locked(ev_dir + "/screenshot_after.png", img.data(), img.size(), err)) return false;
        }
    }
    if (!narration_block.empty()) {
        if (!append_text_locked(dir + "/narration.log", narration_block, err)) return false;
    }
    return true;
}

std::string ObservabilityStore::list_sessions_json() const {
    std::lock_guard<std::mutex> lock(mtx_);
    std::error_code ec;
    std::vector<std::string> ids;
    if (fs::exists(root_, ec)) {
        for (const auto& ent : fs::directory_iterator(root_, ec)) {
            if (!ent.is_directory(ec)) continue;
            std::string name = ent.path().filename().string();
            if (is_safe_id(name)) ids.push_back(name);
        }
    }
    std::sort(ids.begin(), ids.end(), std::greater<std::string>());

    std::ostringstream ss;
    ss << "{\"ok\":true,\"sessions_root\":\"" << json_esc(root_) << "\",\"sessions\":[";
    for (size_t i = 0; i < ids.size(); ++i) {
        if (i) ss << ",";
        std::string dir = session_dir(ids[i]);
        std::string meta = read_text_file(dir + "/session_metadata.json");
        size_t bytes = compute_dir_bytes_locked(dir);
        size_t inc_count = 0;
        if (fs::exists(dir + "/incidents", ec)) {
            for (const auto& ie : fs::directory_iterator(dir + "/incidents", ec)) {
                if (ie.is_directory(ec)) ++inc_count;
            }
        }
        ss << "{\"session_id\":\"" << json_esc(ids[i]) << "\""
           << ",\"bytes\":" << bytes
           << ",\"incident_count\":" << inc_count
           << ",\"metadata\":" << (meta.empty() ? "null" : meta)
           << "}";
    }
    ss << "]}";
    return ss.str();
}

std::string ObservabilityStore::query_events_json(const std::string& session_id,
                                                  double from_sim,
                                                  double to_sim,
                                                  const std::string& entity_filter,
                                                  const std::string& subsystem_filter,
                                                  size_t max_results) const {
    if (!is_safe_id(session_id)) return "{\"ok\":false,\"code\":\"INVALID_SESSION_ID\"}";
    std::lock_guard<std::mutex> lock(mtx_);
    std::ifstream f(session_dir(session_id) + "/events.jsonl", std::ios::binary);
    if (!f) return "{\"ok\":false,\"code\":\"SESSION_NOT_FOUND\"}";

    std::ostringstream ss;
    ss << "{\"ok\":true,\"session_id\":\"" << json_esc(session_id) << "\",\"events\":[";
    std::string line;
    size_t count = 0;
    size_t total_scanned = 0;
    while (std::getline(f, line)) {
        if (line.empty()) continue;
        ++total_scanned;
        double ts = extract_num(line, "timestamp_simulation", -1.0);
        if (from_sim >= 0.0 && ts >= 0.0 && ts < from_sim) continue;
        if (to_sim >= 0.0 && ts >= 0.0 && ts > to_sim) continue;
        if (!entity_filter.empty()) {
            std::string ent = extract_str(line, "entity_id");
            if (ent != entity_filter && line.find("\"" + entity_filter + "\"") == std::string::npos) continue;
        }
        if (!subsystem_filter.empty()) {
            std::string sub = extract_str(line, "subsystem");
            if (sub != subsystem_filter) continue;
        }
        if (count > 0) ss << ",";
        ss << line;
        if (++count >= max_results) break;
    }
    ss << "],\"matched\":" << count << ",\"scanned\":" << total_scanned << "}";
    return ss.str();
}

std::string ObservabilityStore::export_session_json(const std::string& session_id) const {
    if (!is_safe_id(session_id)) return "{\"ok\":false,\"code\":\"INVALID_SESSION_ID\"}";
    std::lock_guard<std::mutex> lock(mtx_);
    std::string dir = session_dir(session_id);
    std::error_code ec;
    if (!fs::exists(dir, ec)) return "{\"ok\":false,\"code\":\"SESSION_NOT_FOUND\"}";

    std::string meta = read_text_file(dir + "/session_metadata.json");
    std::string reports = read_text_file(dir + "/user_reports.json");
    std::string narration = read_text_file(dir + "/narration.log");

    std::ostringstream ev_ss;
    ev_ss << "[";
    std::ifstream ef(dir + "/events.jsonl", std::ios::binary);
    std::string line;
    size_t ev_count = 0;
    while (std::getline(ef, line)) {
        if (line.empty()) continue;
        if (ev_count++) ev_ss << ",";
        ev_ss << line;
    }
    ev_ss << "]";

    std::ostringstream inc_ss;
    inc_ss << "[";
    size_t inc_count = 0;
    if (fs::exists(dir + "/incidents", ec)) {
        std::vector<std::string> inc_ids;
        for (const auto& ie : fs::directory_iterator(dir + "/incidents", ec)) {
            if (ie.is_directory(ec)) inc_ids.push_back(ie.path().filename().string());
        }
        std::sort(inc_ids.begin(), inc_ids.end());
        for (const auto& iid : inc_ids) {
            std::string ij = read_text_file(dir + "/incidents/" + iid + "/incident.json");
            if (ij.empty()) continue;
            if (inc_count++) inc_ss << ",";
            inc_ss << ij;
        }
    }
    inc_ss << "]";

    std::ostringstream ss;
    ss << "{\"ok\":true,\"session_id\":\"" << json_esc(session_id) << "\""
       << ",\"workspace_path\":\"" << json_esc(dir) << "\""
       << ",\"metadata\":" << (meta.empty() ? "null" : meta)
       << ",\"event_count\":" << ev_count
       << ",\"events\":" << ev_ss.str()
       << ",\"user_reports\":" << (reports.empty() ? "[]" : reports)
       << ",\"incidents\":" << inc_ss.str()
       << ",\"narration\":\"" << json_esc(narration) << "\""
       << "}";
    return ss.str();
}

bool ObservabilityStore::read_session_file(const std::string& session_id,
                                           const std::string& relpath,
                                           std::vector<uint8_t>& out_bytes,
                                           std::string& out_mime) const {
    if (!is_safe_id(session_id) || !is_safe_relpath(relpath)) return false;
    std::lock_guard<std::mutex> lock(mtx_);
    std::string full = session_dir(session_id) + "/" + relpath;
    std::ifstream f(full, std::ios::binary | std::ios::ate);
    if (!f) return false;
    std::streamsize sz = f.tellg();
    if (sz < 0) return false;
    out_bytes.resize(static_cast<size_t>(sz));
    f.seekg(0, std::ios::beg);
    if (sz > 0 && !f.read(reinterpret_cast<char*>(out_bytes.data()), sz).good()) return false;

    if (relpath.size() >= 4 && relpath.substr(relpath.size() - 4) == ".png") out_mime = "image/png";
    else if (relpath.size() >= 4 && relpath.substr(relpath.size() - 4) == ".jpg") out_mime = "image/jpeg";
    else if (relpath.size() >= 5 && relpath.substr(relpath.size() - 5) == ".json") out_mime = "application/json";
    else if (relpath.size() >= 6 && relpath.substr(relpath.size() - 6) == ".jsonl") out_mime = "application/x-ndjson";
    else if (relpath.size() >= 4 && relpath.substr(relpath.size() - 4) == ".csv") out_mime = "text/csv; charset=utf-8";
    else out_mime = "text/plain; charset=utf-8";
    return true;
}

} // namespace cuanda

#include "cuanda/glb_loader.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstring>
#include <fstream>
#include <limits>
#include <map>

namespace cuanda {
namespace {

struct JsonVal {
    enum class Type { Null, Bool, Number, String, Array, Object } type = Type::Null;
    double num = 0.0;
    std::string str;
    std::vector<JsonVal> arr;
    std::map<std::string, JsonVal> obj;

    const JsonVal* get(const std::string& key) const {
        if (type != Type::Object) return nullptr;
        auto it = obj.find(key);
        return (it != obj.end()) ? &it->second : nullptr;
    }
    int as_int(int def = 0) const {
        return type == Type::Number ? static_cast<int>(num) : def;
    }
    float as_float(float def = 0.0f) const {
        return type == Type::Number ? static_cast<float>(num) : def;
    }
    bool as_bool(bool def = false) const {
        return type == Type::Bool ? (num != 0.0) : def;
    }
};

class JsonParser {
public:
    explicit JsonParser(const std::string& s) : s_(s) {}

    bool parse(JsonVal& out) {
        skip_ws();
        return parse_val(out);
    }

private:
    const std::string& s_;
    size_t pos_ = 0;

    void skip_ws() {
        while (pos_ < s_.size() && std::isspace(static_cast<unsigned char>(s_[pos_]))) ++pos_;
    }

    bool parse_val(JsonVal& out) {
        skip_ws();
        if (pos_ >= s_.size()) return false;
        char c = s_[pos_];
        if (c == '{') return parse_obj(out);
        if (c == '[') return parse_arr(out);
        if (c == '"') { out.type = JsonVal::Type::String; return parse_str(out.str); }
        if (s_.compare(pos_, 4, "true") == 0) { pos_ += 4; out.type = JsonVal::Type::Bool; out.num = 1.0; return true; }
        if (s_.compare(pos_, 5, "false") == 0) { pos_ += 5; out.type = JsonVal::Type::Bool; out.num = 0.0; return true; }
        if (s_.compare(pos_, 4, "null") == 0) { pos_ += 4; out.type = JsonVal::Type::Null; return true; }
        if (c == '-' || std::isdigit(static_cast<unsigned char>(c))) return parse_num(out);
        return false;
    }

    bool parse_str(std::string& out) {
        if (pos_ >= s_.size() || s_[pos_] != '"') return false;
        ++pos_;
        out.clear();
        while (pos_ < s_.size()) {
            char c = s_[pos_++];
            if (c == '"') return true;
            if (c == '\\' && pos_ < s_.size()) {
                char esc = s_[pos_++];
                switch (esc) {
                    case 'n': out.push_back('\n'); break;
                    case 'r': out.push_back('\r'); break;
                    case 't': out.push_back('\t'); break;
                    default: out.push_back(esc); break;
                }
            } else {
                out.push_back(c);
            }
        }
        return false;
    }

    bool parse_num(JsonVal& out) {
        size_t start = pos_;
        if (s_[pos_] == '-') ++pos_;
        while (pos_ < s_.size() && (std::isdigit(static_cast<unsigned char>(s_[pos_])) ||
               s_[pos_] == '.' || s_[pos_] == 'e' || s_[pos_] == 'E' ||
               s_[pos_] == '+' || s_[pos_] == '-')) {
            ++pos_;
        }
        try {
            out.type = JsonVal::Type::Number;
            out.num = std::stod(s_.substr(start, pos_ - start));
            return true;
        } catch (...) {
            return false;
        }
    }

    bool parse_arr(JsonVal& out) {
        ++pos_;
        out.type = JsonVal::Type::Array;
        skip_ws();
        if (pos_ < s_.size() && s_[pos_] == ']') { ++pos_; return true; }
        while (pos_ < s_.size()) {
            JsonVal v;
            if (!parse_val(v)) return false;
            out.arr.push_back(std::move(v));
            skip_ws();
            if (pos_ < s_.size() && s_[pos_] == ',') { ++pos_; continue; }
            if (pos_ < s_.size() && s_[pos_] == ']') { ++pos_; return true; }
            return false;
        }
        return false;
    }

    bool parse_obj(JsonVal& out) {
        ++pos_;
        out.type = JsonVal::Type::Object;
        skip_ws();
        if (pos_ < s_.size() && s_[pos_] == '}') { ++pos_; return true; }
        while (pos_ < s_.size()) {
            skip_ws();
            std::string key;
            if (!parse_str(key)) return false;
            skip_ws();
            if (pos_ >= s_.size() || s_[pos_] != ':') return false;
            ++pos_;
            JsonVal val;
            if (!parse_val(val)) return false;
            out.obj[std::move(key)] = std::move(val);
            skip_ws();
            if (pos_ < s_.size() && s_[pos_] == ',') { ++pos_; continue; }
            if (pos_ < s_.size() && s_[pos_] == '}') { ++pos_; return true; }
            return false;
        }
        return false;
    }
};

uint32_t read_u32_le(const uint8_t* p) {
    return static_cast<uint32_t>(p[0]) |
           (static_cast<uint32_t>(p[1]) << 8) |
           (static_cast<uint32_t>(p[2]) << 16) |
           (static_cast<uint32_t>(p[3]) << 24);
}

struct AccessorSlice {
    const uint8_t* data = nullptr;
    size_t count = 0;
    size_t stride = 0;
    int component_type = 0;
};

bool resolve_accessor(
    const JsonVal& root,
    int acc_idx,
    const std::vector<uint8_t>& bin,
    size_t elem_size,
    AccessorSlice& out
) {
    const JsonVal* accessors = root.get("accessors");
    const JsonVal* views = root.get("bufferViews");
    if (!accessors || !views || acc_idx < 0 || static_cast<size_t>(acc_idx) >= accessors->arr.size()) {
        return false;
    }
    const JsonVal& acc = accessors->arr[static_cast<size_t>(acc_idx)];
    int bv_idx = acc.get("bufferView") ? acc.get("bufferView")->as_int(-1) : -1;
    if (bv_idx < 0 || static_cast<size_t>(bv_idx) >= views->arr.size()) return false;
    const JsonVal& bv = views->arr[static_cast<size_t>(bv_idx)];

    size_t bv_off = static_cast<size_t>(bv.get("byteOffset") ? bv.get("byteOffset")->as_int(0) : 0);
    size_t acc_off = static_cast<size_t>(acc.get("byteOffset") ? acc.get("byteOffset")->as_int(0) : 0);
    size_t count = static_cast<size_t>(acc.get("count") ? acc.get("count")->as_int(0) : 0);
    size_t stride = static_cast<size_t>(bv.get("byteStride") ? bv.get("byteStride")->as_int(0) : 0);
    if (stride == 0) stride = elem_size;
    if (count == 0) return false;

    size_t start = bv_off + acc_off;
    size_t end = start + (count - 1) * stride + elem_size;
    if (end > bin.size()) return false;

    out.data = bin.data() + start;
    out.count = count;
    out.stride = stride;
    out.component_type = acc.get("componentType") ? acc.get("componentType")->as_int(0) : 0;
    return true;
}

bool extract_texture_bytes(
    const JsonVal& root,
    int tex_idx,
    const std::vector<uint8_t>& bin,
    const std::string& glb_path,
    std::vector<uint8_t>& out_bytes,
    std::string& out_mime
) {
    const JsonVal* textures = root.get("textures");
    const JsonVal* images = root.get("images");
    const JsonVal* views = root.get("bufferViews");
    if (!textures || !images || tex_idx < 0 || static_cast<size_t>(tex_idx) >= textures->arr.size()) {
        return false;
    }
    const JsonVal& tex = textures->arr[static_cast<size_t>(tex_idx)];
    int img_idx = tex.get("source") ? tex.get("source")->as_int(-1) : -1;
    if (img_idx < 0 || static_cast<size_t>(img_idx) >= images->arr.size()) return false;
    const JsonVal& img = images->arr[static_cast<size_t>(img_idx)];

    out_mime = img.get("mimeType") ? img.get("mimeType")->str : "image/png";

    // Case 1: Embedded binary image inside GLB bufferView
    if (const JsonVal* bv_v = img.get("bufferView"); bv_v && views) {
        int bv_idx = bv_v->as_int(-1);
        if (bv_idx < 0 || static_cast<size_t>(bv_idx) >= views->arr.size()) return false;
        const JsonVal& bv = views->arr[static_cast<size_t>(bv_idx)];
        size_t off = static_cast<size_t>(bv.get("byteOffset") ? bv.get("byteOffset")->as_int(0) : 0);
        size_t len = static_cast<size_t>(bv.get("byteLength") ? bv.get("byteLength")->as_int(0) : 0);
        if (len == 0 || off + len > bin.size()) return false;
        out_bytes.assign(bin.begin() + static_cast<std::ptrdiff_t>(off),
                         bin.begin() + static_cast<std::ptrdiff_t>(off + len));
        return true;
    }

    // Case 2: External relative image URI
    if (const JsonVal* uri_v = img.get("uri"); uri_v && !uri_v->str.empty()) {
        if (uri_v->str.rfind("data:", 0) == 0) return false;
        std::string dir;
        size_t slash = glb_path.find_last_of("/\\");
        if (slash != std::string::npos) dir = glb_path.substr(0, slash + 1);
        std::ifstream tf(dir + uri_v->str, std::ios::binary | std::ios::ate);
        if (!tf) return false;
        std::streamsize sz = tf.tellg();
        if (sz <= 0) return false;
        tf.seekg(0, std::ios::beg);
        out_bytes.resize(static_cast<size_t>(sz));
        tf.read(reinterpret_cast<char*>(out_bytes.data()), sz);
        if (uri_v->str.size() >= 4 && uri_v->str.substr(uri_v->str.size() - 4) == ".jpg") {
            out_mime = "image/jpeg";
        }
        return true;
    }
    return false;
}

} // namespace

bool GlbLoader::load(const std::string& path, MeshData& out_mesh, std::string& out_error) {
    out_mesh = MeshData{};
    std::ifstream file(path, std::ios::binary | std::ios::ate);
    if (!file) {
        out_error = "Não foi possível abrir o ficheiro GLB: " + path;
        return false;
    }
    std::streamsize file_size = file.tellg();
    if (file_size < 20) {
        out_error = "Ficheiro GLB demasiado pequeno.";
        return false;
    }
    file.seekg(0, std::ios::beg);
    std::vector<uint8_t> raw(static_cast<size_t>(file_size));
    if (!file.read(reinterpret_cast<char*>(raw.data()), file_size)) {
        out_error = "Erro de leitura do ficheiro GLB.";
        return false;
    }

    uint32_t magic = read_u32_le(raw.data());
    uint32_t version = read_u32_le(raw.data() + 4);
    if (magic != 0x46546C67u || version != 2u) {
        out_error = "Cabeçalho GLB inválido (esperado glTF 2.0).";
        return false;
    }

    std::string json_str;
    std::vector<uint8_t> bin_chunk;
    size_t offset = 12;
    while (offset + 8 <= raw.size()) {
        uint32_t chunk_len = read_u32_le(raw.data() + offset);
        uint32_t chunk_type = read_u32_le(raw.data() + offset + 4);
        offset += 8;
        if (offset + chunk_len > raw.size()) break;
        if (chunk_type == 0x4E4F534Au) { // JSON
            json_str.assign(reinterpret_cast<const char*>(raw.data() + offset), chunk_len);
        } else if (chunk_type == 0x004E4942u) { // BIN
            bin_chunk.assign(raw.begin() + static_cast<std::ptrdiff_t>(offset),
                             raw.begin() + static_cast<std::ptrdiff_t>(offset + chunk_len));
        }
        offset += chunk_len;
    }

    if (json_str.empty() || bin_chunk.empty()) {
        out_error = "Chunks JSON ou BIN ausentes no GLB.";
        return false;
    }

    JsonVal root;
    JsonParser parser(json_str);
    if (!parser.parse(root)) {
        out_error = "Falha ao interpretar JSON interno do GLB.";
        return false;
    }

    const JsonVal* meshes = root.get("meshes");
    if (!meshes || meshes->arr.empty()) {
        out_error = "GLB não contém nenhuma malha (meshes).";
        return false;
    }
    const JsonVal& mesh0 = meshes->arr[0];
    if (const JsonVal* n = mesh0.get("name")) out_mesh.name = n->str;
    if (out_mesh.name.empty()) out_mesh.name = path;

    const JsonVal* prims = mesh0.get("primitives");
    if (!prims || prims->arr.empty()) {
        out_error = "Malha GLB sem primitivas.";
        return false;
    }
    const JsonVal& prim0 = prims->arr[0];
    const JsonVal* attrs = prim0.get("attributes");
    if (!attrs || !attrs->get("POSITION")) {
        out_error = "Primitiva GLB sem atributo POSITION.";
        return false;
    }

    AccessorSlice pos_slice{};
    if (!resolve_accessor(root, attrs->get("POSITION")->as_int(-1), bin_chunk, 12, pos_slice) ||
        pos_slice.component_type != 5126) {
        out_error = "Accessor POSITION inválido ou tipo não FLOAT.";
        return false;
    }

    AccessorSlice norm_slice{};
    bool has_normals = attrs->get("NORMAL") &&
        resolve_accessor(root, attrs->get("NORMAL")->as_int(-1), bin_chunk, 12, norm_slice) &&
        norm_slice.component_type == 5126 && norm_slice.count == pos_slice.count;

    AccessorSlice uv_slice{};
    bool has_uvs = attrs->get("TEXCOORD_0") &&
        resolve_accessor(root, attrs->get("TEXCOORD_0")->as_int(-1), bin_chunk, 8, uv_slice) &&
        uv_slice.component_type == 5126 && uv_slice.count == pos_slice.count;

    out_mesh.vertices.resize(pos_slice.count);
    Vec3 bmin{ std::numeric_limits<float>::max(),  std::numeric_limits<float>::max(),  std::numeric_limits<float>::max()};
    Vec3 bmax{-std::numeric_limits<float>::max(), -std::numeric_limits<float>::max(), -std::numeric_limits<float>::max()};

    for (size_t i = 0; i < pos_slice.count; ++i) {
        float p[3];
        std::memcpy(p, pos_slice.data + i * pos_slice.stride, 12);
        out_mesh.vertices[i].position = {p[0], p[1], p[2]};
        bmin.x = std::min(bmin.x, p[0]); bmin.y = std::min(bmin.y, p[1]); bmin.z = std::min(bmin.z, p[2]);
        bmax.x = std::max(bmax.x, p[0]); bmax.y = std::max(bmax.y, p[1]); bmax.z = std::max(bmax.z, p[2]);

        if (has_normals) {
            float n[3];
            std::memcpy(n, norm_slice.data + i * norm_slice.stride, 12);
            out_mesh.vertices[i].normal = Vec3{n[0], n[1], n[2]}.normalized();
        } else {
            out_mesh.vertices[i].normal = {0.0f, 1.0f, 0.0f};
        }
        if (has_uvs) {
            float t[2];
            std::memcpy(t, uv_slice.data + i * uv_slice.stride, 8);
            out_mesh.vertices[i].uv = {t[0], t[1]};
        }
    }
    out_mesh.bounds = {bmin, bmax};

    if (const JsonVal* idx_v = prim0.get("indices")) {
        int acc_idx = idx_v->as_int(-1);
        const JsonVal* accessors = root.get("accessors");
        int ctype = accessors->arr[static_cast<size_t>(acc_idx)].get("componentType")->as_int(0);
        size_t elem_bytes = (ctype == 5121) ? 1 : (ctype == 5123) ? 2 : (ctype == 5125) ? 4 : 0;
        AccessorSlice idx_slice{};
        if (elem_bytes == 0 || !resolve_accessor(root, acc_idx, bin_chunk, elem_bytes, idx_slice)) {
            out_error = "Accessor de índices inválido.";
            return false;
        }
        out_mesh.indices.resize(idx_slice.count);
        for (size_t i = 0; i < idx_slice.count; ++i) {
            const uint8_t* ptr = idx_slice.data + i * idx_slice.stride;
            uint32_t val = 0;
            if (ctype == 5121) val = ptr[0];
            else if (ctype == 5123) val = static_cast<uint32_t>(ptr[0]) | (static_cast<uint32_t>(ptr[1]) << 8);
            else if (ctype == 5125) val = read_u32_le(ptr);
            if (val >= out_mesh.vertices.size()) {
                out_error = "Índice fora dos limites dos vértices.";
                return false;
            }
            out_mesh.indices[i] = val;
        }
    } else {
        out_mesh.indices.resize(out_mesh.vertices.size());
        for (size_t i = 0; i < out_mesh.vertices.size(); ++i) {
            out_mesh.indices[i] = static_cast<uint32_t>(i);
        }
    }

    if (!has_normals) {
        for (size_t i = 0; i + 2 < out_mesh.indices.size(); i += 3) {
            auto& v0 = out_mesh.vertices[out_mesh.indices[i]];
            auto& v1 = out_mesh.vertices[out_mesh.indices[i + 1]];
            auto& v2 = out_mesh.vertices[out_mesh.indices[i + 2]];
            Vec3 n = cross(v1.position - v0.position, v2.position - v0.position).normalized();
            v0.normal = n; v1.normal = n; v2.normal = n;
        }
    }

    // Full PBR Material & Embedded/External Texture Parsing (resolves BUG-004!)
    const JsonVal* mats = root.get("materials");
    int mat_idx = prim0.get("material") ? prim0.get("material")->as_int(0) : 0;
    if (mats && !mats->arr.empty() && mat_idx >= 0 && static_cast<size_t>(mat_idx) < mats->arr.size()) {
        const JsonVal& mat = mats->arr[static_cast<size_t>(mat_idx)];
        auto& pm = out_mesh.material;
        if (const JsonVal* mn = mat.get("name")) pm.name = mn->str;
        pm.double_sided = mat.get("doubleSided") ? mat.get("doubleSided")->as_bool(false) : false;
        if (const JsonVal* am = mat.get("alphaMode"); am && am->str == "MASK") {
            pm.alpha_mask = true;
            pm.alpha_cutoff = mat.get("alphaCutoff") ? mat.get("alphaCutoff")->as_float(0.5f) : 0.5f;
        }
        if (const JsonVal* pbr = mat.get("pbrMetallicRoughness")) {
            if (const JsonVal* bcf = pbr->get("baseColorFactor"); bcf && bcf->arr.size() >= 3) {
                pm.base_color = {bcf->arr[0].as_float(1.0f), bcf->arr[1].as_float(1.0f), bcf->arr[2].as_float(1.0f)};
                out_mesh.base_color = pm.base_color;
            }
            if (const JsonVal* mf = pbr->get("metallicFactor")) pm.metallic = mf->as_float(0.0f);
            if (const JsonVal* rf = pbr->get("roughnessFactor")) pm.roughness = rf->as_float(0.85f);
            if (const JsonVal* bct = pbr->get("baseColorTexture"); bct && bct->get("index")) {
                extract_texture_bytes(root, bct->get("index")->as_int(-1), bin_chunk, path,
                                      pm.base_color_tex, pm.base_color_mime);
            }
        }
        if (const JsonVal* et = mat.get("emissiveTexture"); et && et->get("index")) {
            extract_texture_bytes(root, et->get("index")->as_int(-1), bin_chunk, path,
                                  pm.emissive_tex, pm.emissive_mime);
        }
    }

    out_mesh.valid = true;
    return true;
}

} // namespace cuanda

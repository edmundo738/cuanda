#include "cuanda/glb_loader.hpp"

#include <cctype>
#include <cstring>
#include <fstream>
#include <limits>
#include <map>
#include <memory>
#include <sstream>

namespace cuanda {
namespace {

// Minimal self-contained JSON value & parser for glTF 2.0 metadata
struct JsonVal {
    enum class Type { Null, Bool, Number, String, Array, Object } type = Type::Null;
    double number = 0.0;
    std::string str;
    std::vector<JsonVal> arr;
    std::map<std::string, JsonVal> obj;

    const JsonVal* get(const std::string& key) const {
        if (type != Type::Object) return nullptr;
        auto it = obj.find(key);
        return (it != obj.end()) ? &it->second : nullptr;
    }

    int as_int(int def = -1) const {
        return (type == Type::Number) ? static_cast<int>(number) : def;
    }

    float as_float(float def = 0.0f) const {
        return (type == Type::Number) ? static_cast<float>(number) : def;
    }
};

class JsonParser {
public:
    explicit JsonParser(const std::string& s) : s_(s) {}

    bool parse(JsonVal& out) {
        skip_ws();
        return parse_value(out);
    }

private:
    const std::string& s_;
    size_t pos_ = 0;

    void skip_ws() {
        while (pos_ < s_.size() && std::isspace(static_cast<unsigned char>(s_[pos_]))) {
            ++pos_;
        }
    }

    bool parse_value(JsonVal& out) {
        skip_ws();
        if (pos_ >= s_.size()) return false;
        char c = s_[pos_];
        if (c == '{') return parse_object(out);
        if (c == '[') return parse_array(out);
        if (c == '"') {
            out.type = JsonVal::Type::String;
            return parse_string(out.str);
        }
        if (c == 't' && s_.compare(pos_, 4, "true") == 0) {
            pos_ += 4;
            out.type = JsonVal::Type::Bool;
            out.number = 1.0;
            return true;
        }
        if (c == 'f' && s_.compare(pos_, 5, "false") == 0) {
            pos_ += 5;
            out.type = JsonVal::Type::Bool;
            out.number = 0.0;
            return true;
        }
        if (c == 'n' && s_.compare(pos_, 4, "null") == 0) {
            pos_ += 4;
            out.type = JsonVal::Type::Null;
            return true;
        }
        if (c == '-' || std::isdigit(static_cast<unsigned char>(c))) {
            return parse_number(out);
        }
        return false;
    }

    bool parse_string(std::string& out) {
        if (pos_ >= s_.size() || s_[pos_] != '"') return false;
        ++pos_;
        out.clear();
        while (pos_ < s_.size()) {
            char c = s_[pos_++];
            if (c == '"') return true;
            if (c == '\\' && pos_ < s_.size()) {
                char e = s_[pos_++];
                switch (e) {
                    case '"': case '\\': case '/': out.push_back(e); break;
                    case 'n': out.push_back('\n'); break;
                    case 'r': out.push_back('\r'); break;
                    case 't': out.push_back('\t'); break;
                    default: out.push_back(e); break;
                }
            } else {
                out.push_back(c);
            }
        }
        return false;
    }

    bool parse_number(JsonVal& out) {
        size_t start = pos_;
        if (s_[pos_] == '-') ++pos_;
        while (pos_ < s_.size() && (std::isdigit(static_cast<unsigned char>(s_[pos_])) ||
               s_[pos_] == '.' || s_[pos_] == 'e' || s_[pos_] == 'E' ||
               s_[pos_] == '+' || s_[pos_] == '-')) {
            ++pos_;
        }
        try {
            out.type = JsonVal::Type::Number;
            out.number = std::stod(s_.substr(start, pos_ - start));
            return true;
        } catch (...) {
            return false;
        }
    }

    bool parse_array(JsonVal& out) {
        ++pos_; // '['
        out.type = JsonVal::Type::Array;
        out.arr.clear();
        skip_ws();
        if (pos_ < s_.size() && s_[pos_] == ']') { ++pos_; return true; }
        while (pos_ < s_.size()) {
            JsonVal elem;
            if (!parse_value(elem)) return false;
            out.arr.push_back(std::move(elem));
            skip_ws();
            if (pos_ < s_.size() && s_[pos_] == ',') { ++pos_; continue; }
            if (pos_ < s_.size() && s_[pos_] == ']') { ++pos_; return true; }
            return false;
        }
        return false;
    }

    bool parse_object(JsonVal& out) {
        ++pos_; // '{'
        out.type = JsonVal::Type::Object;
        out.obj.clear();
        skip_ws();
        if (pos_ < s_.size() && s_[pos_] == '}') { ++pos_; return true; }
        while (pos_ < s_.size()) {
            skip_ws();
            std::string key;
            if (!parse_string(key)) return false;
            skip_ws();
            if (pos_ >= s_.size() || s_[pos_] != ':') return false;
            ++pos_;
            JsonVal val;
            if (!parse_value(val)) return false;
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
    int accessor_idx,
    const std::vector<uint8_t>& bin,
    size_t default_elem_bytes,
    AccessorSlice& out
) {
    const JsonVal* accessors = root.get("accessors");
    const JsonVal* views = root.get("bufferViews");
    if (!accessors || !views || accessor_idx < 0 ||
        static_cast<size_t>(accessor_idx) >= accessors->arr.size()) {
        return false;
    }
    const JsonVal& acc = accessors->arr[static_cast<size_t>(accessor_idx)];
    const JsonVal* bv_idx_v = acc.get("bufferView");
    const JsonVal* count_v = acc.get("count");
    const JsonVal* ctype_v = acc.get("componentType");
    if (!bv_idx_v || !count_v || !ctype_v) return false;

    int bv_idx = bv_idx_v->as_int(-1);
    if (bv_idx < 0 || static_cast<size_t>(bv_idx) >= views->arr.size()) return false;
    const JsonVal& bv = views->arr[static_cast<size_t>(bv_idx)];

    size_t bv_offset = static_cast<size_t>(bv.get("byteOffset") ? bv.get("byteOffset")->as_int(0) : 0);
    size_t acc_offset = static_cast<size_t>(acc.get("byteOffset") ? acc.get("byteOffset")->as_int(0) : 0);
    size_t stride = static_cast<size_t>(bv.get("byteStride") ? bv.get("byteStride")->as_int(0) : 0);
    if (stride == 0) stride = default_elem_bytes;

    size_t count = static_cast<size_t>(count_v->as_int(0));
    size_t start = bv_offset + acc_offset;
    if (count == 0 || start >= bin.size() || start + (count - 1) * stride + default_elem_bytes > bin.size()) {
        return false;
    }

    out.data = bin.data() + start;
    out.count = count;
    out.stride = stride;
    out.component_type = ctype_v->as_int(0);
    return true;
}

} // namespace

bool GlbLoader::load(const std::string& path, MeshData& out_mesh, std::string& out_error) {
    out_mesh = MeshData{};
    std::ifstream f(path, std::ios::binary | std::ios::ate);
    if (!f) {
        out_error = "Não foi possível abrir o ficheiro GLB: " + path;
        return false;
    }
    std::streamsize file_size = f.tellg();
    if (file_size < 20) {
        out_error = "Ficheiro GLB demasiado pequeno (< 20 bytes).";
        return false;
    }
    f.seekg(0, std::ios::beg);
    std::vector<uint8_t> raw(static_cast<size_t>(file_size));
    if (!f.read(reinterpret_cast<char*>(raw.data()), file_size)) {
        out_error = "Erro de leitura do ficheiro GLB.";
        return false;
    }

    uint32_t magic = read_u32_le(raw.data());
    uint32_t version = read_u32_le(raw.data() + 4);
    uint32_t declared_len = read_u32_le(raw.data() + 8);
    if (magic != 0x46546C67u) {
        out_error = "Assinatura GLB inválida (esperado 'glTF').";
        return false;
    }
    if (version != 2u) {
        out_error = "Versão glTF não suportada (esperado 2).";
        return false;
    }
    if (declared_len > raw.size()) {
        out_error = "Tamanho declarado no cabeçalho GLB excede o tamanho do ficheiro.";
        return false;
    }

    std::string json_str;
    std::vector<uint8_t> bin_chunk;
    size_t offset = 12;
    while (offset + 8 <= declared_len) {
        uint32_t chunk_len = read_u32_le(raw.data() + offset);
        uint32_t chunk_type = read_u32_le(raw.data() + offset + 4);
        offset += 8;
        if (offset + chunk_len > declared_len) {
            out_error = "Chunk GLB truncado.";
            return false;
        }
        if (chunk_type == 0x4E4F534Au) { // JSON
            json_str.assign(reinterpret_cast<const char*>(raw.data() + offset), chunk_len);
        } else if (chunk_type == 0x004E4942u) { // BIN
            bin_chunk.assign(raw.begin() + static_cast<std::ptrdiff_t>(offset),
                             raw.begin() + static_cast<std::ptrdiff_t>(offset + chunk_len));
        }
        offset += chunk_len;
    }

    if (json_str.empty() || bin_chunk.empty()) {
        out_error = "GLB sem chunk JSON ou BIN.";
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

    // Compute smooth/face normals if absent in GLB
    if (!has_normals) {
        for (size_t i = 0; i + 2 < out_mesh.indices.size(); i += 3) {
            auto& v0 = out_mesh.vertices[out_mesh.indices[i]];
            auto& v1 = out_mesh.vertices[out_mesh.indices[i + 1]];
            auto& v2 = out_mesh.vertices[out_mesh.indices[i + 2]];
            Vec3 n = cross(v1.position - v0.position, v2.position - v0.position).normalized();
            v0.normal = n; v1.normal = n; v2.normal = n;
        }
    }

    // Optional PBR baseColorFactor
    if (const JsonVal* mats = root.get("materials"); mats && !mats->arr.empty()) {
        if (const JsonVal* pbr = mats->arr[0].get("pbrMetallicRoughness")) {
            if (const JsonVal* bcf = pbr->get("baseColorFactor"); bcf && bcf->arr.size() >= 3) {
                out_mesh.base_color = {bcf->arr[0].as_float(0.8f), bcf->arr[1].as_float(0.45f), bcf->arr[2].as_float(0.25f)};
            }
        }
    }

    out_mesh.valid = true;
    return true;
}

} // namespace cuanda

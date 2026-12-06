#include "cuanda/scene_io.hpp"
#include "cuanda/glb_loader.hpp"

#include <cctype>
#include <fstream>
#include <map>
#include <sstream>

namespace cuanda {
namespace {

struct JVal {
    enum class T { Null, Bool, Num, Str, Arr, Obj } type = T::Null;
    double num = 0.0;
    std::string str;
    std::vector<JVal> arr;
    std::map<std::string, JVal> obj;

    const JVal* get(const std::string& k) const {
        if (type != T::Obj) return nullptr;
        auto it = obj.find(k);
        return (it != obj.end()) ? &it->second : nullptr;
    }
    std::string as_str(const std::string& d = "") const { return type == T::Str ? str : d; }
    bool as_bool(bool d = false) const { return type == T::Bool ? (num != 0.0) : d; }
    int as_int(int d = 0) const { return type == T::Num ? static_cast<int>(num) : d; }
    float as_f(float d = 0.0f) const { return type == T::Num ? static_cast<float>(num) : d; }
    Vec3 as_vec3(Vec3 d) const {
        if (type != T::Arr || arr.size() < 3) return d;
        return {arr[0].as_f(d.x), arr[1].as_f(d.y), arr[2].as_f(d.z)};
    }
};

class JParse {
public:
    explicit JParse(const std::string& s) : s_(s) {}
    bool parse(JVal& out) { skip(); return val(out); }
    size_t pos() const { return p_; }
private:
    const std::string& s_;
    size_t p_ = 0;

    void skip() { while (p_ < s_.size() && std::isspace(static_cast<unsigned char>(s_[p_]))) ++p_; }
    bool val(JVal& out) {
        skip();
        if (p_ >= s_.size()) return false;
        char c = s_[p_];
        if (c == '{') return obj(out);
        if (c == '[') return arr(out);
        if (c == '"') { out.type = JVal::T::Str; return str(out.str); }
        if (s_.compare(p_, 4, "true") == 0) { p_ += 4; out.type = JVal::T::Bool; out.num = 1; return true; }
        if (s_.compare(p_, 5, "false") == 0) { p_ += 5; out.type = JVal::T::Bool; out.num = 0; return true; }
        if (s_.compare(p_, 4, "null") == 0) { p_ += 4; out.type = JVal::T::Null; return true; }
        if (c == '-' || std::isdigit(static_cast<unsigned char>(c))) return num(out);
        return false;
    }
    bool str(std::string& out) {
        if (p_ >= s_.size() || s_[p_] != '"') return false;
        ++p_; out.clear();
        while (p_ < s_.size()) {
            char c = s_[p_++];
            if (c == '"') return true;
            if (c == '\\' && p_ < s_.size()) {
                char e = s_[p_++];
                out.push_back(e == 'n' ? '\n' : e == 't' ? '\t' : e);
            } else out.push_back(c);
        }
        return false;
    }
    bool num(JVal& out) {
        size_t st = p_;
        if (s_[p_] == '-') ++p_;
        while (p_ < s_.size() && (std::isdigit(static_cast<unsigned char>(s_[p_])) ||
               s_[p_] == '.' || s_[p_] == 'e' || s_[p_] == 'E' || s_[p_] == '+' || s_[p_] == '-')) ++p_;
        try { out.type = JVal::T::Num; out.num = std::stod(s_.substr(st, p_ - st)); return true; }
        catch (...) { return false; }
    }
    bool arr(JVal& out) {
        ++p_; out.type = JVal::T::Arr; skip();
        if (p_ < s_.size() && s_[p_] == ']') { ++p_; return true; }
        while (p_ < s_.size()) {
            JVal v; if (!val(v)) return false;
            out.arr.push_back(std::move(v)); skip();
            if (p_ < s_.size() && s_[p_] == ',') { ++p_; continue; }
            if (p_ < s_.size() && s_[p_] == ']') { ++p_; return true; }
            return false;
        }
        return false;
    }
    bool obj(JVal& out) {
        ++p_; out.type = JVal::T::Obj; skip();
        if (p_ < s_.size() && s_[p_] == '}') { ++p_; return true; }
        while (p_ < s_.size()) {
            skip(); std::string k; if (!str(k)) return false;
            skip(); if (p_ >= s_.size() || s_[p_] != ':') return false; ++p_;
            JVal v; if (!val(v)) return false;
            out.obj[std::move(k)] = std::move(v); skip();
            if (p_ < s_.size() && s_[p_] == ',') { ++p_; continue; }
            if (p_ < s_.size() && s_[p_] == '}') { ++p_; return true; }
            return false;
        }
        return false;
    }
};

} // namespace

bool SceneIO::load_from_file(
    const std::string& json_path,
    const std::string& repo_root,
    WorldScene& out_scene,
    std::string& out_error
) {
    std::ifstream f(json_path);
    if (!f) {
        out_error = "Ficheiro de cena não encontrado: " + json_path;
        return false;
    }
    std::ostringstream ss;
    ss << f.rdbuf();
    std::string content = ss.str();

    JVal root;
    JParse parser(content);
    if (!parser.parse(root) || root.type != JVal::T::Obj) {
        out_error = "JSON inválido em: " + json_path + " (offset=" + std::to_string(parser.pos()) + ")";
        return false;
    }

    out_scene = WorldScene{};
    out_scene.source_file = json_path;
    if (const JVal* n = root.get("name")) out_scene.name = n->as_str(out_scene.name);
    if (const JVal* sp = root.get("spawn")) out_scene.spawn_pos = sp->as_vec3(out_scene.spawn_pos);
    if (const JVal* sy = root.get("spawn_yaw")) out_scene.spawn_yaw = sy->as_f(0.0f);

    const JVal* ents = root.get("entities");
    if (!ents || ents->type != JVal::T::Arr) {
        out_error = "Cena sem array 'entities'.";
        return false;
    }

    uint32_t next_id = 1;
    std::map<std::string, int> mesh_cache;

    for (const auto& ev : ents->arr) {
        if (ev.type != JVal::T::Obj) continue;
        Entity e;
        e.id = next_id++;
        e.name = ev.get("name") ? ev.get("name")->as_str("Entity_" + std::to_string(e.id)) : ("Entity_" + std::to_string(e.id));
        e.entity_id = ev.get("entity_id") ? ev.get("entity_id")->as_str("") : WorldScene::slugify_id(e.name);
        if (e.entity_id.empty()) e.entity_id = WorldScene::slugify_id(e.name);
        e.tag = ev.get("tag") ? ev.get("tag")->as_str("prop") : "prop";
        e.material = ev.get("material") ? ev.get("material")->as_str("concrete") : "concrete";
        e.position = ev.get("pos") ? ev.get("pos")->as_vec3({0, 0, 0}) : Vec3{0, 0, 0};
        e.size = ev.get("size") ? ev.get("size")->as_vec3({1, 1, 1}) : Vec3{1, 1, 1};
        e.color = ev.get("color") ? ev.get("color")->as_vec3({1, 1, 1}) : Vec3{1, 1, 1};
        e.rotation_y = ev.get("rotation_y") ? ev.get("rotation_y")->as_f(0.0f) : 0.0f;
        e.glb_scale = ev.get("glb_scale") ? ev.get("glb_scale")->as_f(1.0f) : 1.0f;
        e.ramp_dir = ev.get("ramp_dir") ? ev.get("ramp_dir")->as_int(0) : 0;
        e.solid = ev.get("solid") ? ev.get("solid")->as_bool(true) : true;
        e.climbable = ev.get("climbable") ? ev.get("climbable")->as_bool(false) : false;
        e.interactable = ev.get("interactable") ? ev.get("interactable")->as_bool(false) : false;
        e.interact_text = ev.get("interact_text") ? ev.get("interact_text")->as_str("") : "";

        std::string kind_s = ev.get("kind") ? ev.get("kind")->as_str("box") : "box";
        if (kind_s == "glb") e.kind = EntityKind::GlbModel;
        else if (kind_s == "door") e.kind = EntityKind::Door;
        else if (kind_s == "landmark") e.kind = EntityKind::Landmark;
        else if (kind_s == "ramp") e.kind = EntityKind::Ramp;
        else if (kind_s == "table") e.kind = EntityKind::Table;
        else if (kind_s == "chair") e.kind = EntityKind::Chair;
        else if (kind_s == "bed") e.kind = EntityKind::Bed;
        else if (kind_s == "chest") e.kind = EntityKind::Chest;
        else if (kind_s == "radio") e.kind = EntityKind::Radio;
        else if (kind_s == "pickup") e.kind = EntityKind::Pickup;
        else e.kind = EntityKind::StaticBox;

        if (ev.get("glb")) {
            e.glb_rel_path = ev.get("glb")->as_str();
            auto it = mesh_cache.find(e.glb_rel_path);
            if (it != mesh_cache.end()) {
                e.mesh_index = it->second;
            } else {
                MeshData mesh;
                std::string gerr;
                std::string full_path = repo_root + "/" + e.glb_rel_path;
                if (GlbLoader::load(full_path, mesh, gerr)) {
                    // Auto-ground GLB pivot so local minY == 0 (handles external assets cleanly!)
                    if (mesh.bounds.min.y != 0.0f) {
                        float shift_y = -mesh.bounds.min.y;
                        for (auto& v : mesh.vertices) v.position.y += shift_y;
                        mesh.bounds.min.y = 0.0f;
                        mesh.bounds.max.y += shift_y;
                    }
                    int idx = static_cast<int>(out_scene.meshes.size());
                    out_scene.meshes.push_back(std::move(mesh));
                    mesh_cache[e.glb_rel_path] = idx;
                    e.mesh_index = idx;
                }
            }
        }
        e.home_position = e.position;
        out_scene.entities.push_back(std::move(e));
    }

    return true;
}

// Defined here (NOT in ecs.cpp) to eliminate the circular dependency ecs -> scene_io -> ecs (BUG-007)
WorldScene WorldScene::build_phase0_test_grounds(const std::string& repo_root) {
    WorldScene scene;
    std::string err;
    std::string json_path = repo_root + "/world/test_world/Test_Grounds.cuanda.json";
    if (SceneIO::load_from_file(json_path, repo_root, scene, err)) {
        return scene;
    }

    // Minimal fallback scene if JSON is missing
    scene.name = "Cuanda Test Grounds (Fallback)";
    Entity ground;
    ground.id = 1;
    ground.entity_id = "ground_slab";
    ground.name = "Ground_Slab";
    ground.tag = "ground";
    ground.material = "concrete";
    ground.position = {0.0f, -0.5f, 0.0f};
    ground.size = {40.0f, 0.5f, 40.0f};
    scene.entities.push_back(ground);
    return scene;
}

} // namespace cuanda

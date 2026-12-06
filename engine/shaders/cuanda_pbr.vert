#version 450

// Cúanda Engine — Native PC PBR + Visual Style Layer Vertex Shader (Vulkan GLSL 450)

layout(location = 0) in vec3 inPos;
layout(location = 1) in vec3 inNormal;
layout(location = 2) in vec2 inUV;

layout(set = 0, binding = 0) uniform FrameUBO {
    mat4 viewProj;
    vec4 cameraPos;      // xyz = pos, w = time
    vec4 sunDir;         // xyz = normalized sun dir, w = intensity
    vec4 sunColor;       // rgb = sun color, a = exposure
    vec4 skyZenith;      // rgb = zenith, a = fogStart
    vec4 skyHorizon;     // rgb = horizon, a = fogEnd
    vec4 styleParams;    // x = vertexSnapGrid, y = ditherStrength, z = colorPrecision, w = warmthBoost
} frame;

layout(push_constant) uniform ObjectPC {
    mat4 model;
    vec4 baseColor;      // rgb = factor, a = alphaCutoff
    vec4 pbrParams;      // x = metallic, y = roughness, z = emissiveStrength, w = hasTexture
} obj;

layout(location = 0) out vec3 outWorldPos;
layout(location = 1) out vec3 outWorldNormal;
layout(location = 2) out vec2 outUV;

void main() {
    vec4 worldPos = obj.model * vec4(inPos, 1.0);
    outWorldPos = worldPos.xyz;
    outWorldNormal = normalize(mat3(obj.model) * inNormal);
    outUV = inUV;

    vec4 clip = frame.viewProj * worldPos;
    // Visual Style Layer: optional PSX Retro vertex quantization (0 = Modern PBR smooth)
    if (frame.styleParams.x > 1.0) {
        vec2 grid = vec2(frame.styleParams.x, frame.styleParams.x * 0.75);
        vec2 ndc = clip.xy / max(clip.w, 0.0001);
        ndc = floor(ndc * grid + 0.5) / grid;
        clip.xy = ndc * clip.w;
    }
    gl_Position = clip;
}

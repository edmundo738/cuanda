#version 450

// Cúanda Engine — Native PC PBR + Visual Style Layer Fragment Shader (Vulkan GLSL 450)

layout(location = 0) in vec3 inWorldPos;
layout(location = 1) in vec3 inWorldNormal;
layout(location = 2) in vec2 inUV;

layout(set = 0, binding = 0) uniform FrameUBO {
    mat4 viewProj;
    vec4 cameraPos;
    vec4 sunDir;
    vec4 sunColor;
    vec4 skyZenith;
    vec4 skyHorizon;
    vec4 styleParams; // x = vertexSnapGrid, y = ditherStrength, z = colorPrecision, w = warmthBoost
} frame;

layout(set = 1, binding = 0) uniform sampler2D baseColorSampler;

layout(push_constant) uniform ObjectPC {
    mat4 model;
    vec4 baseColor;
    vec4 pbrParams; // x = metallic, y = roughness, z = emissiveStrength, w = hasTexture
} obj;

layout(location = 0) out vec4 outColor;

const float PI = 3.14159265359;

float bayer4x4(ivec2 p) {
    const float m[16] = float[16](
        -0.46875,  0.03125, -0.34375,  0.15625,
         0.28125, -0.21875,  0.40625, -0.09375,
        -0.28125,  0.21875, -0.40625,  0.09375,
         0.46875, -0.03125,  0.34375, -0.15625
    );
    return m[(p.y & 3) * 4 + (p.x & 3)];
}

void main() {
    vec4 tex = (obj.pbrParams.w > 0.5) ? texture(baseColorSampler, inUV) : vec4(1.0);
    if (obj.baseColor.a > 0.0 && tex.a < obj.baseColor.a) discard;

    vec3 albedo = tex.rgb * obj.baseColor.rgb;
    float metallic = clamp(obj.pbrParams.x, 0.0, 1.0);
    float roughness = clamp(obj.pbrParams.y, 0.04, 1.0);

    vec3 N = normalize(inWorldNormal);
    vec3 V = normalize(frame.cameraPos.xyz - inWorldPos);
    vec3 L = normalize(frame.sunDir.xyz);
    vec3 H = normalize(V + L);

    float NdotL = max(dot(N, L), 0.0);
    float NdotV = max(dot(N, V), 0.001);
    float NdotH = max(dot(N, H), 0.0);

    // Simplified Cook-Torrance GGX specular + Lambert diffuse
    float a2 = roughness * roughness * roughness * roughness;
    float denom = (NdotH * NdotH * (a2 - 1.0) + 1.0);
    float D = a2 / max(PI * denom * denom, 0.0001);
    vec3 F0 = mix(vec3(0.04), albedo, metallic);
    vec3 F = F0 + (1.0 - F0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);
    vec3 kD = (1.0 - F) * (1.0 - metallic);

    vec3 direct = (kD * albedo / PI + (D * F) / max(4.0 * NdotV * NdotL + 0.001, 0.001))
                * frame.sunColor.rgb * frame.sunDir.w * NdotL;

    // Luanda Hemisphere Ambient (Sky Zenith + Laterite Ground Bounce)
    vec3 hemi = mix(vec3(0.32, 0.22, 0.16), frame.skyHorizon.rgb * 0.72, N.y * 0.5 + 0.5);
    vec3 color = direct + albedo * hemi * 0.48 + albedo * obj.pbrParams.z;

    // Distance Atmospheric Fog
    float dist = length(inWorldPos - frame.cameraPos.xyz);
    float fogT = clamp((dist - frame.skyZenith.a) / max(frame.skyHorizon.a - frame.skyZenith.a, 1.0), 0.0, 1.0);
    color = mix(color, frame.skyHorizon.rgb, fogT * 0.75);

    // Tone mapping (ACES-like) + Visual Style Layer warmth & optional PSX dither/quantization
    color *= frame.sunColor.a;
    color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
    color.r *= frame.styleParams.w;
    color.b /= max(0.85, frame.styleParams.w);

    if (frame.styleParams.y > 0.001) {
        float levels = max(4.0, frame.styleParams.z);
        color += bayer4x4(ivec2(gl_FragCoord.xy)) * frame.styleParams.y / levels;
        color = floor(clamp(color, 0.0, 1.0) * levels + 0.5) / levels;
    }

    outColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}

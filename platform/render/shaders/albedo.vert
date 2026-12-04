#version 330 core

layout (location = 0) in vec3 pos;
layout (location = 1) in vec2 tex;
layout (location = 2) in vec3 norm;
layout (location = 3) in ivec4 boneIds;
layout (location = 4) in vec4 boneWeights;
layout (location = 5) in vec3 col;

out vec4 vsCol;
out vec2 vsTexCoord;
out vec3 vsWorld;
out vec3 vsNormal;
out vec3 vsCachePos;
out vec3 vsCacheNormal;
out float vsSegment;

uniform mat4 model;
uniform mat4 projection;
uniform mat4 view;

// The room photo is keyed by world position. An object is keyed by its frame-0
// position, so the picture stays on that side after the object turns.
uniform mat4 objectFromWorld[16];
layout (location = 6) in float segment;

const int MAX_BONES = 100;
uniform mat4 gBones[MAX_BONES];
uniform bool useBones;

void main()
{
    vec4 totalPosition = vec4(0.0f);
    
    if (useBones) {
        float totalWeight = 0.0f;
        for (int i = 0; i < 4; i++) {
            if (boneWeights[i] <= 0.0f) continue;
            if (boneIds[i] < 0 || boneIds[i] >= MAX_BONES) continue;
            totalPosition += gBones[boneIds[i]] * vec4(pos, 1.0f) * boneWeights[i];
            totalWeight += boneWeights[i];
        }
        if (totalWeight <= 0.0f) {
            totalPosition = vec4(pos, 1.0f);
        }
    } else {
        totalPosition = vec4(pos, 1.0f);
    }
    
    vec4 worldPos = model * totalPosition;
    vsWorld = worldPos.xyz;
    vsNormal = mat3(model) * norm;
    vsSegment = segment;
    int id = int(segment + 0.5);
    if (id >= 1 && id <= 15) {
        vsCachePos = (objectFromWorld[id] * vec4(vsWorld, 1.0)).xyz;
        vsCacheNormal = mat3(objectFromWorld[id]) * vsNormal;
    } else {
        vsCachePos = vsWorld;
        vsCacheNormal = vsNormal;
    }
    gl_Position = projection * view * worldPos;

    if (length(col) > 0.001) {
        vsCol = vec4(col, 1.0f);
    } else {
        vsCol = vec4(0.7f, 0.7f, 0.7f, 1.0f);
    }
    vsTexCoord = tex;
}


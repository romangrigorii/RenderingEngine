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
out vec3 vsCacheEye;
flat out int vsSegment;
out float vsPhotoLayer;
out float vsPhotoDiag;
out vec2 vsSurfaceM;
out float vsFrameId;

uniform mat4 model;
uniform mat4 projection;
uniform mat4 view;

// Stream copy only. The mesh is drawn in the uv of a private sample grid so
// the fragment color can be read back. The editor's on-screen pass leaves
// this off and is unchanged.
uniform bool uvBake;
// Stream copy of Fusion photographs: location 1 is the bake atlas position,
// location 8 is the assigned photograph UV that FetchSideColor samples.
uniform bool uvBakePhoto;

// The room photo is keyed by world position. An object is keyed by its frame-0
// position, so the picture stays on that side after the object turns.
uniform mat4 objectFromWorld[16];
uniform vec3 eyePosition;
layout (location = 6) in float segment;
layout (location = 7) in float photoLayer;
layout (location = 8) in vec2 photoUv;
layout (location = 9) in float photoDiag;
layout (location = 10) in vec2 surfaceM;
layout (location = 11) in float frameId;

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
    // Categorical: floor(s+0.5) keeps unlabeled -1; int(s+0.5) truncated it to 0.
    vsSegment = int(floor(segment + 0.5));
    vsPhotoLayer = photoLayer;
    vsPhotoDiag = photoDiag;
    vsSurfaceM = surfaceM;
    vsFrameId = frameId;
    int id = vsSegment;
    if (id >= 1 && id <= 15) {
        vsCachePos = (objectFromWorld[id] * vec4(vsWorld, 1.0)).xyz;
        vsCacheNormal = mat3(objectFromWorld[id]) * vsNormal;
        vsCacheEye = (objectFromWorld[id] * vec4(eyePosition, 1.0)).xyz;
    } else {
        vsCachePos = vsWorld;
        vsCacheNormal = vsNormal;
        vsCacheEye = eyePosition;
    }
    if (uvBake) {
        gl_Position = vec4(tex.x * 2.0 - 1.0, tex.y * 2.0 - 1.0, 0.0, 1.0);
    } else {
        gl_Position = projection * view * worldPos;
    }

    vsCol = vec4(col, 1.0f);
    vsTexCoord = uvBakePhoto ? photoUv : tex;
}


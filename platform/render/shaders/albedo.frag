#version 330 core

in vec4 vCol;
in vec2 TexCoord;
in vec3 vWorld;
in vec3 vNormal;
in vec3 vCachePos;
in vec3 vCacheNormal;
in float vSegment;
flat in vec3 vFaceNormal;
flat in vec3 vFaceCacheNormal;

layout(location = 0) out vec4 colour;
layout(location = 1) out vec2 keptView;

uniform sampler2D theTexture;
uniform bool useTexture;
uniform bool useFlatColor;
uniform vec3 flatColor;

// Mesh display only (set by RenderRemesh / RenderFusionDisplay): the sheet
// is drawn without culling, and the side facing away from eyePosition draws
// black instead of showing the front's photo and color from behind. Every
// other pass with this program (captures, cache updates, point draws)
// leaves the gate off.
uniform vec3 eyePosition;
uniform bool blackBackFaces;

// The remesh mesh is already in world centimetres. These are the camera photos
// from this frame, sampled at the camera's own resolution. The atlas chart is
// only the fallback where no camera can see the surface.
uniform bool useLiveCameras;
uniform int liveCount;
uniform sampler2DArray liveColor;
uniform sampler2DArray liveDepth;
uniform mat4 liveVP[8];
uniform mat4 liveView[8];
uniform vec3 liveEye[8];
uniform float liveFy[8];
uniform float liveNear;
uniform float liveFar;

// Room photo kept after the live camera is blocked. A cleared texel has alpha 0.
// A stored alpha is the surface position on the projection axis, shifted by 2048,
// which stays inside a 16-bit float. The photo is drawn only where that position
// still matches, so one cell cannot paint a different surface.
uniform bool usePhotoCache;
uniform bool cacheUpdate;
uniform bool objectCache;
uniform int cachePlane;
uniform float cacheSize;
uniform vec3 cacheOrigin;
uniform vec3 cacheExtent;
uniform vec3 objectOrigin[16];
uniform vec3 objectExtent[16];
uniform sampler2D cachePrev;
uniform sampler2D cachePrevQuality;
uniform sampler2D photoX;
uniform sampler2D photoY;
uniform sampler2D photoZ;
uniform sampler2D objectPhotoX;
uniform sampler2D objectPhotoY;
uniform sampler2D objectPhotoZ;
uniform sampler2D photoQualityX;
uniform sampler2D photoQualityY;
uniform sampler2D photoQualityZ;
uniform sampler2D objectQualityX;
uniform sampler2D objectQualityY;
uniform sampler2D objectQualityZ;

int PhotoAxis(vec3 n) {
    vec3 a = abs(n);
    if (a.x >= a.y && a.x >= a.z) {
        return 0;
    }
    if (a.y >= a.z) {
        return 1;
    }
    return 2;
}

float AxisValue(vec3 p, int axis) {
    return axis == 0 ? p.x : (axis == 1 ? p.y : p.z);
}

bool PhotoCacheUv(vec3 world, int axis, out vec2 uvOut) {
    vec3 rel = world - cacheOrigin;
    float along = axis == 0 ? rel.x : (axis == 1 ? rel.y : rel.z);
    float u = axis == 0 ? rel.y : rel.x;
    float v = axis == 2 ? rel.y : rel.z;
    float extentAlong = axis == 0 ? cacheExtent.x : (axis == 1 ? cacheExtent.y : cacheExtent.z);
    float extentU = axis == 0 ? cacheExtent.y : cacheExtent.x;
    float extentV = axis == 2 ? cacheExtent.y : cacheExtent.z;
    if (extentAlong <= 1.0 || extentU <= 1.0 || extentV <= 1.0) {
        return false;
    }
    float du = u / extentU;
    float dv = v / extentV;
    float dd = along / extentAlong;
    if (du < 0.0 || dv < 0.0 || dd < 0.0 || du > 1.0 || dv > 1.0 || dd >= 1.0) {
        return false;
    }
    int slice = int(dd * 8.0);
    if (slice > 7) {
        slice = 7;
    }
    int column = slice - (slice / 4) * 4;
    int row = slice / 4;
    uvOut = vec2((float(column) + du) * 0.25, (float(row) + dv) * 0.5);
    return true;
}

bool PhotoCacheUvObject(vec3 p, int axis, int id, out vec2 uvOut) {
    vec3 origin = objectOrigin[id];
    vec3 extent = objectExtent[id];
    vec3 rel = p - origin;
    float along = axis == 0 ? rel.x : (axis == 1 ? rel.y : rel.z);
    float u = axis == 0 ? rel.y : rel.x;
    float v = axis == 2 ? rel.y : rel.z;
    float extentAlong = axis == 0 ? extent.x : (axis == 1 ? extent.y : extent.z);
    float extentU = axis == 0 ? extent.y : extent.x;
    float extentV = axis == 2 ? extent.y : extent.z;
    if (extentAlong <= 1.0 || extentU <= 1.0 || extentV <= 1.0) {
        return false;
    }
    float du = u / extentU;
    float dv = v / extentV;
    float dd = along / extentAlong;
    if (du < 0.0 || dv < 0.0 || dd < 0.0 || du > 1.0 || dv > 1.0 || dd >= 1.0) {
        return false;
    }
    int slice = int(dd * 16.0);
    if (slice > 15) {
        slice = 15;
    }
    int sliceColumn = slice - (slice / 4) * 4;
    int sliceRow = slice / 4;
    int slotColumn = id - (id / 4) * 4;
    int slotRow = id / 4;
    float cell = 0.0625;
    uvOut = vec2(float(slotColumn) * 0.25 + (float(sliceColumn) + du) * cell,
                 float(slotRow) * 0.25 + (float(sliceRow) + dv) * cell);
    return true;
}

float ViewRank(float facing, float resolution) {
    return facing * facing * max(resolution, 0.2);
}

bool SamplePhotoCache(out vec3 rgb, out vec2 kept, out float axisPos) {
    rgb = vec3(0.0);
    kept = vec2(0.0);
    axisPos = 0.0;
    if (!usePhotoCache) {
        return false;
    }
    int id = int(vSegment + 0.5);
    bool object = id >= 1 && id <= 15;
    vec3 face = object ? vFaceCacheNormal : vFaceNormal;
    int axis = PhotoAxis(dot(face, face) > 1e-8 ? face : (object ? vCacheNormal : vNormal));
    vec2 uv;
    bool placed = object ? PhotoCacheUvObject(vCachePos, axis, id, uv) : PhotoCacheUv(vWorld, axis, uv);
    if (!placed) {
        return false;
    }
    vec4 stored;
    vec2 quality;
    if (object) {
        stored = axis == 0 ? texture(objectPhotoX, uv) : (axis == 1 ? texture(objectPhotoY, uv) : texture(objectPhotoZ, uv));
        quality = axis == 0 ? texture(objectQualityX, uv).rg : (axis == 1 ? texture(objectQualityY, uv).rg : texture(objectQualityZ, uv).rg);
    } else {
        stored = axis == 0 ? texture(photoX, uv) : (axis == 1 ? texture(photoY, uv) : texture(photoZ, uv));
        quality = axis == 0 ? texture(photoQualityX, uv).rg : (axis == 1 ? texture(photoQualityY, uv).rg : texture(photoQualityZ, uv).rg);
    }
    // A cleared texel is 0. A written photo is drawn only on the surface that stored it.
    if (stored.a < 1.0) {
        return false;
    }
    vec3 key = object ? vCachePos : vWorld;
    axisPos = AxisValue(key, axis);
    if (abs((stored.a - 2048.0) - axisPos) > 12.0) {
        return false;
    }
    rgb = stored.rgb;
    kept = quality;
    return true;
}

float LiveEyeZ(float depthNorm) {
    float zNdc = 2.0 * depthNorm - 1.0;
    float den = (liveFar + liveNear) - zNdc * (liveFar - liveNear);
    if (abs(den) < 1e-6) {
        return -1.0;
    }
    return (2.0 * liveNear * liveFar) / den;
}

bool SampleLivePhoto(out vec3 rgb, out float facingOut, out float resolutionOut) {
    rgb = vec3(0.0);
    facingOut = 0.0;
    resolutionOut = 0.0;
    if (!useLiveCameras || liveCount <= 0) {
        return false;
    }
    vec3 n = dot(vFaceNormal, vFaceNormal) > 1e-8 ? vFaceNormal : vNormal;
    float nLen = length(n);
    if (nLen > 1e-4) {
        n /= nLen;
    }
    float best = 0.0;
    bool found = false;
    int count = liveCount > 8 ? 8 : liveCount;
    for (int i = 0; i < 8; ++i) {
        if (i >= count) {
            break;
        }
        vec3 toCam = liveEye[i] - vWorld;
        float toLen = length(toCam);
        if (toLen < 1e-3) {
            continue;
        }
        float facing = (nLen > 1e-4) ? dot(n, toCam / toLen) : 1.0;
        vec4 clip = liveVP[i] * vec4(vWorld, 1.0);
        if (clip.w <= 1e-4) {
            continue;
        }
        vec3 ndc = clip.xyz / clip.w;
        if (abs(ndc.x) > 1.0 || abs(ndc.y) > 1.0 || ndc.z < -1.0 || ndc.z > 1.0) {
            continue;
        }
        vec2 uv = ndc.xy * 0.5 + 0.5;
        float depthNorm = texture(liveDepth, vec3(uv, float(i))).r;
        float zEye = LiveEyeZ(depthNorm);
        float expected = abs((liveView[i] * vec4(vWorld, 1.0)).z);
        // zEye is the first surface on this ray. A point far in front of it is a
        // different surface, such as a person before a wall.
        if (!(zEye > 0.0) || zEye > expected + 12.0) {
            continue;
        }
        // This face has turned away and sits behind the surface the camera now
        // measures. The nearer photo belongs to the new front. A face the camera
        // actually measured keeps its photo even when the normal points away.
        if (facing < 0.08 && expected > zEye + 1.0) {
            continue;
        }
        if (expected > zEye + 4.0) {
            continue;
        }
        float resolution = 0.0;
        if (liveFy[i] > 1.0) {
            resolution = max(0.2, liveFy[i] / max(expected, 1.0) / 3.0);
        }
        float score = facing * facing * resolution;
        if (!found || score > best) {
            best = score;
            rgb = texture(liveColor, vec3(uv, float(i))).rgb;
            facingOut = facing;
            resolutionOut = resolution;
            found = true;
        }
    }
    return found;
}

// Empty texels take the first sample. A stored photo stays. It is replaced only
// by a more head-on, closer view of that same surface. A different depth is a
// different surface, so it is not a reason to replace the photo.
bool KeepBetterPhoto(float facing, float resolution, vec4 prev, vec2 kept, float axis) {
    if (prev.a < 1.0) {
        return true;
    }
    if (abs((prev.a - 2048.0) - axis) > 12.0) {
        return false;
    }
    if (kept.r <= 0.0) {
        return false;
    }
    if (kept.r < 0.70) {
        float rank = facing * facing * resolution;
        float keptRank = kept.r * kept.r * max(kept.g, 0.2);
        float keptResolution = max(kept.g, 0.2);
        // A more head-on view still has to be at least as close. A farther
        // photo is blurrier, so it is not a better texture.
        bool sharper = resolution >= keptResolution * 1.25 && rank > keptRank;
        bool moreHeadOn = facing >= 0.82 && resolution >= keptResolution && rank > keptRank;
        return sharper || moreHeadOn;
    }
    return facing >= kept.r + 0.08 && resolution >= kept.g * 1.25;
}

void main()
{
    if (cacheUpdate) {
        // The destination already holds the previous photo. A different depth stays.
        // The same surface is replaced only by a more head-on, closer view.
        vec3 liveRgb;
        float facing = 0.0;
        float resolution = 0.0;
        vec2 uv = gl_FragCoord.xy / max(cacheSize, 1.0);
        vec4 prev = texture(cachePrev, uv);
        vec2 kept = texture(cachePrevQuality, uv).rg;
        float mine = AxisValue(objectCache ? vCachePos : vWorld, cachePlane);
        if (SampleLivePhoto(liveRgb, facing, resolution) &&
            KeepBetterPhoto(facing, resolution, prev, kept, mine)) {
            colour = vec4(liveRgb, mine + 2048.0);
            keptView = vec2(facing, resolution);
            // Several triangles can cover one texel and each one still sees the
            // previous frame. The closer, more head-on sample is the one kept.
            gl_FragDepth = 1.0 / (1.0 + ViewRank(facing, resolution));
        } else {
            // A path that assigns gl_FragDepth makes every other path responsible
            // for it too. Discard still has to write one or the scene depth is lost.
            gl_FragDepth = 1.0;
            discard;
        }
        return;
    }
    // gl_FragDepth is assigned in the cache pass above. Every other path has to
    // assign it too, or the depth of the scene is undefined. The ToF capture
    // reads this buffer, so an unassigned depth becomes a cleared plane and the
    // volume never sees the room.
    gl_FragDepth = gl_FragCoord.z;
    keptView = vec2(0.0);
    if (useFlatColor) {
        colour = vec4(flatColor, 1.0);
        return;
    }
    vec4 finalColor;
    vec3 liveRgb;
    float liveFacing = 0.0;
    float liveResolution = 0.0;
    vec3 cachedRgb;
    vec2 kept = vec2(0.0);
    float axisPos = 0.0;
    vec4 texColor = useTexture ? texture(theTexture, TexCoord) : vec4(0.0);
    // The camera photo is full resolution. The atlas is the copy kept for when
    // that camera can no longer see the surface, so it is not drawn over a
    // live view of the room or of an object. A depth capture has the live
    // cameras off and a scene texture on. It must record that texture. Reading
    // the atlas here feeds the atlas back in as the next camera photo.
    bool liveOk = SampleLivePhoto(liveRgb, liveFacing, liveResolution);
    bool sceneCapture = !useLiveCameras && useTexture;
    bool storedOk = !sceneCapture && SamplePhotoCache(cachedRgb, kept, axisPos);
    if (liveOk) {
        finalColor = vec4(liveRgb, 1.0);
    } else if (storedOk) {
        finalColor = vec4(cachedRgb, 1.0);
    } else if (useTexture && texColor.a >= 0.1f) {
        finalColor = vec4(texColor.rgb, 1.0f);
    } else if (useTexture) {
        vec3 surfelColor = (length(vCol.rgb) > 0.01f) ? vCol.rgb : vec3(0.7f, 0.7f, 0.7f);
        finalColor = vec4(surfelColor, 1.0f);
    } else {
        // Use vertex color if available, otherwise use a neutral gray
        // Check if vertex color is valid (not black/zero which often means unset)
        if (length(vCol.rgb) > 0.01f) {
            finalColor = vec4(vCol.rgb, 1.0f);
        } else {
            // Default to neutral gray for objects without color
            finalColor = vec4(0.7f, 0.7f, 0.7f, 1.0f);
        }
    }
    
    if (blackBackFaces) {
        // The face normal already agrees with the vertex normals (see
        // FaceNormal in the geometry shader). A negative dot means this
        // fragment is the back of the sheet from the viewport camera.
        // gl_FragDepth was assigned above, so the black back still occludes.
        vec3 n = dot(vFaceNormal, vFaceNormal) > 1e-8 ? vFaceNormal : vNormal;
        if (dot(n, eyePosition - vWorld) < 0.0) {
            finalColor = vec4(0.0, 0.0, 0.0, 1.0);
        }
    }

    // Output the color directly (unlit)
    colour = finalColor;
}

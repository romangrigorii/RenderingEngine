#version 330 core

in vec4 vCol;
in vec2 TexCoord;
in vec3 vWorld;
in vec3 vNormal;
in vec3 vCachePos;
in vec3 vCacheNormal;
in vec3 vCacheEye;
flat in int vSegment;
flat in float vPhotoLayer;
flat in float vPhotoDiag;
in vec2 vSurfaceM;
flat in float vFrameId;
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
// Fusion: below this facing, do not sample live. The stored photo stays.
uniform float minLiveFacing;
// Surfel sheet only. A camera on its image border or a depth cliff drops out,
// and the cameras that remain are blended. Cache and side writes leave this off.
uniform bool seamBlend;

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

// N photographs of an object's sides, and N of the room. A slot is a yaw
// bin about Z. An empty texel has alpha 0. A written alpha is the position
// along that side's axis, shifted by 2048.
uniform bool useSideImages;
uniform bool useSceneAtlas;
uniform sampler2DArray colorPages;
uniform usampler2D pageTable;
uniform sampler2D frameRecords;
// Fusion photograph provenance overlay. 0 is production FetchSideColor.
uniform int photoDiagnostic;
uniform bool sideUpdate;
uniform int sideCount;
uniform int sideSlot;
uniform int sideScene;
uniform float sideSize;
uniform sampler2DArray objectSides;
uniform sampler2DArray sceneSides;
uniform sampler2D sidePrev;
uniform sampler2D sidePrevQuality;
// The side image is the camera photograph, not an orthographic stamp of the
// body box. A fragment projects into every filled slot and keeps the one whose
// depth is this surface. A face tilted up still reads the photo.
uniform bool sideProjective;
// The mesh is where the object is now. objectSideViewAlt holds the move back
// to the pose in the photograph. It stays off until the editor has uploaded
// that move; a camera matrix left in the alt view must not be applied.
uniform bool placeInPhoto;
// The room mesh is a coarse cell. Its photograph is accepted out to the room
// truncation. 0 means the 12 cm subject window, so an older executable that
// does not set this keeps today's room test.
uniform float sceneDepthCm;
uniform sampler2DArray objectSideDepth;
uniform sampler2DArray sceneSideDepth;
layout(std140) uniform ObjectSideCameras {
    mat4 objectSideVP[120];
    mat4 objectSideView[120];
};
layout(std140) uniform SceneSideCameras {
    mat4 sceneSideVP[16];
    mat4 sceneSideView[16];
};
// A second photograph of the same camera. A surface that was hidden in the
// first image can be stored here at its own depth and read back when that
// depth matches.
layout(std140) uniform ObjectSideCamerasAlt {
    mat4 objectSideVPAlt[120];
    mat4 objectSideViewAlt[120];
};
layout(std140) uniform SceneSideCamerasAlt {
    mat4 sceneSideVPAlt[16];
    mat4 sceneSideViewAlt[16];
};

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
    int id = vSegment;
    if (id < 0) {
        return false;
    }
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

// The photograph is one pixel. A filtered sample mixes that pixel with its
// neighbor and the first frame looks washed.
ivec3 LayerTexel(sampler2DArray tex, vec2 uv, int layer) {
    ivec2 size = textureSize(tex, 0).xy;
    ivec2 coord = ivec2(floor(uv * vec2(size)));
    coord = clamp(coord, ivec2(0), max(size - ivec2(1), ivec2(0)));
    return ivec3(coord, layer);
}

float LiveEyeZ(float depthNorm) {
    float zNdc = 2.0 * depthNorm - 1.0;
    float den = (liveFar + liveNear) - zNdc * (liveFar - liveNear);
    if (abs(den) < 1e-6) {
        return -1.0;
    }
    return (2.0 * liveNear * liveFar) / den;
}

// The photo belongs on the side the camera measured. Marching-cubes winding
// flips while the surface stays put, and a flipped normal would store that
// photo on the far side and draw the camera side black. When a live camera's
// depth is this surface and the stored normal points away from it, reflect
// the normal. The opposite side stays the back. No measuring camera leaves
// the stored normal alone.
vec3 NormalOnCameraSide(vec3 n) {
    float nLen = length(n);
    if (!useLiveCameras || liveCount <= 0 || nLen <= 1e-4) {
        return n;
    }
    n /= nLen;
    float bestAbs = -1.0;
    float bestSigned = 0.0;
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
        vec4 clip = liveVP[i] * vec4(vWorld, 1.0);
        if (clip.w <= 1e-4) {
            continue;
        }
        vec3 ndc = clip.xyz / clip.w;
        if (abs(ndc.x) > 1.0 || abs(ndc.y) > 1.0 || ndc.z < -1.0 || ndc.z > 1.0) {
            continue;
        }
        vec2 uv = ndc.xy * 0.5 + 0.5;
        float zEye = LiveEyeZ(texelFetch(liveDepth, LayerTexel(liveDepth, uv, i), 0).r);
        float expected = abs((liveView[i] * vec4(vWorld, 1.0)).z);
        if (!(zEye > 0.0) || abs(expected - zEye) > 12.0) {
            continue;
        }
        float facing = dot(n, toCam / toLen);
        float strength = abs(facing);
        if (strength > bestAbs) {
            bestAbs = strength;
            bestSigned = facing;
        }
    }
    if (bestAbs >= 0.0 && bestSigned < 0.0) {
        n = -n;
    }
    return n;
}

bool SampleLivePhoto(out vec3 rgb, out float facingOut, out float resolutionOut, out float rawFacingOut,
                    out bool onSurfaceOut, bool closeOnly) {
    rgb = vec3(0.0);
    facingOut = 0.0;
    resolutionOut = 0.0;
    rawFacingOut = 0.0;
    onSurfaceOut = false;
    if (!useLiveCameras || liveCount <= 0) {
        return false;
    }
    vec3 rawN = dot(vFaceNormal, vFaceNormal) > 1e-8 ? vFaceNormal : vNormal;
    float rawLen = length(rawN);
    if (rawLen > 1e-4) {
        rawN /= rawLen;
    }
    vec3 n = NormalOnCameraSide(rawN);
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
        vec3 toDir = toCam / toLen;
        float rawFacing = (rawLen > 1e-4) ? dot(rawN, toDir) : 1.0;
        float facing = (nLen > 1e-4) ? dot(n, toDir) : 1.0;
        // A geometric back is not this camera's surface. A flipped
        // marching-cubes normal can still look head-on; that flip does not
        // make the back a new view. minLiveFacing is the cache-write cutoff.
        if (rawFacing < 0.15 && facing < minLiveFacing) {
            continue;
        }
        vec4 clip = liveVP[i] * vec4(vWorld, 1.0);
        if (clip.w <= 1e-4) {
            continue;
        }
        vec3 ndc = clip.xyz / clip.w;
        if (abs(ndc.x) > 1.0 || abs(ndc.y) > 1.0 || ndc.z < -1.0 || ndc.z > 1.0) {
            continue;
        }
        vec2 uv = ndc.xy * 0.5 + 0.5;
        float depthNorm = texelFetch(liveDepth, LayerTexel(liveDepth, uv, i), 0).r;
        float zEye = LiveEyeZ(depthNorm);
        float expected = abs((liveView[i] * vec4(vWorld, 1.0)).z);
        // zEye is the first surface on this ray. A point far in front of it is a
        // different surface, such as a person before a wall.
        if (!(zEye > 0.0) || zEye > expected + 12.0) {
            continue;
        }
        // Tight match: this fragment is the measured surface. A turned-away
        // face sits a few cm behind a new front and must not take that photo.
        // Loose match (closeOnly=false): the first marching-cubes extract is
        // often several cm off; dropping live there shows TSDF vertex color.
        if (closeOnly && expected > zEye + 1.0) {
            continue;
        }
        if (!closeOnly && expected > zEye + 12.0) {
            continue;
        }
        float resolution = 0.0;
        if (liveFy[i] > 1.0) {
            resolution = max(0.2, liveFy[i] / max(expected, 1.0) / 3.0);
        }
        float score = facing * facing * resolution;
        if (!found || score > best) {
            best = score;
            rgb = texelFetch(liveColor, LayerTexel(liveColor, uv, i), 0).rgb;
            facingOut = facing;
            rawFacingOut = rawFacing;
            resolutionOut = resolution;
            onSurfaceOut = expected <= zEye + 1.0;
            found = true;
        }
    }
    return found;
}

float SeamInteriorTex(sampler2DArray depthTex, vec2 uv, int layer, float zEye) {
    ivec2 size = textureSize(depthTex, 0).xy;
    float edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
    float edgePx = edge * float(min(size.x, size.y));
    float border = clamp(edgePx / 8.0, 0.0, 1.0);
    if (border <= 0.0) {
        return 0.0;
    }
    vec2 texel = 1.0 / vec2(size);
    for (int k = 0; k < 4; ++k) {
        vec2 off = vec2(0.0);
        if (k == 0) {
            off = vec2(4.0, 0.0);
        } else if (k == 1) {
            off = vec2(-4.0, 0.0);
        } else if (k == 2) {
            off = vec2(0.0, 4.0);
        } else {
            off = vec2(0.0, -4.0);
        }
        vec2 s = uv + off * texel;
        if (s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0) {
            return 0.0;
        }
        float nz = LiveEyeZ(texture(depthTex, vec3(s, float(layer))).r);
        if (!(nz > 0.0) || abs(nz - zEye) > 6.0) {
            return 0.0;
        }
    }
    return border;
}

float SeamInterior(vec2 uv, int cam, float zEye) {
    return SeamInteriorTex(liveDepth, uv, cam, zEye);
}

bool BlendLiveSeam(out vec3 rgb) {
    rgb = vec3(0.0);
    if (!useLiveCameras || liveCount <= 0) {
        return false;
    }
    vec3 rawN = dot(vFaceNormal, vFaceNormal) > 1e-8 ? vFaceNormal : vNormal;
    float rawLen = length(rawN);
    if (rawLen > 1e-4) {
        rawN /= rawLen;
    }
    vec3 toViewer = eyePosition - vWorld;
    float viewerLen = length(toViewer);
    vec3 viewerDir = viewerLen > 1e-3 ? toViewer / viewerLen : vec3(0.0, 0.0, 1.0);
    vec3 sum = vec3(0.0);
    float weightSum = 0.0;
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
        vec3 toDir = toCam / toLen;
        float facing = (rawLen > 1e-4) ? dot(rawN, toDir) : 1.0;
        if (facing < 0.15) {
            continue;
        }
        vec4 clip = liveVP[i] * vec4(vWorld, 1.0);
        if (clip.w <= 1e-4) {
            continue;
        }
        vec3 ndc = clip.xyz / clip.w;
        if (abs(ndc.x) > 1.0 || abs(ndc.y) > 1.0 || ndc.z < -1.0 || ndc.z > 1.0) {
            continue;
        }
        vec2 uv = ndc.xy * 0.5 + 0.5;
        float zEye = LiveEyeZ(texelFetch(liveDepth, LayerTexel(liveDepth, uv, i), 0).r);
        float expected = abs((liveView[i] * vec4(vWorld, 1.0)).z);
        if (!(zEye > 0.0) || abs(expected - zEye) > 6.0) {
            continue;
        }
        float agree = max(dot(viewerDir, toDir), 0.0);
        float weight = SeamInterior(uv, i, zEye) * facing * facing * agree * agree;
        if (weight <= 1e-4) {
            continue;
        }
        sum += texelFetch(liveColor, LayerTexel(liveColor, uv, i), 0).rgb * weight;
        weightSum += weight;
    }
    if (weightSum <= 1e-4) {
        return false;
    }
    rgb = sum / weightSum;
    return true;
}

// Empty texels take the first sample. A stored photo stays. It is replaced only
// by a more head-on, closer view of that same surface. A different depth is a
// different surface, so it is not a reason to replace the photo.
bool SideSlotIndex(vec3 n, int count, out int slot) {
    float horiz = length(n.xy);
    if (abs(n.z) > horiz || count < 1) {
        return false;
    }
    float yaw = atan(n.y, n.x);
    if (yaw < 0.0) {
        yaw += 6.28318530718;
    }
    slot = int(floor(yaw / (6.28318530718 / float(count))));
    if (slot < 0) {
        slot = 0;
    }
    if (slot >= count) {
        slot = count - 1;
    }
    return true;
}

float SideDepth(vec3 p, int slot, int count) {
    float yaw = (float(slot) + 0.5) * 6.28318530718 / float(count);
    return dot(p, vec3(cos(yaw), sin(yaw), 0.0));
}

bool SideProject(vec3 p, vec3 origin, vec3 extent, int slot, int count, out vec2 uvOut) {
    float yaw = (float(slot) + 0.5) * 6.28318530718 / float(count);
    vec3 right = vec3(-sin(yaw), cos(yaw), 0.0);
    vec3 up = vec3(0.0, 0.0, 1.0);
    vec3 halfE = extent * 0.5;
    vec3 q = p - (origin + halfE);
    float halfU = dot(abs(right), halfE);
    float halfV = dot(abs(up), halfE);
    if (halfU < 1e-3 || halfV < 1e-3) {
        return false;
    }
    float nu = dot(q, right) / (2.0 * halfU) + 0.5;
    float nv = dot(q, up) / (2.0 * halfV) + 0.5;
    if (nu < 0.0 || nv < 0.0 || nu > 1.0 || nv > 1.0) {
        return false;
    }
    uvOut = vec2(nu, nv);
    return true;
}

// The object and room photographs are sparse: every other texel is empty.
// A linear sample mixes the written pixel with that empty neighbor and the
// color slides off the surface. The texel the point projects into is the one.
ivec3 SideTexel(sampler2DArray tex, vec2 uv, int layer) {
    ivec2 size = textureSize(tex, 0).xy;
    ivec2 coord = ivec2(floor(uv * vec2(size)));
    coord = clamp(coord, ivec2(0), max(size - ivec2(1), ivec2(0)));
    return ivec3(coord, layer);
}

vec4 FetchSideColor(bool object, int layer, vec2 uv) {
    return object ? texelFetch(objectSides, SideTexel(objectSides, uv, layer), 0)
                  : texelFetch(sceneSides, SideTexel(sceneSides, uv, layer), 0);
}

// Saturated false color. Vertex color / live paste must not look like a photograph.
vec3 PhotoLayerFalseColor(int layer) {
    float h = fract(float(layer) * 0.37);
    vec3 a = vec3(1.0, 0.15, 0.15);
    vec3 b = vec3(0.15, 1.0, 0.2);
    vec3 c = vec3(0.2, 0.25, 1.0);
    if (h < 0.33) {
        return mix(a, b, h / 0.33);
    }
    if (h < 0.66) {
        return mix(b, c, (h - 0.33) / 0.33);
    }
    return mix(c, a, (h - 0.66) / 0.34);
}

vec3 PhotoDiagnosticColor() {
    vec3 idle = vec3(0.12);
    bool assigned = vPhotoLayer >= 1.0;
    int diagCode = int(vPhotoDiag + 0.5);
    int rejectCode = diagCode - 8 * int(diagCode >= 8);
    bool wasHistorical = diagCode >= 8;
    int layer = int(vPhotoLayer + 0.5) - 1;
    if (photoDiagnostic == 1) {
        return assigned ? PhotoLayerFalseColor(max(layer, 0)) : idle;
    }
    if (photoDiagnostic == 2) {
        if (!assigned) {
            return idle;
        }
        return wasHistorical ? vec3(0.2, 0.35, 1.0) : vec3(0.15, 0.85, 0.2);
    }
    if (photoDiagnostic == 3) {
        return assigned ? idle : vec3(0.9, 0.15, 0.85);
    }
    if (photoDiagnostic == 4) {
        return (!assigned && rejectCode == 1) ? vec3(0.95, 0.12, 0.12) : idle;
    }
    if (photoDiagnostic == 5) {
        return (!assigned && rejectCode == 2) ? vec3(0.95, 0.85, 0.1) : idle;
    }
    if (photoDiagnostic == 6) {
        return (!assigned && rejectCode == 3) ? vec3(0.1, 0.9, 0.9) : idle;
    }
    if (photoDiagnostic == 7) {
        return (!assigned && rejectCode == 4) ? vec3(1.0, 0.5, 0.08) : idle;
    }
    return idle;
}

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

// Same lattice, page-table, and color fetch as scene_atlas_sample.glsl.
// frameId < 0 and a missing page leave the vertex color in place.
vec3 SampleSceneAtlas(vec3 vertexColor) {
    int frameRow = int(vFrameId + 0.5);
    vec4 originRow = texelFetch(frameRecords, ivec2(0, frameRow), 0);
    vec4 tangentRow = texelFetch(frameRecords, ivec2(1, frameRow), 0);
    vec4 tableRow = texelFetch(frameRecords, ivec2(4, frameRow), 0);
    vec4 placeRow = texelFetch(frameRecords, ivec2(5, frameRow), 0);
    vec2 surface = vSurfaceM;
    float patchSize = originRow.w;
    int resolution = int(tangentRow.w + 0.5);
    ivec2 frameMinCell = ivec2(int(tableRow.x), int(tableRow.y));
    ivec2 frameTableSize = ivec2(int(tableRow.z + 0.5), int(tableRow.w + 0.5));
    ivec2 frameTableOrigin = ivec2(int(placeRow.x + 0.5), int(placeRow.y + 0.5));
    if (patchSize <= 0.0 || resolution <= 0) {
        return vertexColor;
    }
    vec2 lattice = surface / patchSize + 0.5;
    ivec2 cell = ivec2(floor(lattice));
    vec2 localUv = fract(lattice);
    ivec2 index = cell - frameMinCell;
    if (any(lessThan(index, ivec2(0))) || any(greaterThanEqual(index, frameTableSize))) {
        return vertexColor;
    }
    uint entry = texelFetch(pageTable, frameTableOrigin + index, 0).r;
    if ((entry & 0x80000000u) == 0u) {
        return vertexColor;
    }
    ivec2 origin = ivec2(int(entry >> 12) & 4095, int(entry) & 4095);
    int layer = int((entry >> 24) & 127u);
    ivec2 texel = origin + ivec2(2) + ivec2(localUv * float(resolution));
    vec4 color = texelFetch(colorPages, ivec3(texel, layer), 0);
    return color.a > 0.5 ? color.rgb : vertexColor;
}

void main()
{
    if (sideUpdate) {
        vec3 liveRgb;
        float facing = 0.0;
        float resolution = 0.0;
        float rawFacing = 0.0;
        bool onSurface = false;
        vec2 uv = gl_FragCoord.xy / max(sideSize, 1.0);
        vec4 prev = texture(sidePrev, uv);
        vec2 kept = texture(sidePrevQuality, uv).rg;
        vec3 p = sideScene == 1 ? vWorld : vCachePos;
        float mine = SideDepth(p, sideSlot, max(sideCount, 1));
        if (SampleLivePhoto(liveRgb, facing, resolution, rawFacing, onSurface, true) &&
            rawFacing >= minLiveFacing &&
            KeepBetterPhoto(rawFacing, resolution, prev, kept, mine)) {
            colour = vec4(liveRgb, mine + 2048.0);
            keptView = vec2(rawFacing, resolution);
            gl_FragDepth = 1.0 / (1.0 + ViewRank(rawFacing, resolution));
        } else {
            gl_FragDepth = 1.0;
            discard;
        }
        return;
    }
    if (cacheUpdate) {
        // The destination already holds the previous photo. A different depth stays.
        // The same surface is replaced only by a more head-on, closer view of
        // this geometric face. A flipped marching-cubes normal is not a reason
        // to write the other side of the object onto this texel.
        vec3 liveRgb;
        float facing = 0.0;
        float resolution = 0.0;
        float rawFacing = 0.0;
        bool onSurface = false;
        vec2 uv = gl_FragCoord.xy / max(cacheSize, 1.0);
        vec4 prev = texture(cachePrev, uv);
        vec2 kept = texture(cachePrevQuality, uv).rg;
        float mine = AxisValue(objectCache ? vCachePos : vWorld, cachePlane);
        if (SampleLivePhoto(liveRgb, facing, resolution, rawFacing, onSurface, true) &&
            rawFacing >= minLiveFacing &&
            KeepBetterPhoto(rawFacing, resolution, prev, kept, mine)) {
            colour = vec4(liveRgb, mine + 2048.0);
            keptView = vec2(rawFacing, resolution);
            // Several triangles can cover one texel and each one still sees the
            // previous frame. The closer, more head-on sample is the one kept.
            gl_FragDepth = 1.0 / (1.0 + ViewRank(rawFacing, resolution));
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
    if (photoDiagnostic != 0) {
        colour = vec4(PhotoDiagnosticColor(), 1.0);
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
    // A side-image hit is the color. An empty side image still uses an opaque
    // chart texel when useTexture is on. The live camera fills only a texel
    // the chart never wrote. Vertex color is last.
    bool atlasPhoto = useLiveCameras && useTexture && texColor.a >= 0.1;
    bool chartTexel = useTexture && texColor.a >= 0.1;
    vec3 heldRgb = vec3(0.0);
    bool heldPhoto = false;
    if (useSideImages && vPhotoLayer >= 1.0 && vSegment >= 0) {
        int layer = int(vPhotoLayer + 0.5) - 1;
        int id = vSegment;
        bool object = id >= 1 && id <= 15;
        vec4 stored = FetchSideColor(object, layer, TexCoord);
        heldRgb = stored.rgb;
        heldPhoto = stored.a >= 0.5;
    }
    if (heldPhoto) {
        finalColor = vec4(heldRgb, 1.0);
    } else if (useSceneAtlas && vFrameId >= 0.0) {
        finalColor = vec4(SampleSceneAtlas(vCol.rgb), 1.0);
    } else if (atlasPhoto || (useSideImages && chartTexel)) {
        finalColor = vec4(texColor.rgb, 1.0);
    } else if (useSideImages) {
        finalColor = vec4(vCol.rgb, 1.0);
    } else if (seamBlend) {
        vec3 blended = vec3(0.0);
        if (BlendLiveSeam(blended)) {
            finalColor = vec4(blended, 1.0);
        } else {
            finalColor = vec4(vCol.rgb, 1.0);
        }
    } else {
        float liveRawFacing = 0.0;
        bool onSurface = false;
        bool liveOk = SampleLivePhoto(liveRgb, liveFacing, liveResolution, liveRawFacing, onSurface, true);
        bool sceneCapture = !useLiveCameras && useTexture;
        bool cacheOk = !sceneCapture && SamplePhotoCache(cachedRgb, kept, axisPos);
        if (!liveOk) {
            bool looseOk = SampleLivePhoto(liveRgb, liveFacing, liveResolution, liveRawFacing, onSurface, false);
            if (looseOk) {
                liveOk = true;
            }
        }
        // The cache write and the screen use the same test. A later sample
        // replaces the stored photo only when it is a better view of that
        // surface. A turn is not.
        if (liveOk && cacheOk &&
            !KeepBetterPhoto(liveRawFacing, liveResolution, vec4(cachedRgb, axisPos + 2048.0), kept, axisPos)) {
            liveOk = false;
        }
        if (liveOk) {
            finalColor = vec4(liveRgb, 1.0);
        } else if (cacheOk) {
            finalColor = vec4(cachedRgb, 1.0);
        } else if (useTexture && texColor.a >= 0.1f) {
            finalColor = vec4(texColor.rgb, 1.0f);
        } else {
            finalColor = vec4(vCol.rgb, 1.0f);
        }
    }
    
    if (blackBackFaces) {
        // The normal faces the camera that measured this surface
        // (NormalOnCameraSide). A negative dot means this fragment is the
        // back of that sheet from the viewport camera. gl_FragDepth was
        // assigned above, so the black back still occludes.
        vec3 n = NormalOnCameraSide(dot(vFaceNormal, vFaceNormal) > 1e-8 ? vFaceNormal : vNormal);
        if (dot(n, eyePosition - vWorld) < 0.0) {
            finalColor = vec4(0.0, 0.0, 0.0, 1.0);
        }
    }

    // Output the color directly (unlit)
    colour = finalColor;
}

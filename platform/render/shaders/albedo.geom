#version 330 core

layout(triangles) in;
layout(triangle_strip, max_vertices = 3) out;

in vec4 vsCol[];
in vec2 vsTexCoord[];
in vec3 vsWorld[];
in vec3 vsNormal[];
in vec3 vsCachePos[];
in vec3 vsCacheNormal[];
in vec3 vsCacheEye[];
flat in int vsSegment[];
in float vsPhotoLayer[];
in float vsPhotoDiag[];
in vec2 vsSurfaceM[];
in float vsFrameId[];

out vec4 vCol;
out vec2 TexCoord;
out vec3 vWorld;
out vec3 vNormal;
out vec3 vCachePos;
out vec3 vCacheNormal;
out vec3 vCacheEye;
flat out int vSegment;
flat out float vPhotoLayer;
flat out float vPhotoDiag;
out vec2 vSurfaceM;
flat out float vFrameId;
flat out vec3 vFaceNormal;
flat out vec3 vFaceCacheNormal;

uniform bool cacheUpdate;
uniform bool objectCache;
uniform int cachePlane;
uniform vec3 cacheOrigin;
uniform vec3 cacheExtent;
uniform vec3 objectOrigin[16];
uniform vec3 objectExtent[16];
uniform bool sideUpdate;
uniform int sideCount;
uniform int sideSlot;
uniform int sideScene;
uniform int sideSegment;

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

vec3 FaceNormal(vec3 a, vec3 b, vec3 c, vec3 hint) {
    vec3 face = cross(b - a, c - a);
    if (dot(face, hint) < 0.0) {
        face = -face;
    }
    return face;
}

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

int TriangleSegment() {
    int a = vsSegment[0];
    if (vsSegment[1] != a || vsSegment[2] != a) {
        return -1;
    }
    return a;
}

void EmitOne(int i, vec4 clip, vec3 faceWorld, vec3 faceCache, int segment) {
    vCol = vsCol[i];
    TexCoord = vsTexCoord[i];
    vWorld = vsWorld[i];
    vNormal = vsNormal[i];
    vCachePos = vsCachePos[i];
    vCacheNormal = vsCacheNormal[i];
    vCacheEye = vsCacheEye[i];
    vSegment = segment;
    vPhotoLayer = vsPhotoLayer[i];
    vPhotoDiag = vsPhotoDiag[i];
    vSurfaceM = vsSurfaceM[i];
    vFrameId = vsFrameId[0];
    vFaceNormal = faceWorld;
    vFaceCacheNormal = faceCache;
    gl_Position = clip;
    EmitVertex();
}

void main() {
    vec3 hintW = vsNormal[0] + vsNormal[1] + vsNormal[2];
    vec3 hintC = vsCacheNormal[0] + vsCacheNormal[1] + vsCacheNormal[2];
    vec3 faceW = FaceNormal(vsWorld[0], vsWorld[1], vsWorld[2], hintW);
    vec3 faceC = FaceNormal(vsCachePos[0], vsCachePos[1], vsCachePos[2], hintC);
    int segment = TriangleSegment();

    if (sideUpdate) {
        int slot = 0;
        vec3 face = sideScene == 1 ? faceW : faceC;
        if (sideCount < 1 || !SideSlotIndex(face, sideCount, slot) || slot != sideSlot) {
            return;
        }
        int id = segment;
        if (id < 0) {
            return;
        }
        if (sideSegment >= 0 && id != sideSegment) {
            return;
        }
        if (sideScene == 1) {
            if (id >= 1) {
                return;
            }
        } else if (id < 1 || id > 15) {
            return;
        }
        vec3 origin = sideScene == 1 ? cacheOrigin : objectOrigin[id];
        vec3 extent = sideScene == 1 ? cacheExtent : objectExtent[id];
        vec4 clipPos[3];
        for (int i = 0; i < 3; ++i) {
            vec2 uv;
            vec3 p = sideScene == 1 ? vsWorld[i] : vsCachePos[i];
            if (!SideProject(p, origin, extent, sideSlot, sideCount, uv)) {
                return;
            }
            clipPos[i] = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
        }
        for (int i = 0; i < 3; ++i) {
            EmitOne(i, clipPos[i], faceW, faceC, id);
        }
        EndPrimitive();
        return;
    }

    if (!cacheUpdate) {
        // Display uses corner 0, matching HoldMeshFaces. Mixed 0/1 is not
        // unlabeled -1: that id would drop the assigned photograph.
        int displaySegment = vsSegment[0];
        for (int i = 0; i < 3; ++i) {
            EmitOne(i, gl_in[i].gl_Position, faceW, faceC, displaySegment);
        }
        EndPrimitive();
        return;
    }

    // One axis for the whole triangle. A vertex normal that leans off the face
    // no longer drops the section or stretches it across the atlas.
    vec3 face = objectCache ? faceC : faceW;
    if (dot(face, face) < 1e-8) {
        return;
    }
    int axis = PhotoAxis(face);
    if (axis != cachePlane) {
        return;
    }
    int id = segment;
    if (id < 0) {
        return;
    }
    if (objectCache) {
        if (id < 1 || id > 15) {
            return;
        }
    } else if (id >= 1) {
        return;
    }

    vec4 clipPos[3];
    for (int i = 0; i < 3; ++i) {
        vec2 uv;
        bool placed = objectCache
            ? PhotoCacheUvObject(vsCachePos[i], axis, id, uv)
            : PhotoCacheUv(vsWorld[i], axis, uv);
        if (!placed) {
            return;
        }
        clipPos[i] = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
    }
    for (int i = 0; i < 3; ++i) {
        EmitOne(i, clipPos[i], faceW, faceC, id);
    }
    EndPrimitive();
}

#version 330 core

layout(triangles) in;
layout(triangle_strip, max_vertices = 3) out;

in vec4 vsCol[];
in vec2 vsTexCoord[];
in vec3 vsWorld[];
in vec3 vsNormal[];
in vec3 vsCachePos[];
in vec3 vsCacheNormal[];
in float vsSegment[];

out vec4 vCol;
out vec2 TexCoord;
out vec3 vWorld;
out vec3 vNormal;
out vec3 vCachePos;
out vec3 vCacheNormal;
out float vSegment;
flat out vec3 vFaceNormal;
flat out vec3 vFaceCacheNormal;

uniform bool cacheUpdate;
uniform bool objectCache;
uniform int cachePlane;
uniform vec3 cacheOrigin;
uniform vec3 cacheExtent;
uniform vec3 objectOrigin[16];
uniform vec3 objectExtent[16];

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

void EmitOne(int i, vec4 clip, vec3 faceWorld, vec3 faceCache) {
    vCol = vsCol[i];
    TexCoord = vsTexCoord[i];
    vWorld = vsWorld[i];
    vNormal = vsNormal[i];
    vCachePos = vsCachePos[i];
    vCacheNormal = vsCacheNormal[i];
    vSegment = vsSegment[i];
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

    if (!cacheUpdate) {
        for (int i = 0; i < 3; ++i) {
            EmitOne(i, gl_in[i].gl_Position, faceW, faceC);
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
    int id = int(vsSegment[0] + 0.5);
    if (objectCache) {
        if (id < 1 || id > 15) {
            return;
        }
        if (int(vsSegment[1] + 0.5) != id || int(vsSegment[2] + 0.5) != id) {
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
        EmitOne(i, clipPos[i], faceW, faceC);
    }
    EndPrimitive();
}

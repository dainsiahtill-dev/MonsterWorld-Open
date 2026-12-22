/* MIT. Conforming six-tetrahedron subdivision of a Cartesian scalar grid.
   The wrapper owns the contiguous workspace and checks its sizes before entry.
 */
typedef unsigned int u32;
typedef struct {
  float x, y, z;
} Point;
typedef struct {
  u32 id, corner;
  float value;
  Point p;
} Node;
typedef struct {
  u32 *keys, *ids, mask, vertices, triangles;
  Point *position;
  u32 *index;
  float iso;
} Output;
static const unsigned char tetra[6][4] = {{0, 1, 3, 7}, {0, 1, 5, 7},
                                          {0, 2, 3, 7}, {0, 2, 6, 7},
                                          {0, 4, 5, 7}, {0, 4, 6, 7}};

void sample_balls(float *grid, u32 nx, u32 ny, u32 nz, float ox, float oy,
                  float oz, float sx, float sy, float sz, const float *balls,
                  u32 count, float threshold) {
  for (u32 z = 0; z < nz; ++z)
    for (u32 y = 0; y < ny; ++y)
      for (u32 x = 0; x < nx; ++x) {
        double density = 0;
        for (u32 b = 0; b < count; ++b) {
          const float *p = balls + 5 * b;
          double dx = (double)ox + x * (double)sx - p[0],
                 dy = (double)oy + y * (double)sy - p[1],
                 dz = (double)oz + z * (double)sz - p[2];
          double t = 1 - (dx * dx + dy * dy + dz * dz) / ((double)p[3] * p[3]);
          if (t > 0)
            density += p[4] * t * t * t;
        }
        grid[(z * ny + y) * nx + x] = (float)(threshold - density);
      }
}
static u32 cube_mask(const float *field, u32 start, const u32 *offset,
                     float iso) {
  u32 mask = 0;
  for (u32 i = 0; i < 8; ++i)
    mask |= (u32)(field[start + offset[i]] < iso) << i;
  return mask;
}
static void offsets(u32 *out, u32 nx, u32 ny) {
  for (u32 i = 0; i < 8; ++i)
    out[i] = (i & 1) + ((i >> 1) & 1) * nx + (i >> 2) * nx * ny;
}
u32 count_triangles(const float *field, u32 nx, u32 ny, u32 nz, float iso) {
  u32 count = 0, offset[8];
  offsets(offset, nx, ny);
  for (u32 z = 0; z + 1 < nz; ++z)
    for (u32 y = 0; y + 1 < ny; ++y)
      for (u32 x = 0; x + 1 < nx; ++x) {
        u32 mask = cube_mask(field, (z * ny + y) * nx + x, offset, iso);
        if (!mask || mask == 255)
          continue;
        for (u32 t = 0; t < 6; ++t) {
          u32 n = 0;
          for (u32 j = 0; j < 4; ++j)
            n += (mask >> tetra[t][j]) & 1;
          count += n == 2 ? 2 : (n == 1 || n == 3);
        }
      }
  return count;
}
static u32 vertex(Output *out, const Node *a, const Node *b) {
  if (a->id > b->id) {
    const Node *swap = a;
    a = b;
    b = swap;
  }
  u32 key;
  if (a->value == out->iso)
    key = 8 * a->id + 1;
  else if (b->value == out->iso)
    key = 8 * b->id + 1;
  else
    key = 8 * a->id + (a->corner ^ b->corner) + 1;
  u32 bucket = (key * 2654435761u) & out->mask;
  while (out->keys[bucket] && out->keys[bucket] != key)
    bucket = (bucket + 1) & out->mask;
  if (out->keys[bucket])
    return out->ids[bucket];
  double t = ((double)out->iso - a->value) / ((double)b->value - a->value);
  u32 id = out->vertices++;
  out->keys[bucket] = key;
  out->ids[bucket] = id;
  out->position[id] = (Point){(float)(a->p.x + t * ((double)b->p.x - a->p.x)),
                              (float)(a->p.y + t * ((double)b->p.y - a->p.y)),
                              (float)(a->p.z + t * ((double)b->p.z - a->p.z))};
  return id;
}
static void triangle(Output *out, u32 i, u32 j, u32 k, Point direction) {
  if (i == j || i == k || j == k)
    return;
  Point a = out->position[i], b = out->position[j], c = out->position[k];
  double x = (double)b.x - a.x, y = (double)b.y - a.y, z = (double)b.z - a.z;
  double u = (double)c.x - a.x, v = (double)c.y - a.y, w = (double)c.z - a.z;
  double facing = (y * w - z * v) * direction.x +
                  (z * u - x * w) * direction.y + (x * v - y * u) * direction.z;
  if (facing == 0)
    return;
  u32 *face = out->index + 3 * out->triangles++;
  face[0] = i;
  face[1] = facing > 0 ? j : k;
  face[2] = facing > 0 ? k : j;
}
void polygonize(const float *field, u32 nx, u32 ny, u32 nz, float iso, float ox,
                float oy, float oz, float sx, float sy, float sz, u32 *keys,
                u32 *ids, u32 mask, Point *pos, u32 *indices, u32 *counts) {
  Output out = {keys, ids, mask, 0, 0, pos, indices, iso};
  u32 offset[8];
  offsets(offset, nx, ny);
  for (u32 z = 0; z + 1 < nz; ++z)
    for (u32 y = 0; y + 1 < ny; ++y)
      for (u32 x = 0; x + 1 < nx; ++x) {
        u32 start = (z * ny + y) * nx + x,
            code = cube_mask(field, start, offset, iso);
        if (!code || code == 255)
          continue;
        Node nodes[8];
        for (u32 i = 0; i < 8; ++i)
          nodes[i] =
              (Node){start + offset[i],
                     i,
                     field[start + offset[i]],
                     {ox + (x + (i & 1)) * sx, oy + (y + ((i >> 1) & 1)) * sy,
                      oz + (z + (i >> 2)) * sz}};
        for (u32 t = 0; t < 6; ++t) {
          const Node *in[4], *outside[4];
          u32 n = 0, m = 0;
          for (u32 j = 0; j < 4; ++j) {
            const Node *p = nodes + tetra[t][j];
            if (p->value < iso)
              in[n++] = p;
            else
              outside[m++] = p;
          }
          if (!n || !m)
            continue;
          Point d = {outside[0]->p.x - in[0]->p.x, outside[0]->p.y - in[0]->p.y,
                     outside[0]->p.z - in[0]->p.z};
          if (n == 2) {
            u32 a = vertex(&out, in[0], outside[0]),
                b = vertex(&out, in[0], outside[1]),
                c = vertex(&out, in[1], outside[1]),
                e = vertex(&out, in[1], outside[0]);
            triangle(&out, a, b, c, d);
            triangle(&out, a, c, e, d);
          } else {
            const Node **three = n == 1 ? outside : in;
            const Node *one = n == 1 ? in[0] : outside[0];
            u32 a = vertex(&out, one, three[0]),
                b = vertex(&out, one, three[1]),
                c = vertex(&out, one, three[2]);
            triangle(&out, a, b, c, d);
          }
        }
      }
  /* Level vertices reached only by zero-area triangles need no output slot. */
  for (u32 i = 0; i < out.vertices; i++)
    keys[i] = 0;
  for (u32 i = 0; i < 3 * out.triangles; i++)
    keys[indices[i]] = 1;
  u32 used = 0;
  for (u32 i = 0; i < out.vertices; i++)
    if (keys[i]) {
      keys[i] = used;
      pos[used++] = pos[i];
    }
  for (u32 i = 0; i < 3 * out.triangles; i++)
    indices[i] = keys[indices[i]];
  counts[0] = used;
  counts[1] = out.triangles;
}

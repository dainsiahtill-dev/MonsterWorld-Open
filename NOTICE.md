# Rights and sources

MonsterWorld Open is an independent distribution of the procedural editor. The project code and original examples are supplied under the [MIT license](./LICENSE). Copyright notices in individual modules remain in force.

## What ships

| Path | Source and scope |
| --- | --- |
| `apps/creature-creator` | The public editor, its character designs, parametric geometry, UI and controls. The procedural Web Audio engine is adapted from the MonsterWorld editor. |
| `packages` | Selected MonsterWorld math, surface, animation, export, document and rendering modules. Retain the nested MIT licenses when separating packages. |
| `public/organs` | Six self-contained Blender exports from the MonsterWorld field organ collection. Each contains a single organ with its own mesh and material slots. |
| `public/valley` | Four sample environment textures from the MonsterWorld valley studies. The source illustrations were made with OpenAI image generation, then arranged and encoded for rendering. |
| `public/sprig.svg`, `docs/editor.jpg`, `examples` | Project icon, editor capture and editable examples. |

The project license applies to the example assets only to the extent the contributors hold the relevant rights. It grants no rights in third-party brands or an endorsement by any contributor. No proprietary game archive, prerecorded motion library, production deployment configuration or original game save is required.

Three.js is provided by the package manager. Its loaders and exporter are used by the editor. The optional document compiler uses the fflate module distributed with Three.js. Their notices accompany the static build in [THIRD_PARTY_NOTICES.txt](./public/THIRD_PARTY_NOTICES.txt). Development tools and their transitive dependencies retain their own licenses.

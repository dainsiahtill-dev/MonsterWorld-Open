# MonsterWorld Open

**给一只小兽装上八条腿，它跑起来会不会打结？**

这是一个可以直接运行的三维生物创造器。改变体型、换上器官，放慢速度看它如何交替迈步。画面和动作都在本机生成。无需账号、游戏客户端或在线模型服务。

A small, self-contained Three.js creature editor. Change a body, test a gait and take the editable design home. The interface is in Simplified Chinese.

![公开版编辑器实拍](docs/editor.jpg)

## 开始

使用 Node.js 22.21 或更高版本、pnpm 10.28 和支持 WebGL 2 的浏览器。在项目根目录执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开 [生物创造器](http://127.0.0.1:3018/)。调好视角再按空格可停下或试走。开发服务默认仅监听本机。

## 先玩三个实验

| 实验 | 载入作品 | 观察方法 |
| --- | --- | --- |
| 八足会打结吗 | [八足柿柿](examples/octo.json) | 打开骨架，切到 0.5 倍速，绕到侧面看两组脚何时交接。 |
| 长短腿 | [歪脖薄荷](examples/uneven.json) | 正面观察，把“左右腿差”从正值拉到负值，比较肩膀倾斜方向。 |
| 会跑的鱼 | [潮汐鹿](examples/tide.json) | 转到背面观察褶帆、羽枝鳃和燕尾鳍，再逐个卸下。 |

点击右上角“导入”并选择 `examples` 中的作品 JSON。也可直接打开 [八足样本](http://127.0.0.1:3018/?sample=1)、[双足样本](http://127.0.0.1:3018/?sample=2) 或 [六足样本](http://127.0.0.1:3018/?sample=3)。

- 拖动空白处旋转镜头。滚轮或双指缩放。按住 Shift 拖动可优先旋转。
- 在躯干上上下拖动调节站高。体型面板提供 1、2、4、6、8 足，以及体长、腿长、抬头、站距、左右腿差和步幅。
- 点击器官或从面板拖进视窗会装到对应解剖位置。再点一次即可卸下。共 11 类，包括 6 件 Blender 器官。相互排斥的同位置器官会替换。
- 涂装提供六套配色和四种花纹。支持撤销、重做、变异、骨架显示、音效与拍照。

## 保存和分享

| 选项 | 得到什么 |
| --- | --- |
| 作品 JSON | 工坊可再次导入的完整设计参数。当前作品也会保存在浏览器本地。 |
| LifeGenome | 面向开发者的 Z 向上骨架、器官语义和体色交换文档，仅导出。 |
| 模型 GLB | 当前姿态的几何与材质快照。动作求解器保留在代码中。 |
| 复制造物链接 | 由地址片段携带参数。其他人需要能访问相同的部署地址。本机回环地址只在本机有效。 |

## 工作原理

1. [体型与步态参数](apps/creature-creator/src/design.ts)根据足数生成相位，计算每条腿的落点和膝盖。骨架线显示同一个求解结果。
2. [连续表面](apps/creature-creator/src/skin.ts)用平滑并集合并六个椭球，用 Surface Nets 提取网格。头颈通过双四元数蒙皮随转头联动。拖动时先使用形变预览，松手后重算必要的表面。
3. [器官](apps/creature-creator/src/anatomy.ts)由参数化截面与独立 GLB 组成。接缝方向、翼面起伏、尾部摆动以及眨眼都可以修改。
4. [涂装](packages/engine-skinpaint/src/palette/turing-pattern.ts)包含 Gray–Scott 反应扩散计算。体色和花纹随顶点变形。
5. [动作](apps/creature-creator/src/creature.ts)在局部坐标里求解双骨 IK，并用移动地面演示步态。采用解析运动学，极端比例可能碰撞。翅膀目前只展示振翅动作，未模拟升力。

本仓库包含可单独研究的 `dqs-ik-gait`、`wasm-implicit-mesh`、`fur-and-scars`、`webgl-manifold-paint`、`zero-gc-ecs-bvh` 和 `life-protocol` 源码。应用按需引用，未启用的模块不会自动进入前端构建。这是独立公开版，采用原创示例和专用入口，未包含完整游戏、历史兼容加载器及全部商业素材。

## 构建和验证

```sh
pnpm test
pnpm run audit
pnpm run build
pnpm preview
```

生产页面位于 `dist/`，可以用普通静态服务器托管。预览地址为 [127.0.0.1:4018](http://127.0.0.1:4018/)。可用 `?cinema=1` 打开无界面取景模式，详见 [取景与脚本](docs/camera.md)。

可选的隐式场内核附 C 源文件与可运行的 WebAssembly。安装带 wasm32 后端的 Clang 或 Zig 后，执行 `node packages/wasm-implicit-mesh/scripts/kernel.mjs --compile`，随后不带参数再执行一次生成字节模块。可用 `node tools/wasm.mjs` 核对。

[MIT 许可](LICENSE) · [素材与第三方说明](NOTICE.md) · [参与开发](CONTRIBUTING.md)

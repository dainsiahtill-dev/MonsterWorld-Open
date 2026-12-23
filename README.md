# MonsterWorld Open

**给一只岔枝领鹿再加四条腿，它还能走稳吗？**

这是一个可以在浏览器中直接编辑和观察的 3D 生物创造器。图鉴可以直接修改 201 只原生生物的脊柱与体型，其中 137 只还能成对增减支撑足。可以换件、试动作、画体表，在头部特写下观察眼睛和毛流。自由塑形可以从隐式场开始创造新身体，改变腿数、体型和生长阶段。两个入口共用动作曲线、GPU 双四元数蒙皮、体表画笔与光照。

![八足岔枝领鹿的可编辑脊柱与足点](docs/native-editor.jpg)

## 在本机启动

需要 Node.js 22.21 或更高版本、pnpm 10.28 与支持 WebGL 2 的浏览器。在根目录运行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开 [图鉴](http://127.0.0.1:3018/) 或 [自由塑形](http://127.0.0.1:3018/?diy=1)。拖动视窗旋转，滚轮或双指缩放。作品数据保存在本机。

[生物演算室](http://127.0.0.1:3018/?math=1) 可以在同一帧切换骨架、步态和皮肤权重。试试[八足鹿的 50 秒实机演示](http://127.0.0.1:3018/?math=1&film=1&clean=1)，或打开[自由塑形的隐式场剖面](http://127.0.0.1:3018/?math=1&species=DIY&view=field&legs=4)。详见[九种视图与操作](docs/math-room.md)。

## 用图鉴里的怪兽做实验

1. 打开 [八足岔枝领鹿](http://127.0.0.1:3018/?species=C001&panel=shape&legs=8)。把「躯干长度」调到 132%，拖动金色脊柱点改变背线，再拖动青色足点改变落脚位置。点「试走」观察蹄子，点「继续调整」或「撤销」。也可以直接导入 [八足鹿作品](examples/atlas-deer.json)。
2. 打开 [四足玉瓷甲蛛](http://127.0.0.1:3018/?species=F015&panel=shape&legs=4)。转到俯视，在四足和八足之间切换，比较腿根和支撑范围。
3. 打开 [弓弦长跗蝗的复眼](http://127.0.0.1:3018/?species=N052&portrait=1) 或 [火山口袋鹈鹕的长喙](http://127.0.0.1:3018/?species=N093&portrait=1)。双击身体可以跟拍局部，点「返回全身」退出。

## 换件与自由塑形

1. 打开 [岔枝领鹿](http://127.0.0.1:3018/?species=C001)，在「零件」选分枝鹿角。将替换来源改成折电冠羊的盘曲雷角，切到「动作」查看顶撞。试着停在半途，把末端大小从 0.8 调至 1.2。
2. 打开 [玉瓷甲蛛](http://127.0.0.1:3018/?species=F015)，选行走，在动作面板打开骨架，拖动进度条。对比 [扇贝寄居蟹](http://127.0.0.1:3018/?species=F022) 的落足顺序。每条腿以自身关节链求解，足趾不会被重复计作一条腿。
3. 在图鉴选择角、耳、翼、尾或背部器官，点「带到自由塑形」。在体型面板切换单足至八足，改变左右腿差，再打开骨架或线框查看肢根。也可以直接试 [八足样本](http://127.0.0.1:3018/?sample=1) 或 [带分枝鹿角的工坊](http://127.0.0.1:3018/?diy=1&organ=C001/K02)。

![八足与图鉴零件](docs/editor.jpg)

## 操作和边界

| 功能 | 图鉴 | 自由塑形 |
| --- | --- | --- |
| 身体 | 10 个脊柱点、躯干长宽。已有成对支撑链的体型支持调站高、站距及 2、4、6、8 足 | 实时隐式场生成躯干、头、腿、足和趾。支持 1、2、4、6、8 足 |
| 器官 | 按类型及安装位数量匹配，保留左右对称。眼睛和口器可替换 | 11 个基础选项，另有 86 种图鉴器官的 368 个来源选项 |
| 动作 | 呼吸、行走、奔跑、招牌动作及 24 个中性动作 | 多足步态、24 个中性动作、二阶弹簧跟随 |
| 涂装 | 原生体色、三平面纹理、叠色、毛流、曲面画笔 | 六种底色、四种花纹、短绒与曲面画笔 |
| 调试 | 试走、撤销与重做、骨架、线框、局部跟拍 | 拖躯干调站高，按 Shift 拖动视角，支持骨架、线框、撤销与重做 |
| 生长与遗传 | 保存当前改装体型 | 预览四阶段异速生长，可与样本组合性状生成后代 |

在涂装页切换山谷与棚拍，比较原色、水粉、淡彩和干刷。进入绘制后在皮肤上画线，或选爪印、切痕、闪电、霜裂、灼痕和年轮。按住 Shift 拖动可以换观察角度。

图鉴的 286 种零件分布在 2,972 个安装位。符合独立几何、无下级依赖和单件或双侧匹配条件的有 155 种、1,143 个安装位。其余结构继续保留在宿主上。在图鉴中改变足数会重建原生肢根、骨链与落足顺序。「带到自由塑形」只转移所选器官。极限改装时编辑器会标明限幅或避让，仍有明显干涉的换装会保留原件。具体范围见[原生骨架验收记录](docs/native-rig.md)。

## 保存、读取和分享

- 在当前入口用「保存」得到可再次编辑的 JSON。图鉴作品包含骨架、足数、器官与体表。图鉴切换生物之前应先保存想保留的改装。自由塑形有本地自动存档。
- 「拍照」会在 PNG 附加块写入当前作品。可以在同一入口导入原始 PNG。社交平台重新编码后可能丢失作品信息，长期保存建议同时留 JSON。
- 模型 GLB 导出当前静态姿态和顶点颜色。程序化动作、运行时材质和调试辅助线不包含在 GLB 里。
- 自由塑形另可导出 LifeGenome，以及携带作品参数的链接。链接需要接收方能访问同一服务。示例作品位于 [examples](examples)。

## 代码和验证

| 方向 | 核心实现 |
| --- | --- |
| 身体与骨架 | [隐式场和权重](apps/creature-creator/src/field.ts)、[多足 IK](apps/creature-creator/src/creature.ts)、[实时动作](apps/creature-creator/src/motion.ts) |
| 原生改造 | [骨架调整](packages/creature-runtime/src/structure.ts)、[腿根重建](packages/creature-runtime/src/limbs.ts)、[连续表面](packages/creature-runtime/src/tissue.ts)、[干涉检查](packages/creature-runtime/src/clearance.ts) |
| 图鉴组装 | [文档解码](packages/creature-runtime/src/CreatureDocument.ts)、[器官移植](packages/creature-runtime/src/sockets.ts)、[体表安装](apps/creature-creator/src/graft.ts) |
| 动作与渲染 | [动作采样](packages/creature-runtime/src/actors.ts)、[DQS](packages/creature-runtime/src/skin.ts)、[光照](packages/creature-runtime/src/valley.ts) |
| 体表 | [毛流](packages/creature-runtime/src/fur.ts)、[曲面画笔](packages/creature-runtime/src/brush.ts)、[涂装和笔迹重投影](apps/creature-creator/src/skin.ts) |

```sh
pnpm run verify
pnpm run verify:rig
pnpm run build
pnpm preview
```

生产构建位于 `dist/`，预览地址为 [127.0.0.1:4018](http://127.0.0.1:4018/)。完整图鉴资源包约 296 MiB，按当前生物读取文档和共享零件。开发服务仅监听本机。WebAssembly 内核已随附，`node tools/wasm.mjs` 可检查字节一致性。

[原生骨架与特写](docs/native-rig.md) · [初版验收记录](docs/verification.md) · [调试取景](docs/camera.md) · [代码许可](LICENSE) · [素材范围](NOTICE.md) · [参与开发](CONTRIBUTING.md)

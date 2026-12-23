# MonsterWorld Open · 生物创造器

**给鹿再装四条腿，还能用原来的动作走路吗？** 左边是四足岔枝领鹿，右边是把躯干拉到 132%、再加两对腿的同一只鹿。留意新加的两对蹄子如何交替抬起。

![岔枝领鹿同机位步行对照，左侧四足 39 根骨骼，右侧八足 55 根骨骼](docs/gait-compare.webp)

MonsterWorld Open 是一个在浏览器里运行的 3D 生物编辑器。你可以从 **201 种生物**中挑一只改造，也可以从零生成身体、装上器官、在皮肤上画花纹。带着作品去试演场跑一圈，再到演算室拆解步态、骨链和蒙皮权重。

编辑器代码按 [MIT](LICENSE) 免费开源。使用 TypeScript、Three.js、WebGL 2 和 WebAssembly，无需安装 Unity、Cocos 或 Unreal Engine。模型和图片的使用范围见 [NOTICE.md](NOTICE.md)。

[本机启动](#本机启动) · [改造八足鹿](#改造八足鹿) · [捏出星斑兔狐](#捏出星斑兔狐) · [自由塑形与生长](#自由塑形与生长) · [试演场](#试演场) · [演算室](#演算室) · [源码与验证](#源码与验证)

## 本机启动

准备 Git、Node.js **22.21.0 或更高版本**、pnpm **10.28.0**，以及支持 WebGL 2 的浏览器。首次克隆会带上完整图鉴，运行时按需加载当前生物和共享零件。

```sh
git clone https://github.com/dainsiahtill-dev/MonsterWorld-Open.git
cd MonsterWorld-Open
pnpm install --frozen-lockfile
pnpm dev
```

保留运行中的终端。下文的实机链接连接你自己的 `127.0.0.1:3018`，启动后再点。

| 想先试什么 | 入口 | 第一件事 |
| --- | --- | --- |
| 接着改一只现成生物 | [图鉴](http://127.0.0.1:3018/) | 用编号、名字或零件名搜索，选中后点「骨架」 |
| 从身体参数开始捏 | [自由塑形](http://127.0.0.1:3018/?diy=1) | 把足数从 4 改成 1，再试 8，观察着地方式 |
| 看懂运动原理 | [生物演算室](http://127.0.0.1:3018/?math=1) | 按空格暂停，用方向键逐步看，用数字键切换图层 |
| 先看一遍完整过程 | [50 秒实时演示](http://127.0.0.1:3018/?math=1&film=1&clean=1) | 按 `H` 显示控件，拖时间轴回看换足瞬间 |

> **从视频来的读者**可以直接导入仓库里的作品。在图鉴中打开 [八足鹿 JSON](examples/atlas-deer.json) 或 [星斑兔狐原图](docs/star-fox.png)，在自由塑形中打开 [鹿角翼兽 JSON](examples/winged-fawn.json)。点击对应页面的「导入」，选择克隆到本机的文件。

## 改造八足鹿

201 种生物都能调整脊柱和躯干，其中 **137 种**有成对支撑足链，可在 2、4、6、8 足之间切换。其余 64 种暂不支持成对改足。

打开 [C001 的骨架面板](http://127.0.0.1:3018/?species=C001&panel=shape&legs=8)，把「躯干长度」调到 **132%**。切到「俯视」，把第三对青色足点稍微向外拖，给中间两对蹄子留出空间。点「试走」，从侧面看抬脚，从正面看左右间距。

![八足鹿的骨架面板，左侧可调躯干长度和站距，右侧金色点控制背线，青色点控制落脚位置](docs/native-editor.jpg)

| 手落在哪里 | 操作 | 观察什么 |
| --- | --- | --- |
| 金色脊柱点 | 拖动改背线，悬停滚轮调粗细 | 切换单点微调、铰链弯曲、弹簧联动，比较相邻椎节 |
| 躯干表面 | 避开控制点，上下或前后拖动 | 身体相对支撑足的位置改变。点「归位躯干」复位 |
| 脊柱首尾与节间 | 拖端锥延伸，双击插节，按住 `Alt` 点击删节 | 初始有 10 个控制点，可在 3 至 18 节内调整。足根附近有删节保护 |
| 青色足点和关节点 | 移动足位，分别调节大腿、小腿和肌肉粗细 | 在「肢干与掌/足分离」里单独换掌足，检查膝踝和脚底 |
| 视窗 | 按住 `Shift` 拖动旋转，滚轮或双指缩放 | 点「继续调整」返回编辑。用 `Ctrl/Cmd + Z` 撤销 |

**反过来试一次。** 打开 [只留四足的玉瓷甲蛛](http://127.0.0.1:3018/?species=F015&panel=shape&legs=4)，再切回八足。看移除肢体的位置如何补面，打开「动作 → 线框」观察腿根。想比较两种重建方式，回到原始骨架，切换「隐式场体表」。常规比例调整沿原生网格变形，改变脊柱拓扑或启用隐式体表时，编辑器会沿脊柱曲线重建身体，再把器官接回去。

## 捏出星斑兔狐

从 [F013 扇耳沙狐](http://127.0.0.1:3018/?species=F013&panel=organs) 出发。在「零件 → 独立零件」里选原件，再改「替换来源」和「末端大小」。下面三张图使用相同的机位与动作时刻。

| 原生沙狐 | 换上兔耳、圆瞳和门牙 | 换尾、调色、画星斑 |
| :---: | :---: | :---: |
| ![原生沙狐，扇面耳和扇毛尾](docs/sand-fox.jpg) | ![换装后长耳、圆瞳和门牙的近景](docs/rabbit-ears.jpg) | ![星斑兔狐，可在图鉴导入这张原始 PNG](docs/star-fox.png) |

| 原件 | 供体与零件 | 末端倍率 |
| --- | --- | ---: |
| 扇面大耳 `S06` | 蜜耳跳兔 · 长羽耳 `F001/S08` | 1.27 |
| 圆瞳眼 `V01` | 碧翅叶狐 · 圆瞳眼 `F003/V01` | 1.03 |
| 扣合犬齿 `M04` | 蜜耳跳兔 · 双凿门齿 `F001/M03` | 1.04 |
| 扇毛尾 `T03` | 团团鹿 · 短穗尾 `N001/T01` | 1.40 |

1. 把躯干长度调到 109%，站立高度调到 112%。打开「头部特写」，检查眼窝与门牙。
2. 在「涂装」用 `#125f99` 叠色，强度 45%。把多层涂装的区域设为躯干，底层用 `#134194`，加一层淡雀斑。
3. 用 `#fff1a5` 柔边画笔在侧背点出大小不同的星斑。关闭画笔，切到奔跑，观察花纹是否跟着皮肤移动。
4. 切换「山谷 / 棚拍」看同一花纹在两种光照下的明暗。再试原色、水粉、淡彩、干刷，或在「毛发梳流与样式」里调毛长、密度和聚束感。

**右图也是一份存档。** 直接导入仓库里的 `docs/star-fox.png`，能恢复 4 组替换和 9 笔星斑。展开 [同一作品的 JSON](examples/star-fox.json)，可以对照 `edits`、`skinLayers` 和 `strokes`。同一个 `V01` 编号也会保留具体供体。

要看细节，可以打开 [弓弦长跗蝗的复眼](http://127.0.0.1:3018/?species=N052&portrait=1) 或 [火山口袋鹈鹕的长喙](http://127.0.0.1:3018/?species=N093&portrait=1)。退出骨架编辑和绘制后，双击模型表面跟拍局部，点「返回全身」退出。

### 286 种零件怎么装

图鉴的 [索引](public/species/index.json) 记录了 **201 种生物、286 种零件、2,972 个安装位**。先看你想改变哪一部分，再选入口。

| 类别 | 数量 | 装配方式 |
| --- | ---: | --- |
| 躯干 `B` | 36 | 图鉴选「躯干原型」重建身体。自由塑形用「套用躯干」取得体长、站距等比例 |
| 头部 `H` | 19 | 用「头部替换」迁移眼、口、角、耳，再检查头部大小 |
| 肢端 `L` | 36 | 在「骨架」选肢体对。脚掌配下肢，手掌配上肢，通用掌足可两用。可通过「加一对上肢」单独装手掌 |
| 其余体表器官 | 195 | 在「自由体表拖放」中搜索编号，拖到皮肤选点。用「镜像 / 单侧」决定左右安装方式 |

图鉴里有两个容易混淆的数字，分别回答不同的问题。

- **哪些可以拖到皮肤上？**「自由体表拖放」列出 214 种，包含上表的 195 种器官和 19 种头部。躯干原型和肢端有各自的入口。
- **哪些可以原位替换？**「独立零件」按原生安装位的类型和数量匹配，覆盖 155 种、1,143 个位置。试把 `C001/K02` 换成折电冠羊的盘曲雷角 `C019/K04`。出现干涉提示时，先缩小末端或恢复原件，再试动作。

自由放置的零件选中后，拖青球旋转、橙锥调形、绿块缩放。按住 `Alt` 拖动可复制连在一起的零件，拖到空白处会移除。对支持转移的器官，点「带到自由塑形」只传递选中的器官。

## 自由塑形与生长

在「自由塑形」中，上下拖动躯干可以调站高，拖空白处旋转视角。进「器官」选择图鉴来源，或从基础器官中选择并试装。

导入 [鹿角翼兽](examples/winged-fawn.json)，依次切换「幼崽、亚成、成体、古兽」。下图保持了同一机位与步态时刻，比较鹿角、翼展和头身比例各自的变化。

![同一只鹿角翼兽的四个生长阶段，从幼崽到古兽，鹿角和翅膀逐渐展开](docs/growth.jpg)

| 对照实验 | 操作 | 建议看的位置 |
| --- | --- | --- |
| 单足能走吗 | 打开 [八足样本](http://127.0.0.1:3018/?sample=1)，切换 1、2、4、6、8 足 | 单足腾空、双足交替、多足分组落脚 |
| 左右腿差多少 | 导入 [长短腿样本](examples/uneven.json)，将「左右腿差」从 0.27 拖回 0 | 正面看身体侧倾，侧面看膝盖弯曲 |
| 身体拉长后如何支撑 | 导入 [八足柿柿](examples/octo.json)，先只调体长，再调站距 | 打开骨架和线框，观察腿根与足端的位置 |
| 器官如何遗传 | 导入 [潮汐鹿](examples/tide.json)，选择另一个亲本，点「生成后代」 | 比较足数、体色、器官组合和代数。生成前可先保存亲本 |

## 试演场

图鉴和自由塑形顶部都有「试演场」。点击地面让生物走向目标，按 `W A S D` 控制方向，按住 `Shift` 冲刺。开启「自由巡游」后试试口哨、战吼、起舞，点「返回编辑」继续修改。

下面四只生物都在播放 `dance`，取各自动作时长的 **48%**。把视线从头移到前肢，看同一个动作怎样适配不同的支撑结构。

![起舞动作同相位对照，依次是四足鹿、双足鹰、六足蚁和八足蟹](docs/motion-atlas.jpg)

[岔枝领鹿](http://127.0.0.1:3018/?species=C001&panel=motion&action=dance) · [雷翼鹰王](http://127.0.0.1:3018/?species=C029&panel=motion&action=dance) · [鸣节鼓腹蚁](http://127.0.0.1:3018/?species=C006&panel=motion&action=dance) · [四锚崖蟹](http://127.0.0.1:3018/?species=C018&panel=motion&action=dance)

图鉴每只生物有呼吸、行走、奔跑和招牌动作 4 条原生轨道。另有 **24 个中性动作** 由程序生成，按体型重定向。试试 [没有步足的七簇囊母](http://127.0.0.1:3018/?math=1&species=C008&view=gait&action=dance)，演算室会显示动作周期。

## 演算室

点下面的视图名可以打开对应实验。先暂停，再切图层，避免把姿态变化误认为网格差异。按 `←`、`→` 步进，按 `1` 到 `9` 切换视图。[九种视图的读图方法](docs/math-room.md) 也列出了每个图层的数据来源。

| [步态相位 · 八足鹿](http://127.0.0.1:3018/?math=1&species=C001&legs=8&view=gait&pause=1&time=0.32) | [逆向运动学 · 四足造物](http://127.0.0.1:3018/?math=1&species=DIY&legs=4&view=ik&pause=1&time=0.32) |
| :---: | :---: |
| ![同侧三条同源足链的相位分别为零、八和十六](docs/math-gait.jpg) | ![两段腿骨、膝关节夹角和足端目标](docs/math-ik.jpg) |

**八足鹿为什么不会同时抬起所有蹄子？** C001 的行走轨道跨 3 个周期，共 72 个采样点。每周期 24 点，同侧选一条原有足链和两条新增链，按三等份错开，得到 `0 / 8 / 16` 的采样偏移。另一条原生足链保留自己的节奏。四足、六足、八足的骨骼数依次为 **39、47、55**。[查看生成足链的代码](packages/creature-runtime/src/limbs.ts)

**怎么让脚踩到目标点？** 自由塑形先算脚在支撑相和摆动相的目标，再由两段骨长和弯曲方向解出膝盖位置。切换 [较低站姿](http://127.0.0.1:3018/?math=1&species=DIY&legs=4&view=ik&height=0.79&pause=1&time=0.32) 和 [较高站姿](http://127.0.0.1:3018/?math=1&species=DIY&legs=4&view=ik&height=1.29&pause=1&time=0.32)，比较同一时刻的夹角。图鉴的关节视图量取当前骨链的实际角度。[查看两段 IK](packages/engine-math/src/IKSolvers.ts)

| [隐式场剖面 · 自由塑形](http://127.0.0.1:3018/?math=1&species=DIY&legs=4&view=field&slice=0.48&pause=1) | [皮肤权重 · 扇耳沙狐](http://127.0.0.1:3018/?math=1&species=F013&view=weights&pause=1&time=0.32) |
| :---: | :---: |
| ![剖面浅色轮廓为零等值线，穿过躯干与腿根](docs/math-field.jpg) | ![点选沙狐背部后，两根骨骼的影响在该点分别为 88.2% 和 11.8%](docs/math-weights.jpg) |

**腿根怎样和躯干连成一张皮？** 在剖面里点「扫描」。自由塑形将躯干、头、腿、足、趾写进同一个标量场，浅色轮廓对应 `F(x, y, z) = 0`。切到 [三角网格](http://127.0.0.1:3018/?math=1&species=DIY&legs=4&view=mesh) 即可看提取结果。剖面展示自由塑形的绑定姿态，从图鉴进入该视图时会临时切换样本。

**星斑怎么跟着皮肤走？** 点 [曲面追踪](http://127.0.0.1:3018/?math=1&species=F013&view=focus) 中的背部。拾取时记录命中的三角形和重心坐标，每帧用三个顶点的新位置还原选点。画笔沿相连的边展开笔迹，能越过纹理接缝，也能避免同时画到屏幕里重叠的另一条腿。

## 保存与分享

| 想留下什么 | 选择 | 再次打开时要注意 |
| --- | --- | --- |
| 可继续修改的作品 | 保存 → 作品 JSON | 用对应编辑器导入。图鉴切换生物前先保存，自由塑形会在当前浏览器本地存档 |
| 带配方的照片 | 图鉴或自由塑形 → 拍照 | 原始 PNG 的 `mwED` 数据块包含作品。社交平台压图可能移除它，建议同时留 JSON |
| 演算室里的图解 | 演算室 → 相机 | 只保存可视化画面，不能恢复作品 |
| 当前姿态的模型 | 保存 → GLB | 静态几何和顶点色。程序化动作、运行时材质和调试线需要在编辑器中查看 |
| 传递自由塑形参数 | 保存 → 复制造物链接或 LifeGenome | 接收者需要能访问同一站点。本机回环地址仅在自己的电脑上有效 |

## 源码与验证

### 用一段代码找零件

启动开发服务后，在图鉴页的浏览器控制台运行下面的代码。它会列出索引中提供分枝鹿角独立安装位的 5 种生物。把 `K02` 改成 `S08` 可以查长羽耳。

```js
const catalog = await fetch('./species/index.json').then(response => response.json())
const part = 'K02'
console.table(catalog.actors
  .filter(actor => actor.sockets[part])
  .map(({ id, name, sockets }) => ({ id, name, part, slots: sockets[part] })))
```

### 从骨架到画面

| 要改的行为 | 建议从这里读 |
| --- | --- |
| 读取一个生物文档，复用多个器官 | [文档解码](packages/creature-runtime/src/CreatureDocument.ts) → [加载与缓存](packages/creature-runtime/src/actors.ts) → [零件分类](packages/creature-runtime/src/part-catalog.ts) |
| 移动椎节、换头、重建腿根 | [脊柱控制](packages/creature-runtime/src/spine-graph.ts) → [重建选择](packages/creature-runtime/src/structure.ts) → [混合隐式体表](packages/creature-runtime/src/hybrid-body.ts) · [头部迁移](packages/creature-runtime/src/head-swap.ts) |
| 零件贴体与避让 | [表面命中和中线吸附](packages/creature-runtime/src/surface-snap.ts) · [安装关系](packages/creature-runtime/src/free-mount.ts) · [掌足兼容](packages/creature-runtime/src/limb-taxonomy.ts) · [干涉检查](packages/creature-runtime/src/clearance.ts) |
| 用参数生成身体 | [场函数与权重](apps/creature-creator/src/field.ts) → [网格提取](packages/wasm-implicit-mesh/src/ImplicitMesher.ts) → [WASM 对应的 C 源码](packages/wasm-implicit-mesh/native/implicit.c) |
| 让不同体型做同一个动作 | [中性动作曲线](packages/creature-runtime/src/ProceduralNeutralClips.ts) · [骨链分析](packages/creature-runtime/src/NeutralRigAnalyzer.ts) · [姿态求解](packages/creature-runtime/src/NeutralPoseSolver.ts) · [多足步态](packages/engine-math/src/Gait.ts) |
| 将骨骼变换传给显卡 | [双四元数打包](packages/creature-runtime/src/TrueDqsPacker.ts) → [GPU 蒙皮](packages/creature-runtime/src/skin.ts)。每骨占两个 RGBA 浮点纹素，每个顶点最多混合 4 根骨骼 |
| 画花纹、改毛流、换光照 | [曲面画笔](packages/creature-runtime/src/brush.ts) · [分层涂装](packages/creature-runtime/src/skinpaint-layers.ts) · [毛束](packages/creature-runtime/src/fur.ts) · [山谷光照](packages/creature-runtime/src/valley.ts) |
| 操作造物与调试镜头 | [试演场](apps/creature-creator/src/test-drive.ts) · [演算室](apps/creature-creator/src/math/room.ts) · [按帧取景示例](docs/camera.md) · [PNG 作品读写](apps/creature-creator/src/card.ts) |

在编辑器按 `F3` 可以看帧时间、绘制次数和三角面数。在图鉴打开「引擎」，固定生物、机位和动作，比较原网格与两档 QEM 简化后的面数。打开自动转盘，按 `H` 隐藏界面，再按一次恢复。

### 读取每只脚的落点

在[取景模式](http://127.0.0.1:3018/?cinema=1)的控制台运行下例。改动 `legs` 或 `balance`，重复运行，比较相同步态时刻的足端坐标。屏幕原点在左上角，`x`、`y` 按视口宽高归一化，`height` 是世界坐标中的足端高度。

```js
{
  const s = window.studio
  const body = s.validate({ ...s.specimens[0], legs: 8, length: 1.4, balance: 0 })
  s.build(body)
  s.draw({
    time: 0.25, cycles: 0.25, yaw: 1.1, pitch: 0.16,
    target: 1.35, distance: s.framing(), motion: 1, travel: 0, rig: true
  })
  console.table(s.markers().map(([x, y, height, foot]) => ({ foot, x, y, height })))
}
```

### 复测与构建

```sh
pnpm run verify
pnpm run verify:rig
pnpm run build
pnpm preview
```

- `verify` 检查类型、单元测试、连续表面、动作、换装、资源和 WASM。仓库附带 WASM 内核，普通构建无需编译 C。[换装抽检](tools/test-assembly.mjs) 覆盖 201 个宿主，其中 17 个宿主触发了高风险组合保护，去掉冲突件后均能继续安装。
- `verify:rig` 另测 **402 组极端比例**和 **411 组改足**。改足检查在每条动作时长的 34% 处采样，共 11,508 个姿态。自动检查只覆盖指定样本，极端组合仍需回到试演场观察。
- 构建输出在 `dist/`，预览默认使用 [127.0.0.1:4018](http://127.0.0.1:4018/)。如果开发服务报 3018 端口占用，先检查是否已有编辑器在运行。

[骨架、换装与近景验收](docs/native-rig.md) · [初版验证记录](docs/verification.md) · [参与开发](CONTRIBUTING.md) · [代码许可](LICENSE) · [模型与图片范围](NOTICE.md)

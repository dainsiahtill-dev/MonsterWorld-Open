# 取景与脚本

打开 [取景模式](http://127.0.0.1:3018/?cinema=1)，等待 `window.studio` 出现。该模式使用编辑器的同一套网格和动作求解，隐藏控制面板。每次调用 `draw` 绘制一帧。以下示例可在浏览器控制台运行。

```js
const s = window.studio
const body = s.validate({ ...s.specimens[0], legs: 8, length: 1.4, height: .93 })
s.build(body)
s.resize(1080, 1920)
const start = performance.now()
function run(now) {
  const time = (now - start) / 1000
  const cycles = time * 1.25
  s.draw({
    time, cycles, yaw: 1.08 + .23 * Math.sin(time),
    pitch: .20, target: 1.32, distance: 16.5,
    motion: 1, rig: true,
    travel: cycles * s.strideLength(body) / s.duty(body)
  })
  window.take = requestAnimationFrame(run)
}
run(start)
```

停止时运行 `cancelAnimationFrame(window.take)`。调用 `s.markers()` 可以取得每只脚的屏幕横坐标、纵坐标、世界高度和序号。屏幕坐标从左上角算起，范围一般为 0 到 1。相机角度使用弧度。录制固定帧率时，使用帧号除以帧率作为时间，逐帧调用 `draw` 并读取 `s.canvas`。

如果要复现样本，先从作品 JSON 取出 `creature` 字段，用 `s.validate` 校验。作品引用图鉴器官时，先执行 `await s.preload(body)`，再执行 `s.build(body)`。传入 `action` 和 `actionTime` 可在指定秒数检查中性动作，默认播放行走。

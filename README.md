# 黑胶工坊

上传一张照片，做一张属于你的限定黑胶唱片：封面、唱片花纹、中心标贴、成品图，还能配上歌和歌词做成唱机在转的短视频

在线玩：https://gabrielxie55.github.io/vinyl-maker/

## 能做什么

- **封面**：用你的照片，加滤镜、标题、限定版贴纸
- **唱片**：按照片颜色推荐风格，有溅射、大理石、云雾、压花、闪粉、镭射、液体夹层、夜光等几十种效果，颜色和疏密都能调
- **中心标贴**：几种样式，可以写歌名、曲目
- **成品图**：唱片从封套里滑出来的展示图，3:4 竖版适合当小红书封面；还能导出唱片在转的 5 秒短视频
- **视频**：选一个真实唱机场景，上传一首歌，自动找歌词、配字幕，按歌的情绪调色，导出 1080×1920 竖屏 MP4

照片、歌都只在你自己的浏览器里处理，不会上传；做过的作品自动存在这台设备的浏览器里，刷新也不会丢

推荐用电脑上的 Chrome 或 Edge，导出视频需要浏览器支持 WebCodecs

## 本地运行

```bash
python3 dev/serve.py
```

然后打开 http://localhost:5180/site/

## 文件夹

- `site/`：网页本体，线上版就是这个文件夹
  - `js/main.js`：编辑器界面和交互
  - `js/recipes.js`：唱片风格配方
  - `js/disc.js`、`js/effects.js`：唱片渲染和特殊工艺
  - `js/cover.js`、`js/label.js`、`js/mockup.js`：封面、中心标贴、成品图
  - `js/video.js`、`js/scene-gl.js`、`js/scenes.js`、`js/grade.js`：视频、场景合成、氛围调色
  - `js/projects.js`：作品自动保存
- `assets-src/`：压花和纹理素材的来源清单
- `dev/serve.py`：本地预览服务器（不缓存，改完刷新就是最新的）
- `dev/deploy.sh`：发布到 GitHub Pages

## 素材来源

场景照片、道具、压花、纹理都来自 [Unsplash](https://unsplash.com/license) 和 [Pexels](https://www.pexels.com/license/)，按它们的免费授权使用；压花和纹理的原图作者见 `assets-src/` 里的清单

歌词来自 [LRCLIB](https://lrclib.net)

## 作者

Gabriel Xie，代码用 MIT 协议开源

# 红磡校园影集

在仓库根目录运行 `python3 tools/showcase.py`，然后打开 [本机影集](http://127.0.0.1:4190/)。建筑卡可切换 3:4 和 9:16 画幅，进入「纯净取景」后即可截图或录屏。巡礼片支持按栋选播，PolyULife 路演使用演示数据。

要将影集放到自己的静态网站，请在仓库根目录运行以下命令，将生成目录的内容放到该网站的根目录。

```sh
python3 tools/showcase.py --export dist/showcase-site
```

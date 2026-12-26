# assets/fonts 字体与授权说明

本目录下的字体用于加载界面与页面文字。**请连同授权文件一起保留，不要单独转售字体文件。**

| 文件 | 字体 | 用途 | 授权 |
|---|---|---|---|
| `alimama-shuheiti-bold.ttf` | 阿里妈妈数黑体 Bold（Alimama ShuHeiTi Bold，Version 1.002;beta） | 加载界面大标题（`@font-face` 家族名 `Boot Title`） | 阿里妈妈免费普通许可 |
| `lianmeng-subset.ttf` | 联盟针瑞黑体（子集） | 页面文字 | SIL Open Font License 1.1，见 `OFL-LianMengZhenRuiHei.txt` |
| `ma-shan-zheng-subset.ttf` | 马善政毛笔楷书（子集） | 页面文字 | SIL Open Font License 1.1，见 `OFL-MaShanZheng.txt` |

## 阿里妈妈数黑体 Bold

- 版权：Copyright (c) 2022 Alibaba (China) Co., Ltd. All rights reserved.
- 授权类型：阿里妈妈免费普通许可（允许免费商用，包括线上、线下与嵌入产品）。
- 已知限制：不得拆分、修改、反编译或转换字库；不得用字形注册商标；不得转售字体文件本身。
- 授权出处：<https://www.alibabafonts.com/#/more>
- 获取镜像：<https://github.com/wordshub/free-font>

### 使用说明

- 这里放的是**完整、未改动的原字体文件**（1,360,412 字节），没有做子集化，也没有转换格式。
  原因：授权限制里写明不得拆分 / 转换字库，子集化会踩到这一条。
- 代价是文件较大（1.36 MB）。站点对所有响应使用 `no-store`，所以每次打开页面都会重新下载一次；
  如果以后要压缩，请先确认官方条款允许，再决定是否做子集。
- 字体 name 表里没有填写 License / LicenseURL 字段，上面的条款来自下载包附带的第三方说明记录
  （`_dev/fonts-v10/licenses/AlimamaShuHeiTi-Bold-license-notes.txt`），**未在线核对官方原文**。
  若要商用分发，建议到官方出处确认一遍条款。

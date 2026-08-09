# PaperCraft

一个本地运行、用户自带 API（BYOK）的中文学术创作工作台。它把草稿整理为可审查的论文或演示方案，并导出可编辑的 DOCX、PPTX。

> 仍处于早期开发阶段。它不会替代论文事实核验、引文核验或学校模板要求。

## 已实现

- 本机浏览器内编辑与自动保存草稿（不上传）
- 导入 Markdown、TXT、DOCX、PPTX 的文本结构
- DeepSeek 生成“可审查方案”，而非直接伪造完整论文
- 控制调用成本：每次服务启动最多 1 次真实模型请求，400 tokens，无自动重试
- 导出可编辑 DOCX：封面、摘要/关键词占位、目录字段、正文、页眉页码、参考文献占位
- 导出可编辑 PPTX：封面、目录、章节页、暖橙色 PaperCraft 主题
- 可选生成图表占位页、图片素材占位页、参考资料页，并附带 PowerPoint 演讲者备注
- 无 API Key 也能使用导入、编辑、DOCX/PPTX 导出

## 运行环境

- Node.js 20+
- Python 3.10+
- LibreOffice（可选，但建议用于检查导出的 Office 文件）

## 安装与运行（Windows / PowerShell 7）

```powershell
git clone https://github.com/radfahurbace6/PaperCraft.git
cd PaperCraft
npm install
python -m pip install -r requirements.txt
.\run.ps1
```

打开 <http://localhost:4173>。

也可使用：

```powershell
npm start
```

此方式仅启动服务；若要导出 DOCX，请确保 `python` 在 PATH 中，或设置 `PAPERCRAFT_PYTHON` 指向 Python 可执行文件。

## 配置自己的 DeepSeek API

不需要配置 API 也能导入、编辑和导出。只有点击“生成可审查方案”时才会调用模型。

在 PowerShell 7 中执行，并将 `你的密钥` 替换为真实值：

```powershell
[Environment]::SetEnvironmentVariable("DEEPSEEK_API_KEY", "你的密钥", "User")
```

关闭并重新打开 PowerShell 7，再运行 `./run.ps1`。

安全说明：

- API Key 不会写入项目文件、浏览器或 Git 仓库；
- API Key 仅由本机 Node 服务读取，浏览器拿不到它；
- 文档草稿保存在当前浏览器的 `localStorage` 中，默认不会上传到任何服务器；
- 如需删除本地草稿，可清除 `localhost:4173` 的站点数据；
- 不要把密钥放进截图、Issue、README 或提交记录；
- `.gitignore` 已排除 `.env`、导出文件和依赖目录。

## 文档与演示导入的边界

- DOCX：提取正文文本与章节结构；复杂表格、脚注、修订记录不会完整保留。
- PPTX：提取每张幻灯片的可见文字；图片、动画、讲者备注不会导入。导出时可生成空白图片/图表页，需由使用者填入来源明确的素材与数据。
- 导出目标是“可编辑草稿”，不是某个学校或期刊的最终提交模板。

## 开发检查

```powershell
npm run test:syntax
npm run test:smoke
```

`test:smoke` 不调用任何 AI API；它会验证 DOCX/PPTX 导出、PPTX 再导入、演讲者备注、导出选项、异常压缩包与访问保护。运行前请关闭已启动的 PaperCraft 服务。建议使用 LibreOffice 打开导出的 `.docx` 与 `.pptx` 做视觉检查。

## 许可证

[MIT](LICENSE)

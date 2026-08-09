$ErrorActionPreference = 'Stop'

# 仅在当前启动进程读取用户级密钥；不会将密钥写入项目文件或浏览器。
if ([string]::IsNullOrWhiteSpace($env:DEEPSEEK_API_KEY)) {
  $env:DEEPSEEK_API_KEY = [Environment]::GetEnvironmentVariable('DEEPSEEK_API_KEY', 'User')
}

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if ([string]::IsNullOrWhiteSpace($node)) {
  throw '未找到 Node.js。请安装 Node.js 20+，执行 npm install 后重试。'
}

$python = (Get-Command python -ErrorAction SilentlyContinue).Source
if (-not [string]::IsNullOrWhiteSpace($python) -and $python -match '\\WindowsApps\\') {
  # Windows 的 Microsoft Store 占位别名并不是可用的 Python。
  $python = $null
}
if ([string]::IsNullOrWhiteSpace($python)) {
  # Codex 开发环境可使用随应用附带的 Python；开源用户仍应安装自己的 Python 3。
  $bundledPython = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe'
  if (Test-Path -LiteralPath $bundledPython) {
    $python = $bundledPython
    Write-Host '提示：正在使用 Codex 附带的 Python。发布版用户请安装自己的 Python 3。' -ForegroundColor Yellow
  } else {
    throw '未找到 Python 3。请安装 Python 3.10+，然后运行 python -m pip install -r requirements.txt。'
  }
}
$env:PAPERCRAFT_PYTHON = $python

if (-not (Test-Path -LiteralPath '.\node_modules\jszip') -or -not (Test-Path -LiteralPath '.\node_modules\mammoth')) {
  throw '项目依赖尚未安装。请先运行 npm install。'
}

& $python -c 'import docx, pptx' 2>$null
if ($LASTEXITCODE -ne 0) {
  throw 'Python 文档依赖尚未安装。请运行 python -m pip install -r requirements.txt。'
}

Write-Host 'PaperCraft 将运行在 http://localhost:4173'
if ([string]::IsNullOrWhiteSpace($env:DEEPSEEK_API_KEY)) {
  Write-Host '提示：未配置 DEEPSEEK_API_KEY。你仍可导入、编辑并导出 DOCX/PPTX；AI 方案生成功能暂不可用。' -ForegroundColor Yellow
}
& $node .\server.js

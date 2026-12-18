param(
    [string]$KeyDirectory = (Join-Path $env:USERPROFILE '.tauri/clashNet')
)
$ErrorActionPreference = 'Stop'
$repo = 'nvrenshiren/clashNet'
$config = Get-Content -LiteralPath (Join-Path $PSScriptRoot '../src-tauri/tauri.conf.json') -Raw | ConvertFrom-Json
$key = Join-Path $KeyDirectory 'updater.key'
$public = "$key.pub"
$passwordFile = Join-Path $KeyDirectory 'password.dpapi'
if ((Get-Content -LiteralPath $public -Raw).Trim() -ne $config.plugins.updater.pubkey) {
    throw '本机公钥与仓库内更新公钥不一致，不能上传。'
}
gh auth status
if ($LASTEXITCODE -ne 0) { throw '请先使用 gh auth login 登录有仓库管理权限的 GitHub 账号。' }
# 标准输入精确传递密钥内容，避免 PowerShell 管道附加换行或将密码放入进程参数。
function Set-ReleaseSecret([string]$Name, [string]$Value) {
    $start = [System.Diagnostics.ProcessStartInfo]::new()
    $start.FileName = (Get-Command gh -CommandType Application).Source
    $start.Arguments = "secret set $Name --repo $repo"
    $start.UseShellExecute = $false
    $start.RedirectStandardInput = $true
    $start.CreateNoWindow = $true
    $process = [System.Diagnostics.Process]::Start($start)
    try {
        $process.StandardInput.Write($Value)
        $process.StandardInput.Close()
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) { throw "$Name 配置失败" }
    } finally { $process.Dispose() }
}
$password = (Get-Content -LiteralPath $passwordFile -Raw).Trim() | ConvertTo-SecureString
$plaintext = [System.Net.NetworkCredential]::new('', $password).Password
try {
    Set-ReleaseSecret TAURI_SIGNING_PRIVATE_KEY (Get-Content -LiteralPath $key -Raw).Trim()
    Set-ReleaseSecret TAURI_SIGNING_PRIVATE_KEY_PASSWORD $plaintext
    Write-Output 'GitHub Actions 的两个更新签名 Secrets 已配置。'
} finally {
    Remove-Variable plaintext,password -ErrorAction SilentlyContinue
}

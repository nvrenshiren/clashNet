param(
    [Parameter(Mandatory)][ValidateSet('PrepareApp','PackageApp','Finalize')][string]$Step,
    [Parameter(Mandatory)][string]$WorkDirectory
)

$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'SignPath Windows 封装必须在 Windows 构建机执行。' }

$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$work = [IO.Path]::GetFullPath($WorkDirectory)
Push-Location -LiteralPath $project
try {
    $version = (node scripts/github-release.mjs version).Trim()
    if ($LASTEXITCODE -ne 0 -or $version -notmatch '^\d+\.\d+\.\d+$') {
        throw '无效的发行版本。'
    }
    Push-Location -LiteralPath (Join-Path $project 'src-tauri')
    try {
        $metadata = cargo metadata --locked --no-deps --format-version 1 | ConvertFrom-Json
        if ($LASTEXITCODE -ne 0) { throw '无法读取 Cargo 构建目录。' }
    } finally { Pop-Location }

    $release = Join-Path $metadata.target_directory 'release'
    $binary = Join-Path $release 'flux-desktop.exe'
    $installer = Join-Path $release "bundle/nsis/逐科流光_$($version)_x64-setup.exe"

    function Assert-PeVersion([string]$File) {
        $info = (Get-Item -LiteralPath $File).VersionInfo
        if ($info.ProductName -cne '逐科流光' -or
            $info.ProductVersion -cne $version -or
            $info.FileVersion -cne $version) {
            throw "文件产品名或版本不匹配：$File"
        }
    }

    function Assert-FoundationSignature([string]$File) {
        Assert-PeVersion $File
        $signature = Get-AuthenticodeSignature -LiteralPath $File
        if ($signature.Status -ne 'Valid' -or
            !$signature.SignerCertificate -or !$signature.TimeStamperCertificate) {
            throw "文件缺少可信 Authenticode 签名或时间戳：$File"
        }
        $signer = $signature.SignerCertificate.GetNameInfo(
            [Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false
        )
        if ($signer -cne 'SignPath Foundation') {
            throw "签名发布者不是 SignPath Foundation：$File"
        }
    }

    function New-EmptyStage([string]$Name) {
        $path = Join-Path $work $Name
        if (Test-Path -LiteralPath $path) {
            if (@(Get-ChildItem -LiteralPath $path -Force).Count -gt 0) {
                throw "签名暂存目录必须为空：$path"
            }
        } else {
            New-Item -ItemType Directory -Path $path -Force | Out-Null
        }
        return $path
    }

    function Expand-EmbeddedApp([string]$Bundle, [string]$Stage) {
        $extract = New-EmptyStage $Stage
        $archiveTool = Get-Command 7z.exe -CommandType Application -ErrorAction SilentlyContinue
        $sevenZip = if ($archiveTool) { $archiveTool.Source } else { Join-Path $env:ProgramFiles '7-Zip/7z.exe' }
        if (!(Test-Path -LiteralPath $sevenZip -PathType Leaf)) { throw '需要 7-Zip 核验 NSIS 内的应用程序。' }
        & $sevenZip e -y "-o$extract" $Bundle 'flux-desktop.exe' | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'NSIS 内应用程序解包失败。' }
        return Join-Path $extract 'flux-desktop.exe'
    }

    function Assert-EmbeddedApp([string]$Bundle, [string]$Expected, [string]$Stage) {
        $embedded = Expand-EmbeddedApp $Bundle $Stage
        Assert-FoundationSignature $embedded
        if ((Get-FileHash -LiteralPath $embedded).Hash -ne (Get-FileHash -LiteralPath $Expected).Hash) {
            throw '安装包内的应用程序与 SignPath 签名版本不一致。'
        }
    }

    if ($Step -eq 'PrepareApp') {
        Assert-PeVersion $binary
        Assert-PeVersion $installer
        # Tauri 完成封装后会还原工作目录中的 EXE，只有包内的 EXE 保留 NSIS 标记。
        $embedded = Expand-EmbeddedApp $installer 'unsigned-app'
        Assert-PeVersion $embedded
        if ((Get-AuthenticodeSignature -LiteralPath $embedded).Status -ne 'NotSigned') {
            throw '首次提交给 SignPath 的应用程序应为本次构建的未签名文件。'
        }
    } elseif ($Step -eq 'PackageApp') {
        $signedApp = Join-Path $work 'signed-app/flux-desktop.exe'
        Assert-FoundationSignature $signedApp
        Copy-Item -LiteralPath $signedApp -Destination $binary -Force

        # 已经过第一次 NSIS 封装写入 bundle type，二次封装不再修改 PE 字节。
        pnpm exec tauri bundle --ci --bundles nsis --no-sign --no-binary-patching
        if ($LASTEXITCODE -ne 0) { throw '签名应用的 NSIS 封装失败。' }
        Assert-FoundationSignature $binary
        if ((Get-FileHash -LiteralPath $binary).Hash -ne (Get-FileHash -LiteralPath $signedApp).Hash) {
            throw '二次封装改变了已签名的应用程序。'
        }
        Assert-PeVersion $installer
        Assert-EmbeddedApp $installer $signedApp 'verify-unsigned-installer'
        $stage = New-EmptyStage 'unsigned-installer'
        Copy-Item -LiteralPath $installer -Destination (Join-Path $stage 'flux-desktop-setup.exe')
    } else {
        $signedApp = Join-Path $work 'signed-app/flux-desktop.exe'
        $signedInstaller = Join-Path $work 'signed-installer/flux-desktop-setup.exe'
        Assert-FoundationSignature $signedApp
        Assert-FoundationSignature $signedInstaller
        Assert-EmbeddedApp $signedInstaller $signedApp 'verify-signed-installer'
        if (Test-Path -LiteralPath ($installer + '.sig')) {
            throw '发现旧的更新签名文件，应在全新构建环境生成最终签名。'
        }
        if ([string]::IsNullOrWhiteSpace($env:TAURI_SIGNING_PRIVATE_KEY)) {
            throw '缺少 Tauri 更新签名私钥。'
        }
        Copy-Item -LiteralPath $signedInstaller -Destination $installer -Force
        pnpm exec tauri signer sign --app-version $version $installer
        if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath ($installer + '.sig') -PathType Leaf)) {
            throw '最终安装包的 Tauri 更新签名生成失败。'
        }
        Assert-FoundationSignature $installer
        if ((Get-FileHash -LiteralPath $installer).Hash -ne (Get-FileHash -LiteralPath $signedInstaller).Hash) {
            throw '生成更新签名后，安装包内容发生变化。'
        }
        node scripts/github-release.mjs collect windows-x64 signed
        if ($LASTEXITCODE -ne 0) { throw '无法收集已签名的 Windows 发行产物。' }
    }
    Write-Output "SignPath Windows 阶段完成：$Step"
} finally { Pop-Location }

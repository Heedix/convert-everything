param([string]$ArchivePath)

$ErrorActionPreference = 'Stop'
$version = 'ffmpeg-n9.1-55-g7b14643730-win64-lgpl-shared-9.1'
$sha256 = '05e6a1318a8074f6e37cb4b83d0d45e09e4d21ee8156691c471da3a4f5cb7743'
$url = "https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-12-22-12-44/$version.zip"
$vendor = Join-Path (Split-Path -Parent $PSScriptRoot) 'vendor'
$destination = Join-Path $vendor 'ffmpeg'
$stamp = Join-Path $destination 'archive.sha256'
$files = @(
    'LICENSE.txt'
    'bin/ffmpeg.exe'
    'bin/ffprobe.exe'
    'bin/avcodec-63.dll'
    'bin/avdevice-63.dll'
    'bin/avfilter-12.dll'
    'bin/avformat-63.dll'
    'bin/avutil-61.dll'
    'bin/swresample-7.dll'
    'bin/swscale-10.dll'
)

function Get-Sha256([string]$path) {
    $stream = [IO.File]::OpenRead($path)
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-', '') }
    finally { $algorithm.Dispose(); $stream.Dispose() }
}

if (-not $ArchivePath -and (Test-Path -LiteralPath $stamp) -and (Get-Content -LiteralPath $stamp) -eq $sha256) {
    $missing = $files | Where-Object { -not (Test-Path -LiteralPath (Join-Path $destination $_) -PathType Leaf) }
    if (-not $missing) { return }
}

New-Item -ItemType Directory -Path $vendor -Force | Out-Null
if (-not $ArchivePath) {
    $ArchivePath = Join-Path $vendor "$version.zip"
    if (-not (Test-Path -LiteralPath $ArchivePath)) {
        $download = Join-Path $vendor ("ffmpeg-" + [guid]::NewGuid().ToString('N') + ".download")
        try {
            curl.exe --fail --location --silent --show-error --retry 2 --connect-timeout 20 --max-time 300 --output $download $url
            if ($LASTEXITCODE -ne 0) {
                # Daily upstream releases are retained for a limited time. The
                # exact archive is also published with the app release.
                curl.exe --fail --location --silent --show-error --retry 2 --connect-timeout 20 --max-time 300 --output $download "https://github.com/Heedix/convert-everything/releases/download/v0.7.0/$version.zip"
                if ($LASTEXITCODE -ne 0) { throw 'Could not download the pinned FFmpeg archive. Supply its verified ZIP using -ArchivePath.' }
            }
            if ((Get-Sha256 $download) -ne $sha256) {
                throw 'The downloaded FFmpeg archive failed SHA-256 verification.'
            }
            Move-Item -LiteralPath $download -Destination $ArchivePath
        } finally {
            if (Test-Path -LiteralPath $download) { Remove-Item -LiteralPath $download }
        }
    }
}

if ((Get-Sha256 $ArchivePath) -ne $sha256) {
    throw "FFmpeg archive SHA-256 did not match: $ArchivePath"
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $ArchivePath).Path)
try {
    New-Item -ItemType Directory -Path (Join-Path $destination 'bin') -Force | Out-Null
    foreach ($file in $files) {
        $entry = $zip.GetEntry("$version/$file")
        if (-not $entry) { throw "The FFmpeg archive is missing $file." }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $destination $file), $true)
    }
    Set-Content -LiteralPath $stamp -Value $sha256 -Encoding ascii
} finally {
    $zip.Dispose()
}
Write-Host "Prepared $version"

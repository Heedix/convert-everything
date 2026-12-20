param([string]$ArchivePath)

$ErrorActionPreference = 'Stop'
$version = 'ffmpeg-n9.1-7-gb19b76de55-win64-lgpl-shared-9.1'
$sha256 = '5f152750d3d12fe64f80c370be7b20846f5fb1f623e5fd114f3529fd21b31361'
$url = "https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-11-29-12-41/$version.zip"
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
            if ($LASTEXITCODE -ne 0) { throw 'Could not download the pinned FFmpeg archive.' }
            if ((Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash -ne $sha256) {
                throw 'The downloaded FFmpeg archive failed SHA-256 verification.'
            }
            Move-Item -LiteralPath $download -Destination $ArchivePath
        } finally {
            if (Test-Path -LiteralPath $download) { Remove-Item -LiteralPath $download }
        }
    }
}

if ((Get-FileHash -LiteralPath $ArchivePath -Algorithm SHA256).Hash -ne $sha256) {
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

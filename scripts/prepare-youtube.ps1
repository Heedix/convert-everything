$ErrorActionPreference = 'Stop'
$vendor = Join-Path (Split-Path -Parent $PSScriptRoot) 'vendor'
$destination = Join-Path $vendor 'youtube'
$stamp = Join-Path $destination 'versions.txt'
$versions = 'yt-dlp 2026.12.12; Deno 2.9.9'

if ((Test-Path -LiteralPath $stamp) -and (Get-Content -LiteralPath $stamp) -eq $versions) {
    $files = @('yt-dlp.exe', 'deno.exe', '_internal/THIRD_PARTY_LICENSES.txt', 'Deno-LICENSE.md')
    if (-not ($files | Where-Object { -not (Test-Path -LiteralPath (Join-Path $destination $_) -PathType Leaf) })) { return }
}

function Get-VerifiedResource([string]$name, [string]$url, [string]$sha256) {
    $path = Join-Path $vendor $name
    if (-not (Test-Path -LiteralPath $path)) {
        $download = "$path.download"
        try {
            curl.exe --fail --location --silent --show-error --retry 2 --connect-timeout 20 --max-time 300 --output $download $url
            if ($LASTEXITCODE -ne 0) { throw "Could not download $name." }
            if ((Get-Sha256 $download) -ne $sha256) { throw "SHA-256 verification failed for $name." }
            Move-Item -LiteralPath $download -Destination $path
        } finally {
            if (Test-Path -LiteralPath $download) { Remove-Item -LiteralPath $download }
        }
    }
    if ((Get-Sha256 $path) -ne $sha256) { throw "SHA-256 verification failed for $name." }
    return $path
}

function Get-Sha256([string]$path) {
    $stream = [IO.File]::OpenRead($path)
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-', '') }
    finally { $algorithm.Dispose(); $stream.Dispose() }
}

function Expand-VerifiedZip([string]$path) {
    $archive = [IO.Compression.ZipFile]::OpenRead($path)
    try {
        $root = [IO.Path]::GetFullPath($destination) + [IO.Path]::DirectorySeparatorChar
        foreach ($entry in $archive.Entries) {
            $target = [IO.Path]::GetFullPath((Join-Path $destination $entry.FullName))
            if (-not $target.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { throw "Invalid archive entry: $($entry.FullName)" }
            if (-not $entry.Name) { [IO.Directory]::CreateDirectory($target) | Out-Null }
            else {
                [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
                [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target, $true)
            }
        }
    } finally { $archive.Dispose() }
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
New-Item -ItemType Directory -Path $destination -Force | Out-Null
$ytDlp = Get-VerifiedResource 'yt-dlp-2026.12.12-win.zip' 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp_win.zip' '838224680e56894d2873fad6441c29a6f52641d96f7ecfd03dd3c799be53a9d7'
$deno = Get-VerifiedResource 'deno-2.9.9-win.zip' 'https://github.com/denoland/deno/releases/download/v2.9.9/deno-x86_64-pc-windows-msvc.zip' 'efdeb5d780faba02b4af2dddaaae6b360c188f97f0e43774df56e0240b7aeade'
$license = Get-VerifiedResource 'deno-2.9.9-LICENSE.md' 'https://raw.githubusercontent.com/denoland/deno/v2.9.9/LICENSE.md' 'f62497fffecc0852960c8d3e6934b9db86d16396e9b604072e923892cae3a588'
Expand-VerifiedZip $ytDlp
Expand-VerifiedZip $deno
Copy-Item -LiteralPath $license -Destination (Join-Path $destination 'Deno-LICENSE.md') -Force
Set-Content -LiteralPath $stamp -Value $versions -Encoding ascii
Write-Host "Prepared $versions"

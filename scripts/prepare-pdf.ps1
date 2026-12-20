$ErrorActionPreference = 'Stop'
$package = 'qpdf-12.4.3-mingw64'
$sha256 = 'a57bcfb65b55586401a53a70a723c5ab831cbfcd88333ed230e401ba10b885fb'
$vendor = Join-Path (Split-Path -Parent $PSScriptRoot) 'vendor'
$root = Join-Path $vendor 'qpdf'
$archive = Join-Path $vendor "$package.zip"
$stamp = Join-Path $root 'archive.sha256'
$entries = [ordered]@{
    'bin/qpdf.exe' = 'bin/qpdf.exe'
    'bin/qpdf30.dll' = 'bin/qpdf30.dll'
    'bin/libgcc_s_seh-1.dll' = 'bin/libgcc_s_seh-1.dll'
    'bin/libstdc++-6.dll' = 'bin/libstdc++-6.dll'
    'bin/libwinpthread-1.dll' = 'bin/libwinpthread-1.dll'
    'share/doc/qpdf/manual-html/_sources/license.rst.txt' = 'LICENSE.txt'
}
function Read-Sha256([string]$path) {
    $stream = [IO.File]::OpenRead($path)
    $hash = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-', '') }
    finally { $hash.Dispose(); $stream.Dispose() }
}
if ((Test-Path -LiteralPath $stamp) -and (Get-Content -LiteralPath $stamp) -eq $sha256) {
    $missing = $entries.Values | Where-Object { -not (Test-Path -LiteralPath (Join-Path $root $_) -PathType Leaf) }
    if (-not $missing) { return }
}

New-Item -ItemType Directory -Path $vendor -Force | Out-Null
if (-not (Test-Path -LiteralPath $archive)) {
    $download = "$archive.download"
    try {
        curl.exe --fail --location --silent --show-error --retry 2 --connect-timeout 20 --max-time 180 --output $download "https://github.com/qpdf/qpdf/releases/download/v12.4.3/$package.zip"
        if ($LASTEXITCODE -ne 0 -or (Read-Sha256 $download) -ne $sha256) {
            throw 'The downloaded QPDF archive could not be verified.'
        }
        Move-Item -LiteralPath $download -Destination $archive
    } finally {
        if (Test-Path -LiteralPath $download) { Remove-Item -LiteralPath $download }
    }
}
if ((Read-Sha256 $archive) -ne $sha256) {
    throw "QPDF archive SHA-256 did not match: $archive"
}

New-Item -ItemType Directory -Path (Join-Path $root 'bin') -Force | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($archive)
try {
    foreach ($entryName in $entries.Keys) {
        $entry = $zip.GetEntry("$package/$entryName")
        if (-not $entry) { throw "The QPDF archive is missing $entryName." }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $root $entries[$entryName]), $true)
    }
    Set-Content -LiteralPath $stamp -Value $sha256 -Encoding ascii
} finally {
    $zip.Dispose()
}
Write-Host "Prepared $package"

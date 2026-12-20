param([Parameter(Mandatory)][string]$Installer)

$ErrorActionPreference = 'Stop'
$setup = (Resolve-Path -LiteralPath $Installer).Path
$product = 'Convert Everything'
$installId = '64f895f3-6a9f-540a-ab29-fe79d0ba9b70'
$relativeRegistration = "Microsoft\Windows\CurrentVersion\Uninstall\$installId"
$registration = "HKCU:\SOFTWARE\$relativeRegistration"
$installation = "HKCU:\SOFTWARE\$installId"

# The NSIS installer upgrades an existing installation with the same identity.
# Exercise it only when the product's registry entries and shortcuts are free.
foreach ($base in 'HKCU:\SOFTWARE', 'HKLM:\SOFTWARE', 'HKCU:\SOFTWARE\WOW6432Node', 'HKLM:\SOFTWARE\WOW6432Node') {
    foreach ($key in $installId, $relativeRegistration) {
        if (Test-Path -LiteralPath (Join-Path $base $key)) { throw 'An installation already exists. Use a fresh Windows account or VM.' }
    }
}
$links = @('DesktopDirectory', 'Programs') | ForEach-Object {
    Join-Path ([Environment]::GetFolderPath($_)) "$product.lnk"
}
foreach ($link in $links) {
    if (Test-Path -LiteralPath $link) { throw "A shortcut already exists at $link." }
}
if (Get-Process -Name $product -ErrorAction SilentlyContinue) { throw 'Close the running app before the installer test.' }
$cacheDir = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'convert-everything-updater'
$cachedSetup = Join-Path $cacheDir 'installer.exe'
$cacheExisted = Test-Path -LiteralPath $cacheDir
if (Test-Path -LiteralPath $cachedSetup) { throw "A cached installer already exists at $cachedSetup." }

$temporaryRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
$installDir = Join-Path $temporaryRoot ("convert-everything-install-" + [guid]::NewGuid().ToString('N'))
if (Test-Path -LiteralPath $installDir) { throw 'Temporary installation directory already exists.' }
$executable = Join-Path $installDir "$product.exe"
$uninstaller = Join-Path $installDir "Uninstall $product.exe"

try {
    # NSIS requires /D as the final argument and accepts spaces without quotes.
    $process = Start-Process -FilePath $setup -ArgumentList "/S /currentuser /D=$installDir" -WindowStyle Hidden -PassThru -Wait
    if ($process.ExitCode -ne 0) { throw "Setup exited with code $($process.ExitCode)." }
    $record = Get-ItemProperty -LiteralPath $registration
    $location = Get-ItemPropertyValue -LiteralPath $installation -Name InstallLocation
    if ($record.DisplayName -ne "$product $($record.DisplayVersion)" -or $location.TrimEnd('\') -ne $installDir) {
        throw "Windows registered '$($record.DisplayName)' at '$location'."
    }
    if ((Get-Item -LiteralPath $executable).VersionInfo.ProductName -ne $product) {
        throw 'The installed executable has incorrect product metadata.'
    }
    $shortcuts = New-Object -ComObject WScript.Shell
    foreach ($link in $links) {
        if (-not (Test-Path -LiteralPath $link) -or $shortcuts.CreateShortcut($link).TargetPath -ne $executable) {
            throw "Windows did not create the expected shortcut at $link."
        }
    }
    & node (Join-Path $PSScriptRoot 'smoke-desktop.mjs') $executable --native-dialogs
    if ($LASTEXITCODE -ne 0) { throw 'The installed desktop app failed the native-dialog smoke test.' }
} finally {
    if (Test-Path -LiteralPath $uninstaller) {
        $resolved = (Resolve-Path -LiteralPath $uninstaller).Path
        if ([IO.Path]::GetDirectoryName($resolved) -ne $installDir -or [IO.Path]::GetDirectoryName($installDir) -ne $temporaryRoot) {
            throw 'Unexpected test uninstaller location.'
        }
        $process = Start-Process -FilePath $resolved -ArgumentList '/S /currentuser' -WindowStyle Hidden -PassThru -Wait
        if ($process.ExitCode -ne 0) { throw "Uninstaller exited with code $($process.ExitCode)." }
    }
    if (Test-Path -LiteralPath $cachedSetup) {
        if ((Get-FileHash -LiteralPath $cachedSetup).Hash -ne (Get-FileHash -LiteralPath $setup).Hash) { throw 'Unexpected cached installer contents.' }
        Remove-Item -LiteralPath $cachedSetup
    }
    if (-not $cacheExisted -and (Test-Path -LiteralPath $cacheDir) -and -not (Get-ChildItem -LiteralPath $cacheDir -Force)) {
        [IO.Directory]::Delete($cacheDir)
    }
}
foreach ($path in @($registration, $installation, $installDir) + $links) {
    if (Test-Path -LiteralPath $path) { throw "Uninstall left the test artifact $path." }
}
Write-Host 'Passed Windows setup, product registration, installed offline conversion and uninstall.'

[CmdletBinding()]
param(
    [string] $OutputDirectory
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$projectRoot = Split-Path -Parent $PSScriptRoot
$modRoot = Join-Path $projectRoot 'mod'
if (-not $OutputDirectory) {
    $OutputDirectory = Join-Path $projectRoot 'dist'
}
$outputPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)

$manifest = Get-Content -LiteralPath (Join-Path $modRoot 'mod.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$package = Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($manifest.id -notmatch '^[a-z0-9][a-z0-9-]+$' -or
    $manifest.version -notmatch '^\d+\.\d+\.\d+$' -or
    $manifest.version -ne $package.version) {
    throw 'The mod ID and release version must be valid and consistent.'
}

$entryPaths = @(
    'mod.json'
    $manifest.main
    $manifest.client
    $manifest.preview
    'LICENSE'
    'THIRD_PARTY_NOTICES.txt'
    'vendor/LICENSE-webwallgl.txt'
    'vendor/webwallgl.global.min.js'
)
foreach ($file in Get-ChildItem -LiteralPath (Join-Path $modRoot 'src') -Recurse -File) {
    if ($file.Extension -in '.cjs', '.mjs', '.json') {
        $entryPaths += $file.FullName.Substring($modRoot.Length + 1).Replace('\', '/')
    }
}

New-Item -Path $outputPath -ItemType Directory -Force | Out-Null
$zipPath = Join-Path $outputPath "$($manifest.id)-$($manifest.version).zip"
$temporaryZip = Join-Path $outputPath ('.mod-package-' + [guid]::NewGuid().ToString('N') + '.tmp')
try {
    $archive = [IO.Compression.ZipFile]::Open($temporaryZip, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($entry in $entryPaths) {
            $file = Get-Item -LiteralPath (Join-Path $modRoot $entry)
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $archive, $file.FullName, $entry, [IO.Compression.CompressionLevel]::Optimal
            ) | Out-Null
        }
    } finally {
        $archive.Dispose()
    }
    Move-Item -LiteralPath $temporaryZip -Destination $zipPath -Force
} finally {
    if (Test-Path -LiteralPath $temporaryZip -PathType Leaf) {
        Remove-Item -LiteralPath $temporaryZip
    }
}
Write-Output $zipPath

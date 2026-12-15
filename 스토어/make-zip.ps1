# 크롬 웹 스토어 업로드용 zip 만들기
# 사용법: PowerShell에서  .\스토어\make-zip.ps1
# - 개인 키 파일(config.js)과 개발용 파일은 빼고, 확장 프로그램 실행에 필요한 파일만 넣습니다.
# - 결과: 스토어\치즈한판_<버전>.zip

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem

$root = Split-Path -Parent $PSScriptRoot
$manifest = Get-Content (Join-Path $root 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$out = Join-Path $PSScriptRoot ("치즈한판_" + $manifest.version + ".zip")

# 확장 프로그램에 들어가는 파일만 고릅니다 (config.js는 절대 넣지 않음)
$include = @('manifest.json', 'rules.json', '*.js', '*.html', '*.css', 'icons\*.png', 'fonts\*.woff2', 'fonts\*.txt')
$exclude = @('config.js', 'config.example.js')

$files = foreach ($pattern in $include) { Get-ChildItem -Path (Join-Path $root $pattern) -File }
$files = $files | Where-Object { $exclude -notcontains $_.Name } | Sort-Object FullName -Unique

if (Test-Path $out) { Remove-Item $out }
$zip = [System.IO.Compression.ZipFile]::Open($out, 'Create')
try {
  foreach ($f in $files) {
    $name = $f.FullName.Substring($root.Length + 1).Replace('\', '/')
    [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $f.FullName, $name, 'Optimal')
  }
} finally { $zip.Dispose() }

# 안전 확인: zip 안에 키 파일이 없는지
$check = [System.IO.Compression.ZipFile]::OpenRead($out)
$names = $check.Entries.FullName
$check.Dispose()
if ($names -contains 'config.js') { Remove-Item $out; throw 'config.js가 들어가서 zip을 지웠어요' }

Write-Host "만들었어요: $out"
Write-Host ("파일 " + $names.Count + "개: " + ($names -join ', '))

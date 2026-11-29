<#
.SYNOPSIS
  Instala oficialmente o Godot 4.7.2-stable (Windows x64), verifica SHA-512
  e executa o smoke test da Fase 0 do projeto Cúanda.

.DESCRIPTION
  Descarrega o pacote oficial da GitHub Release de godotengine/godot,
  valida o checksum SHA-512, extrai para tools\godot\ (ignorado pelo Git),
  importa o projeto e executa a cena Phase0_SmokeTest.tscn.
  Inclui suporte para fallback opengl3_angle em GPUs antigas (ex.: Intel HD 3000).
#>

param(
    [string]$GodotVersion = "4.7.2-stable",
    [switch]$UseAngle
)

$ErrorActionPreference = "Stop"

$ArchiveName = "Godot_v${GodotVersion}_win64.exe.zip"
$BinaryName  = "Godot_v${GodotVersion}_win64.exe"
$ConsoleName = "Godot_v${GodotVersion}_win64_console.exe"
$BaseUrl     = "https://github.com/godotengine/godot/releases/download/${GodotVersion}"

$RepoRoot   = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$InstallDir = Join-Path $RepoRoot "tools\godot\${GodotVersion}"
$TmpDir     = Join-Path ([System.IO.Path]::GetTempPath()) ("cuanda_godot_" + [guid]::NewGuid().ToString("N"))

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
New-Item -ItemType Directory -Force -Path $TmpDir | Out-Null

try {
    Write-Host "=== Cúanda — Instalação oficial do Godot $GodotVersion (Windows x64) ==="
    $GodotConsole = Join-Path $InstallDir $ConsoleName
    $GodotGui     = Join-Path $InstallDir $BinaryName

    if (-not (Test-Path $GodotGui)) {
        $ZipPath  = Join-Path $TmpDir $ArchiveName
        $SumsPath = Join-Path $TmpDir "SHA512-SUMS.txt"

        Write-Host "[1/4] A descarregar $ArchiveName e SHA512-SUMS.txt da release oficial GitHub..."
        Invoke-WebRequest -Uri "$BaseUrl/$ArchiveName" -OutFile $ZipPath
        Invoke-WebRequest -Uri "$BaseUrl/SHA512-SUMS.txt" -OutFile $SumsPath

        Write-Host "[2/4] A verificar integridade SHA-512..."
        $MatchLine = Get-Content $SumsPath | Where-Object { $_ -match "\s$([regex]::Escape($ArchiveName))$" } | Select-Object -First 1
        if (-not $MatchLine) {
            throw "Hash SHA-512 para $ArchiveName não encontrado em SHA512-SUMS.txt."
        }
        $ExpectedHash = ($MatchLine -split "\s+")[0].ToLowerInvariant()
        $ActualHash   = (Get-FileHash -Path $ZipPath -Algorithm SHA512).Hash.ToLowerInvariant()
        if ($ExpectedHash -ne $ActualHash) {
            throw "Verificação SHA-512 falhou! Esperado=$ExpectedHash Obtido=$ActualHash"
        }
        Write-Host "[OK] SHA-512 validado."

        Write-Host "[3/4] A extrair para $InstallDir..."
        Expand-Archive -Path $ZipPath -DestinationPath $InstallDir -Force
    } else {
        Write-Host "[OK] Godot $GodotVersion já está instalado em $GodotGui."
    }

    $Runner = if (Test-Path $GodotConsole) { $GodotConsole } else { $GodotGui }
    $VersionOut = & $Runner --version
    Write-Host "Versão instalada: $VersionOut"

    Write-Host "[4/4] A importar recursos e executar Fase 0 Smoke Test..."
    & $Runner --headless --path $RepoRoot --import
    if ($LASTEXITCODE -ne 0) {
        throw "Falha ao importar projeto (exit code $LASTEXITCODE)."
    }

    $DriverArgs = @()
    if ($UseAngle) {
        $DriverArgs += @("--rendering-driver", "opengl3_angle")
    }

    & $Runner @DriverArgs --path $RepoRoot -- --smoke-test
    if ($LASTEXITCODE -ne 0) {
        Write-Warning "Smoke test visual falhou (exit code $LASTEXITCODE). Se a GPU for antiga (ex.: Intel HD 3000), tenta executar novamente com -UseAngle."
        exit $LASTEXITCODE
    }

    Write-Host ""
    Write-Host "[APROVADO] Godot $GodotVersion instalado e validado!"
    Write-Host "Para abrir o editor visual:"
    Write-Host "  `"$GodotGui`" --editor --path `"$RepoRoot`""
    Write-Host "Em GPUs antigas (OpenGL < 3.3), abrir com ANGLE:"
    Write-Host "  `"$GodotGui`" --rendering-driver opengl3_angle --editor --path `"$RepoRoot`""
}
finally {
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $TmpDir
}

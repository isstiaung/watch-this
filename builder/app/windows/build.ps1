# Build the Windows installer and its checksum. Needs Python with tools/requirements.txt, and Inno Setup 6.
#   build.ps1 <folder>
param([Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$builder = (Resolve-Path "$PSScriptRoot\..\..").Path
$name = (Get-Content "$builder\NAME" -Raw).Trim()
$version = (Get-Content "$builder\VERSION" -Raw).Trim()
$Out = (New-Item -ItemType Directory -Force $Out).FullName
$work = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid())
try {
    python "$builder\app\bundle.py" windows $work
    if ($LASTEXITCODE) { throw 'bundle.py failed' }
    Set-Content "$work\About.cs" "[assembly: System.Reflection.AssemblyTitle(`"$name`")] [assembly: System.Reflection.AssemblyProduct(`"$name`")] [assembly: System.Reflection.AssemblyVersion(`"$version.0`")]"
    & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /optimize /warnaserror /target:winexe /platform:x64 `
        "/out:$work\$name.exe" "/win32icon:$work\icon.ico" "/win32manifest:$PSScriptRoot\app.manifest" `
        "/reference:$work\Microsoft.Web.WebView2.Core.dll" "/reference:$work\Microsoft.Web.WebView2.WinForms.dll" `
        "$PSScriptRoot\Main.cs" "$work\About.cs"
    if ($LASTEXITCODE) { throw 'csc failed' }
    Remove-Item "$work\About.cs"
    $setup = "$($name -replace ' ', '-')-windows-setup"
    & "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe" /Qp "/DName=$name" "/DVersion=$version" "/DFiles=$work" "/O$Out" "/F$setup" "$PSScriptRoot\setup.iss"
    if ($LASTEXITCODE) { throw 'Inno Setup failed' }
    $sum = (Get-FileHash "$Out\$setup.exe" -Algorithm SHA256).Hash.ToLower()
    [IO.File]::WriteAllText("$Out\$setup.exe.sha256", "$sum  $setup.exe`n")
    Write-Output "Built $Out\$setup.exe"
} finally {
    if (Test-Path $work) { Remove-Item -Recurse -Force $work }
}

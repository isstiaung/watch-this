; The Windows installer, made by build.ps1. It installs for one person, so it needs no administrator.
; Designs and the signing key live elsewhere, in the person's own data folder. Removing the app leaves them.
[Setup]
AppId={{5B7E6B0C-3C0E-4B52-9C39-7F1B0B7C52D4}
AppName={#Name}
AppVersion={#Version}
AppPublisher=isstiaung
AppPublisherURL=https://github.com/isstiaung/watch-this
DefaultDirName={localappdata}\Programs\{#Name}
DisableProgramGroupPage=yes
DisableDirPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
SetupIconFile={#Files}\icon.ico
UninstallDisplayIcon={app}\{#Name}.exe
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[InstallDelete]
; What an older version left, so that no part of it is mixed in.
Type: filesandordirs; Name: "{app}\builder"
Type: filesandordirs; Name: "{app}\python"

[Files]
Source: "{#Files}\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{userprograms}\{#Name}"; Filename: "{app}\{#Name}.exe"

[Run]
Filename: "{app}\{#Name}.exe"; Description: "Open {#Name}"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{app}\builder"
Type: filesandordirs; Name: "{app}\python"
Type: filesandordirs; Name: "{localappdata}\{#Name}\Window"
Type: dirifempty; Name: "{localappdata}\{#Name}"

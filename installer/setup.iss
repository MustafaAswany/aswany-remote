; Aswany Remote — Windows installer (Inno Setup 6)
#ifndef AppVer
  #define AppVer "1.0"
#endif
[Setup]
AppId={{6F3B1C52-8A1E-4C55-9E0B-A5A7E0D2C911}
AppName=Aswany Remote
AppVersion={#AppVer}
AppPublisher=Mustafa Alaswany
AppPublisherURL=https://mustafaalaswany.com
DefaultDirName={commonappdata}\Aswany Remote
UsePreviousAppDir=no
DisableProgramGroupPage=yes
DisableDirPage=yes
PrivilegesRequired=admin
OutputDir=..\out
OutputBaseFilename=AswanyRemote-Setup
SetupIconFile=..\assets\icon.ico
UninstallDisplayIcon={app}\AswanyRemote.exe
UninstallDisplayName=Aswany Remote
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=no

[Dirs]
; Writable by the user so the program can update itself silently.
Name: "{app}"; Permissions: users-modify

[InstallDelete]
Type: filesandordirs; Name: "{autopf}\Aswany Remote"

[Files]
Source: "..\pc\AswanyRemote.exe"; DestDir: "{app}"; Flags: ignoreversion; Permissions: users-modify

[Icons]
Name: "{autoprograms}\Aswany Remote"; Filename: "{app}\AswanyRemote.exe"
Name: "{autodesktop}\Aswany Remote"; Filename: "{app}\AswanyRemote.exe"

[Run]
; Let phones on the local network reach the program (no Windows Firewall pop-up).
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Aswany Remote"""; Flags: runhidden
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=all program=""{app}\AswanyRemote.exe"""; Flags: runhidden
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""Aswany Remote"" dir=in action=allow program=""{app}\AswanyRemote.exe"" enable=yes profile=any"; Flags: runhidden
Filename: "{app}\AswanyRemote.exe"; Description: "Start Aswany Remote"; Flags: nowait postinstall skipifsilent runasoriginaluser
Filename: "{app}\AswanyRemote.exe"; Parameters: "--tray"; Flags: nowait runasoriginaluser; Check: WizardSilent

[UninstallRun]
Filename: "{sys}\taskkill.exe"; Parameters: "/F /IM AswanyRemote.exe"; Flags: runhidden; RunOnceId: "kill"
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Aswany Remote"""; Flags: runhidden; RunOnceId: "fw"
Filename: "{sys}\reg.exe"; Parameters: "delete HKCU\Software\Microsoft\Windows\CurrentVersion\Run /v AswanyRemote /f"; Flags: runhidden; RunOnceId: "run"

[Code]
function PrepareToInstall(var NeedsRestart: Boolean): String;
var rc: Integer;
begin
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM AswanyRemote.exe', '', SW_HIDE, ewWaitUntilTerminated, rc);
  Sleep(400);
  Result := '';
end;

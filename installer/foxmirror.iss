; FoxMirror installer (Inno Setup). Build with tools\build-installer.ps1.
; Per-user install: no admin rights, nothing outside the user's own folders and registry.

#define AppName "FoxMirror"
#ifndef AppVersion
  #define AppVersion "0.1.0"
#endif
#ifndef HelperExe
  #define HelperExe "..\helper\target\release\foxmirror-host.exe"
#endif
#define ExtensionId "hkecamkccjokecplmakgdmdndfgllnpf"

[Setup]
AppId={{0A1ED639-8AB1-4BBC-85AC-D31B5D9239C2}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=FoxMirror
DefaultDirName={localappdata}\Programs\FoxMirror
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\dist
OutputBaseFilename=FoxMirror-Setup-{#AppVersion}
SetupIconFile=..\assets\icons\foxmirror.ico
UninstallDisplayIcon={app}\foxmirror-host.exe
UninstallDisplayName={#AppName}
WizardStyle=modern
Compression=lzma2
SolidCompression=yes

[Messages]
WelcomeLabel2=This will install [name/ver].%n%nFoxMirror keeps the bookmarks in Brave or Vivaldi an exact copy of your Firefox bookmarks. It works offline and never changes Firefox.%n%nAfter installing, you add the FoxMirror extension to your browser. A short guide will show you how.

[InstallDelete]
; Start each update with a clean extension folder.
Type: filesandordirs; Name: "{app}\extension"

[Files]
Source: "{#HelperExe}"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\extension\*"; DestDir: "{app}\extension"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "setup-guide.html"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{userprograms}\FoxMirror\Add FoxMirror to your browser"; Filename: "{app}\setup-guide.html"
Name: "{userprograms}\FoxMirror\FoxMirror extension folder"; Filename: "{app}\extension"
Name: "{userprograms}\FoxMirror\Uninstall FoxMirror"; Filename: "{uninstallexe}"

[Run]
Filename: "{app}\foxmirror-host.exe"; Parameters: "--register {#ExtensionId}"; Flags: runhidden waituntilterminated; StatusMsg: "Connecting FoxMirror to your browsers..."
Filename: "{app}\setup-guide.html"; Description: "Show how to add FoxMirror to Brave or Vivaldi"; Flags: postinstall shellexec nowait skipifsilent

[UninstallRun]
Filename: "{app}\foxmirror-host.exe"; Parameters: "--unregister"; Flags: runhidden waituntilterminated; RunOnceId: "UnregisterHelper"

[UninstallDelete]
Type: files; Name: "{app}\com.foxmirror.host.json"

[Code]
// Put the real extension folder path into the guide.
procedure CurStepChanged(CurStep: TSetupStep);
var
  Guide, Text: String;
  Html: AnsiString;
begin
  if CurStep = ssPostInstall then
  begin
    Guide := ExpandConstant('{app}\setup-guide.html');
    if LoadStringFromFile(Guide, Html) then
    begin
      Text := String(Html);
      StringChangeEx(Text, '%EXTENSION_FOLDER%', ExpandConstant('{app}\extension'), True);
      SaveStringToFile(Guide, AnsiString(Text), False);
    end;
  end;
end;

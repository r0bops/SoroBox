Unicode True
Target amd64-unicode
RequestExecutionLevel user
Name "SoroBox"
OutFile "${OUTPUT}"
Icon "${SOURCE}/sorobox.ico"
UninstallIcon "${SOURCE}/sorobox.ico"
SetCompressor zlib
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "SoroBox"
VIAddVersionKey "FileDescription" "SoroBox desktop setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "SoroBox contributors"
!define REGKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\SoroBox"
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles

Section
  SetShellVarContext current
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\SoroBox"
  IfFileExists "$INSTDIR\app\*.*" 0 stage
  IfFileExists "$INSTDIR\app\release.json" stage
  Abort "Unrecognized installation directory."
stage:
  IfFileExists "$INSTDIR\new\*.*" 0 +2
  Abort "An unfinished installation exists. Check the SoroBox programs folder."
  SetOutPath "$INSTDIR\new"
  File /r "${SOURCE}/*"
  SetOutPath "$INSTDIR"
  IfFileExists "$INSTDIR\app\release.json" 0 activate
  ClearErrors
  Rename "$INSTDIR\app" "$INSTDIR\old"
  IfErrors busy
activate:
  ClearErrors
  Rename "$INSTDIR\new" "$INSTDIR\app"
  IfErrors 0 installed
  Rename "$INSTDIR\old" "$INSTDIR\app"
busy:
  RMDir /r "$INSTDIR\new"
  Abort "Close SoroBox and retry setup."
installed:
  IfFileExists "$INSTDIR\old\release.json" 0 +2
  RMDir /r "$INSTDIR\old"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\SoroBox.lnk" "$INSTDIR\app\SoroBox.exe" "" "$INSTDIR\app\sorobox.ico"
  CreateShortcut "$SMPROGRAMS\SoroBox (WSL2).lnk" "$INSTDIR\app\SoroBox.exe" "--wsl" "$INSTDIR\app\sorobox.ico"
  WriteRegStr HKCU "${REGKEY}" "DisplayName" "SoroBox"
  WriteRegStr HKCU "${REGKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${REGKEY}" "DisplayIcon" "$INSTDIR\app\sorobox.ico"
  WriteRegStr HKCU "${REGKEY}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegDWORD HKCU "${REGKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${REGKEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\SoroBox"
  IfFileExists "$INSTDIR\app\release.json" +2
  Abort "Missing SoroBox installation."
  ClearErrors
  Rename "$INSTDIR\app" "$INSTDIR\removing"
  IfErrors 0 +2
  Abort "Close SoroBox before uninstalling."
  Delete "$SMPROGRAMS\SoroBox.lnk"
  Delete "$SMPROGRAMS\SoroBox (WSL2).lnk"
  RMDir /r "$INSTDIR\removing"
  DeleteRegKey HKCU "${REGKEY}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd

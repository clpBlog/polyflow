; Compile via windows-installer.py using the checked desktop release ZIP.
Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
!define UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\io.github.clpblog.polyflow"
!define TARGETDIR "$LOCALAPPDATA\Programs\PolyFlow Desktop"

Name "PolyFlow Desktop"
OutFile "PolyFlow-${VERSION}-Windows-x64-Setup.exe"
RequestExecutionLevel user
InstallDir "${TARGETDIR}"
SetCompressor zlib
CRCCheck force
VIProductVersion "${VERSION}.0"
VIAddVersionKey ProductName "PolyFlow Desktop"
VIAddVersionKey FileDescription "PolyFlow Desktop Setup"
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey LegalCopyright "PolyFlow contributors"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\PolyFlow.exe"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "TradChinese"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK "PolyFlow requires 64-bit Windows."
    Abort
  ${EndIf}
  SetShellVarContext current
  SetRegView 64
  StrCpy $INSTDIR "${TARGETDIR}"
  IfFileExists "$INSTDIR\*.*" 0 done
    MessageBox MB_OK "请先退出并卸载已安装的 PolyFlow Desktop。工作台和已保存的账号仍留在本机。$\r$\nQuit and uninstall PolyFlow Desktop first. Local data is retained."
    Abort
  done:
FunctionEnd

Section
  SetOutPath "$INSTDIR"
  SetOverwrite try
  ClearErrors
  File /r "PolyFlow\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  IfErrors 0 success
    MessageBox MB_OK "未能完成安装。Installation failed."
    Abort
  success:
  CreateShortcut "$SMPROGRAMS\PolyFlow Desktop.lnk" "$INSTDIR\PolyFlow.exe"
  CreateShortcut "$DESKTOP\PolyFlow Desktop.lnk" "$INSTDIR\PolyFlow.exe"
  WriteRegStr HKCU "${UNINSTALL}" "DisplayName" "PolyFlow Desktop"
  WriteRegStr HKCU "${UNINSTALL}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL}" "DisplayIcon" "$INSTDIR\PolyFlow.exe"
  WriteRegStr HKCU "${UNINSTALL}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegDWORD HKCU "${UNINSTALL}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL}" "NoRepair" 1
SectionEnd

Function un.onInit
  SetShellVarContext current
  SetRegView 64
  StrCmp $INSTDIR "${TARGETDIR}" +2
    Abort
  MessageBox MB_OKCANCEL "请先退出应用。卸载会保留资料和账号密码。要移除密码，请先在应用内点「忘记账号密码」。$\r$\nQuit before uninstalling. Data and saved login remain. To delete the password, choose Forget in the app first." IDOK +2
    Abort
FunctionEnd

Section "Uninstall"
  ; Never recursively remove an installation or data directory.
  SetOutPath "$TEMP"
  ClearErrors
  Delete "$INSTDIR\PolyFlow.exe"
  IfErrors 0 unlocked
    MessageBox MB_OK "请先退出 PolyFlow。Quit PolyFlow first."
    Abort
  unlocked:
  !include "remove.nsh"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\PolyFlow Desktop.lnk"
  Delete "$DESKTOP\PolyFlow Desktop.lnk"
  DeleteRegKey HKCU "${UNINSTALL}"
SectionEnd

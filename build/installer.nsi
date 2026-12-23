Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"

!define APPNAME "Minecraft AI"
!define VERSION "1.1.0"
!define EXE "Minecraft AI.exe"
!define UNINST "Uninstall Minecraft AI.exe"
!define UKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\MinecraftAI"

Name "${APPNAME}"
Caption "${APPNAME} ${VERSION} セットアップ"
OutFile "dist/MinecraftAI-Setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\Minecraft AI"
InstallDirRegKey HKCU "Software\MinecraftAI" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "kengo Studio"

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${APPNAME}"
VIAddVersionKey "FileDescription" "${APPNAME} セットアップ"
VIAddVersionKey "CompanyName" "kengo Studio"
VIAddVersionKey "LegalCopyright" "Copyright (c) 2026 kengo"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"

!define MUI_ICON "desktop/icon.ico"
!define MUI_UNICON "desktop/icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TEXT "Minecraftの世界にAIのプレイヤーを参加させるアプリ「Minecraft AI」をインストールします。$\r$\n$\r$\n設定やデータは「ドキュメント\MinecraftAI」に保存されます。アンインストールしても消えません。"
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Minecraft AI を起動する"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "LICENSE"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Japanese"

Section "Install"
  ; 前の版が起動中なら閉じてもらう (ファイルを上書きできないため)
  ${If} ${FileExists} "$INSTDIR\${EXE}"
  retry:
    ClearErrors
    Rename "$INSTDIR\${EXE}" "$INSTDIR\${EXE}.old"
    ${If} ${Errors}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Minecraft AI が起動しているようです。閉じてから「再試行」を押してください。" IDRETRY retry
      Abort
    ${EndIf}
    Delete "$INSTDIR\${EXE}.old"
  ${EndIf}

  SetOutPath "$INSTDIR"
  File /r "dist/win-unpacked/*.*"
  WriteUninstaller "$INSTDIR\${UNINST}"

  CreateShortcut "$DESKTOP\${APPNAME}.lnk" "$INSTDIR\${EXE}"
  CreateShortcut "$SMPROGRAMS\${APPNAME}.lnk" "$INSTDIR\${EXE}"

  WriteRegStr HKCU "Software\MinecraftAI" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UKEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "${UKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UKEY}" "Publisher" "kengo Studio"
  WriteRegStr HKCU "${UKEY}" "URLInfoAbout" "https://kengo-studio.pages.dev/minecraft-ai/"
  WriteRegStr HKCU "${UKEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${UKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UKEY}" "UninstallString" '"$INSTDIR\${UNINST}"'
  WriteRegDWORD HKCU "${UKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UKEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UKEY}" "EstimatedSize" 484308
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\${APPNAME}.lnk"
  Delete "$SMPROGRAMS\${APPNAME}.lnk"
  ; インストールしたファイルだけを消す (ほかの物を巻き込まないように)
  Delete "$INSTDIR\LICENSE-MinecraftAI.txt"
  Delete "$INSTDIR\LICENSE.electron.txt"
  Delete "$INSTDIR\LICENSES.chromium.html"
  Delete "$INSTDIR\Minecraft AI.exe"
  Delete "$INSTDIR\chrome_100_percent.pak"
  Delete "$INSTDIR\chrome_200_percent.pak"
  Delete "$INSTDIR\d3dcompiler_47.dll"
  Delete "$INSTDIR\dxcompiler.dll"
  Delete "$INSTDIR\electron_wer.dll"
  Delete "$INSTDIR\ffmpeg.dll"
  Delete "$INSTDIR\icudtl.dat"
  Delete "$INSTDIR\resources.pak"
  Delete "$INSTDIR\snapshot_blob.bin"
  Delete "$INSTDIR\v8_context_snapshot.bin"
  Delete "$INSTDIR\vk_swiftshader.dll"
  Delete "$INSTDIR\vk_swiftshader_icd.json"
  Delete "$INSTDIR\vulkan-1.dll"
  Delete "$INSTDIR\はじめにお読みください.txt"
  RMDir /r "$INSTDIR\locales"
  RMDir /r "$INSTDIR\resources"
  Delete "$INSTDIR\${UNINST}"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UKEY}"
  DeleteRegKey HKCU "Software\MinecraftAI"
SectionEnd
